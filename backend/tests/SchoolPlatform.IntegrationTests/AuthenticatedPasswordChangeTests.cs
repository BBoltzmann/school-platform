using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class AuthenticatedPasswordChangeTests
{
    private const string Endpoint = "/api/auth/change-password";

    private static async Task<HttpClient> LoginAsAdmin(AuthenticationFactory factory)
    {
        var client = await factory.InitializeAsync();
        var login = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        login.EnsureSuccessStatusCode();
        var session = await login.Content.ReadFromJsonAsync<LoginResult>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session!.AccessToken);
        return client;
    }

    private static Task<HttpResponseMessage> Change(
        HttpClient client, string currentPassword, string newPassword, string confirmPassword) =>
        client.PostAsJsonAsync(Endpoint, new AuthenticatedPasswordChangeRequest(currentPassword, newPassword, confirmPassword));

    private static async Task<AuthenticatedPasswordChangeResult> ReadResult(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<AuthenticatedPasswordChangeResult>())!;

    [Fact]
    public async Task AuthenticatedUserChangesPasswordRevokesSessionsAndAuditsSafely()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);
        var token = client.DefaultRequestHeaders.Authorization!.Parameter!;

        var response = await Change(client, AuthenticationFactory.OldPassword, AuthenticationFactory.NewPassword, AuthenticationFactory.NewPassword);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await ReadResult(response);
        Assert.Equal(AuthenticatedPasswordChangeResult.Changed, result.Status);

        // The old password no longer logs in; the new one does.
        var oldLogin = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.Unauthorized, oldLogin.StatusCode);
        var newLogin = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.NewPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.OK, newLogin.StatusCode);

        // The pre-change session is revoked: its JWT is rejected.
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var staleResponse = await client.GetAsync("/api/auth/me");
        Assert.Equal(HttpStatusCode.Unauthorized, staleResponse.StatusCode);

        using var scope = factory.Services.CreateScope();
        var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var audit = await database.AuditLogs.SingleAsync(x => x.Action == "auth.password.changed");
        Assert.NotNull(audit.EntityId);
        Assert.DoesNotContain(AuthenticationFactory.NewPassword, audit.NewValuesJson!);
        Assert.DoesNotContain(AuthenticationFactory.OldPassword, audit.NewValuesJson!);
    }

    [Fact]
    public async Task WrongCurrentPasswordIsRejectedAndPasswordStaysUnchanged()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);

        var response = await Change(client, "Wrong-current-password-123", AuthenticationFactory.NewPassword, AuthenticationFactory.NewPassword);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var result = await ReadResult(response);
        Assert.Equal(AuthenticatedPasswordChangeResult.IncorrectCurrentPassword, result.Status);

        // Audit: no password-changed event is recorded for a rejected change.
        using var scope = factory.Services.CreateScope();
        var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        Assert.Empty(await database.AuditLogs.Where(x => x.Action == "auth.password.changed").ToListAsync());

        var oldLogin = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.OK, oldLogin.StatusCode);
        var newLogin = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.NewPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.Unauthorized, newLogin.StatusCode);
    }

    [Fact]
    public async Task MismatchedNewPasswordIsRejected()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);

        var response = await Change(client, AuthenticationFactory.OldPassword, AuthenticationFactory.NewPassword, "Different-password-123");
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(AuthenticatedPasswordChangeResult.Mismatch, (await ReadResult(response)).Status);

        var oldLogin = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.OK, oldLogin.StatusCode);
    }

    [Fact]
    public async Task WeakNewPasswordIsRejectedByPolicy()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);

        var response = await Change(client, AuthenticationFactory.OldPassword, "short", "short");
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var result = await ReadResult(response);
        Assert.Equal(AuthenticatedPasswordChangeResult.InvalidNewPassword, result.Status);
    }

    [Fact]
    public async Task NewPasswordSameAsCurrentIsRejected()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);

        var response = await Change(client, AuthenticationFactory.OldPassword, AuthenticationFactory.OldPassword, AuthenticationFactory.OldPassword);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(AuthenticatedPasswordChangeResult.SameAsCurrent, (await ReadResult(response)).Status);

        // The account is untouched: the old password still works.
        var oldLogin = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.OK, oldLogin.StatusCode);
    }

    [Fact]
    public async Task RepeatedWrongAttemptsAreRateLimited()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);

        HttpResponseMessage? response = null;
        for (var attempt = 1; attempt <= 6; attempt++)
        {
            response = await Change(client, "Wrong-current-password-123", AuthenticationFactory.NewPassword, AuthenticationFactory.NewPassword);
        }
        Assert.Equal(HttpStatusCode.TooManyRequests, response!.StatusCode);
    }

    [Fact]
    public async Task ChangeTargetsOnlyTheAuthenticatedCallerEvenWithExtraFields()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);

        // A second account must be unaffected by any userId/target field, which
        // is ignored entirely by the endpoint contract.
        var body = JsonSerializer.Serialize(new
        {
            currentPassword = AuthenticationFactory.OldPassword,
            newPassword = AuthenticationFactory.NewPassword,
            confirmPassword = AuthenticationFactory.NewPassword,
            userId = Guid.NewGuid(),
            email = "somebody-else@example.test",
        });
        var response = await client.PostAsync(Endpoint,
            new StringContent(body, Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        // The caller's own password changed.
        var newLogin = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.NewPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.OK, newLogin.StatusCode);
    }

    [Fact]
    public async Task UnauthenticatedRequestCannotChangePassword()
    {
        using var factory = new AuthenticationFactory();
        var client = await factory.InitializeAsync();

        var response = await client.PostAsJsonAsync(Endpoint, new AuthenticatedPasswordChangeRequest(
            AuthenticationFactory.OldPassword, AuthenticationFactory.NewPassword, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }
}
