using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Infrastructure.Authentication;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class OneTimeCodeResetTests
{
    private const string RequestEndpoint = "/api/auth/one-time-code/request";
    private const string ResetEndpoint = "/api/auth/one-time-code/reset";
    private static readonly ForgotPasswordRequest Known = new(AuthenticationFactory.AdminEmail, "antioch-college");

    private static Task<HttpResponseMessage> Login(HttpClient client, string password) =>
        client.PostAsJsonAsync("/api/auth/login", new LoginRequest(AuthenticationFactory.AdminEmail, password, "antioch-college"));

    private static string LatestCode(AuthenticationFactory factory) => factory.Email.OneTimeCodes[^1].Code;

    private static string CodeThatIsNot(string known)
    {
        var wrong = known == "111111" ? "222222" : "111111";
        return wrong;
    }

    [Fact]
    public async Task KnownAndUnknownAccountsHaveIdenticalGenericResponses()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        var known = await client.PostAsJsonAsync(RequestEndpoint, Known);
        var unknown = await client.PostAsJsonAsync(RequestEndpoint, Known with { Email = "unknown@example.com" });
        Assert.Equal(HttpStatusCode.OK, known.StatusCode);
        Assert.Equal(known.StatusCode, unknown.StatusCode);
        var knownBody = await known.Content.ReadAsStringAsync();
        Assert.Equal(knownBody, await unknown.Content.ReadAsStringAsync());
        Assert.Contains("If an account exists, a one-time code has been sent.", knownBody);
        Assert.Single(factory.Email.OneTimeCodes);
        Assert.Empty(factory.Email.Messages);
        var sent = factory.Email.OneTimeCodes[0];
        Assert.Equal(AuthenticationFactory.AdminEmail, sent.Email);
        Assert.Equal(6, sent.Code.Length);
        Assert.All(sent.Code, c => Assert.True(char.IsAsciiDigit(c)));
        Assert.Equal("Antioch Royal College", sent.SchoolName);
        using var scope = factory.Services.CreateScope();
        var token = await scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>().PasswordResetTokens.SingleAsync();
        Assert.NotEqual(sent.Code, token.TokenHash);
        Assert.Equal(SchoolPlatform.Domain.Identity.PasswordResetPurposes.OneTimeCode, token.Purpose);
        Assert.Equal(0, token.Attempts);
    }

    [Fact]
    public async Task RequestDoesNotSendCodesForInactiveMembersOrWrongSchools()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        var wrongSchool = await client.PostAsJsonAsync(RequestEndpoint, Known with { TenantSlug = "different-school" });
        Assert.Equal(HttpStatusCode.OK, wrongSchool.StatusCode);
        Assert.Empty(factory.Email.OneTimeCodes);
        using var scope = factory.Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>()
            .TenantMemberships.ExecuteUpdateAsync(s => s.SetProperty(x => x.IsActive, false));
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        Assert.Empty(factory.Email.OneTimeCodes);
    }

    [Fact]
    public async Task ResendIsCooledDownByAPersistentRecord()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        await client.PostAsJsonAsync(RequestEndpoint, Known); // within the cooldown
        Assert.Single(factory.Email.OneTimeCodes);
        factory.Clock.Advance(TimeSpan.FromSeconds(61));
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        Assert.Equal(2, factory.Email.OneTimeCodes.Count);
    }

    [Fact]
    public async Task SendsAreCappedPerHourPerAccount()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        for (var attempt = 0; attempt < 10; attempt++)
        {
            factory.Clock.Advance(TimeSpan.FromSeconds(61));
            await client.PostAsJsonAsync(RequestEndpoint, Known);
        }
        Assert.Equal(10, factory.Email.OneTimeCodes.Count);
        await client.PostAsJsonAsync(RequestEndpoint, Known); // cooldown elapsed, hourly cap reached
        Assert.Equal(10, factory.Email.OneTimeCodes.Count);
    }

    [Fact]
    public async Task IssuingANewCodeRetiresOlderPendingCodes()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var firstCode = factory.Email.OneTimeCodes[0].Code;
        factory.Clock.Advance(TimeSpan.FromSeconds(61));
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var secondCode = factory.Email.OneTimeCodes[1].Code;
        Assert.NotEqual(firstCode, secondCode);
        var response = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", firstCode, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var scope = factory.Services.CreateScope();
        var tokens = await scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>().PasswordResetTokens.OrderBy(x => x.CreatedAtUtc).ToListAsync();
        Assert.Equal(2, tokens.Count);
        // The retired first code is dead; the freshly issued second code is still live.
        Assert.NotNull(tokens[0].UsedAtUtc);
        Assert.Null(tokens[1].UsedAtUtc);
    }

    [Fact]
    public async Task ResetWithCorrectCodeChangesPasswordRevokesSessionsAndConsumesTheCode()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        var login = await Login(client, AuthenticationFactory.OldPassword);
        using var oldJson = JsonDocument.Parse(await login.Content.ReadAsStringAsync());
        var oldJwt = oldJson.RootElement.GetProperty("accessToken").GetString();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = LatestCode(factory);
        var response = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", code, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("antioch-college", await response.Content.ReadAsStringAsync());
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", oldJwt);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/tenant/context")).StatusCode);
        client.DefaultRequestHeaders.Authorization = null;
        Assert.Equal(HttpStatusCode.Unauthorized, (await Login(client, AuthenticationFactory.OldPassword)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Login(client, AuthenticationFactory.NewPassword)).StatusCode);
        using var scope = factory.Services.CreateScope();
        var token = await scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>().PasswordResetTokens.SingleAsync();
        Assert.NotNull(token.UsedAtUtc);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", code, AuthenticationFactory.OldPassword))).StatusCode);
    }

    [Fact]
    public async Task WrongCodeUnknownEmailWrongSchoolAndWeakPasswordAreIdenticalFailures()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = LatestCode(factory);
        var wrongCode = CodeThatIsNot(code);
        var wrong = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", wrongCode, AuthenticationFactory.NewPassword));
        var unknownEmail = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest("unknown@example.com", "antioch-college", code, AuthenticationFactory.NewPassword));
        var wrongSchool = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "different-school", code, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        Assert.Equal(await wrong.Content.ReadAsStringAsync(), await unknownEmail.Content.ReadAsStringAsync());
        Assert.Equal(await wrong.Content.ReadAsStringAsync(), await wrongSchool.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", code, "short"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Login(client, AuthenticationFactory.OldPassword)).StatusCode);
    }

    [Fact]
    public async Task CodeCannotBeUsedThroughAnotherSchool()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = LatestCode(factory);
        var response = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "different-school", code, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Login(client, AuthenticationFactory.OldPassword)).StatusCode);
    }

    [Fact]
    public async Task ExpiredCodeIsRejected()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = LatestCode(factory);
        factory.Clock.Advance(TimeSpan.FromMinutes(10));
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", code, AuthenticationFactory.NewPassword))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Login(client, AuthenticationFactory.OldPassword)).StatusCode);
    }

    [Fact]
    public async Task WrongCodeBurnsOneAttemptAndTheCodeIsConsumedAfterFive()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = LatestCode(factory);
        var wrongCode = CodeThatIsNot(code);
        var wrongAttemptBody = new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", wrongCode, AuthenticationFactory.NewPassword);
        for (var attempt = 1; attempt <= 5; attempt++)
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(ResetEndpoint, wrongAttemptBody)).StatusCode);
        }
        using var scope = factory.Services.CreateScope();
        var token = await scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>().PasswordResetTokens.SingleAsync();
        Assert.Equal(5, token.Attempts);
        Assert.NotNull(token.UsedAtUtc);
        // A consumed code is dead even with the correct value.
        var correct = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", code, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, correct.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Login(client, AuthenticationFactory.OldPassword)).StatusCode);
    }

    [Fact]
    public async Task WrongCodeIncrementsPersistentAttemptsAcrossRequests()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = LatestCode(factory);
        var wrongCode = CodeThatIsNot(code);
        var body = new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", wrongCode, AuthenticationFactory.NewPassword);
        await client.PostAsJsonAsync(ResetEndpoint, body);
        await client.PostAsJsonAsync(ResetEndpoint, body);
        using var scope = factory.Services.CreateScope();
        var token = await scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>().PasswordResetTokens.SingleAsync();
        Assert.Equal(2, token.Attempts);
    }

    [Fact]
    public async Task WrongCodeDoesNotConsumeTheCodeEarly()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = LatestCode(factory);
        var wrongCode = CodeThatIsNot(code);
        var body = new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", wrongCode, AuthenticationFactory.NewPassword);
        for (var attempt = 1; attempt <= 4; attempt++)
            Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(ResetEndpoint, body)).StatusCode);
        var correct = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", code, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.OK, correct.StatusCode);
    }

    [Fact]
    public async Task FailedDeliveryLeaksNothingAndCannotBeReused()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        factory.Email.Fail = true;
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(RequestEndpoint, Known)).StatusCode);
        using (var scope = factory.Services.CreateScope())
        {
            var token = await scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>().PasswordResetTokens.SingleAsync();
            Assert.NotNull(token.UsedAtUtc);
        }
        Assert.Empty(factory.Email.OneTimeCodes);
        factory.Email.Fail = false;
        factory.Clock.Advance(TimeSpan.FromSeconds(61));
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(RequestEndpoint, Known)).StatusCode);
        Assert.Single(factory.Email.OneTimeCodes);
    }
}
