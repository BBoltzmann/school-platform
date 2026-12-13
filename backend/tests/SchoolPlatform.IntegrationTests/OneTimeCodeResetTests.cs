using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class OneTimeCodeResetTests
{
    private const string RequestEndpoint = "/api/auth/one-time-code/request";
    private const string ResetEndpoint = "/api/auth/one-time-code/reset";
    private static readonly ForgotPasswordRequest Known = new(AuthenticationFactory.AdminEmail, "antioch-college");

    private static Task<HttpResponseMessage> Login(HttpClient client, string password) =>
        client.PostAsJsonAsync("/api/auth/login", new LoginRequest(AuthenticationFactory.AdminEmail, password, "antioch-college"));

    [Fact]
    public async Task UnknownAndKnownAccountsHaveIdenticalGenericResponses()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        var known = await client.PostAsJsonAsync(RequestEndpoint, Known);
        var unknown = await client.PostAsJsonAsync(RequestEndpoint, Known with { Email = "unknown@example.com" });
        Assert.Equal(HttpStatusCode.OK, known.StatusCode);
        Assert.Equal(known.StatusCode, unknown.StatusCode);
        Assert.Equal(await known.Content.ReadAsStringAsync(), await unknown.Content.ReadAsStringAsync());
        Assert.Contains("If an account exists, a one-time code has been sent.", await known.Content.ReadAsStringAsync());
        Assert.Single(factory.Email.OneTimeCodes);
        Assert.Empty(factory.Email.Messages);
        var sent = factory.Email.OneTimeCodes[0];
        Assert.Equal(AuthenticationFactory.AdminEmail, sent.Email);
        Assert.False(string.IsNullOrWhiteSpace(sent.Code));
        Assert.Equal(64, sent.Code.Length);
        Assert.All(sent.Code, c => Assert.True("0123456789ABCDEF".Contains(c)));
        Assert.Equal("Antioch Royal College", sent.SchoolName);
        using var scope = factory.Services.CreateScope();
        var token = await scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>()
            .PasswordResetTokens.SingleAsync();
        Assert.NotEqual(sent.Code, token.TokenHash);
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
    public async Task ResetWithCorrectCodeChangesPasswordRevokesSessionsAndConsumesTheCode()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        var login = await Login(client, AuthenticationFactory.OldPassword);
        using var oldJson = JsonDocument.Parse(await login.Content.ReadAsStringAsync());
        var oldJwt = oldJson.RootElement.GetProperty("accessToken").GetString();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = factory.Email.LatestCode;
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
        Assert.NotNull((await scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>().PasswordResetTokens.SingleAsync()).UsedAtUtc);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", code, AuthenticationFactory.OldPassword))).StatusCode);
    }

    [Fact]
    public async Task WrongCodeUnknownEmailWrongSchoolAndWeakPasswordAreIdenticalFailures()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = factory.Email.LatestCode;
        var wrongCode = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", new string('A', 64), AuthenticationFactory.NewPassword));
        var unknownEmail = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest("unknown@example.com", "antioch-college", code, AuthenticationFactory.NewPassword));
        var wrongSchool = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "different-school", code, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, wrongCode.StatusCode);
        Assert.Equal(await wrongCode.Content.ReadAsStringAsync(), await unknownEmail.Content.ReadAsStringAsync());
        Assert.Equal(await wrongCode.Content.ReadAsStringAsync(), await wrongSchool.Content.ReadAsStringAsync());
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
        var response = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "different-school", factory.Email.LatestCode, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Login(client, AuthenticationFactory.OldPassword)).StatusCode);
    }

    [Fact]
    public async Task ExpiredCodeIsRejected()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = factory.Email.LatestCode;
        factory.Clock.Advance(TimeSpan.FromMinutes(30));
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", code, AuthenticationFactory.NewPassword))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Login(client, AuthenticationFactory.OldPassword)).StatusCode);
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
        factory.Clock.Advance(TimeSpan.FromMinutes(2));
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(RequestEndpoint, Known)).StatusCode);
        Assert.Single(factory.Email.OneTimeCodes);
    }

    [Fact]
    public async Task RequestIsRateLimitedPerEmailAndSchool()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        for (var attempt = 0; attempt < 3; attempt++)
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(RequestEndpoint, Known)).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await client.PostAsJsonAsync(RequestEndpoint, Known)).StatusCode);
    }
}
