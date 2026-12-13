using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

// Concurrency regression tests for the staff one-time-code reset path. These
// run against disposable PostgreSQL (PostgresFact) where serializable
// transactions and SSI aborts are real; SQLite cannot reproduce them.
public sealed class OneTimeCodeConcurrencyTests
{
    private const string ResetEndpoint = "/api/auth/one-time-code/reset";
    private const string RequestEndpoint = "/api/auth/one-time-code/request";
    private static readonly ForgotPasswordRequest Known = new(AuthenticationFactory.AdminEmail, "antioch-college");

    [PostgresFact]
    public async Task OneTimeCodeCannotBeConsumedByConcurrentRequests()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = factory.Email.OneTimeCodes[^1].Code;

        factory.ResetBarrier.Enabled = true;
        try
        {
            var responses = await Task.WhenAll(
                client.PostAsJsonAsync(ResetEndpoint, new OneTimeCodeResetRequest(
                    AuthenticationFactory.AdminEmail, "antioch-college", code, AuthenticationFactory.NewPassword)),
                client.PostAsJsonAsync(ResetEndpoint, new OneTimeCodeResetRequest(
                    AuthenticationFactory.AdminEmail, "antioch-college", code, AuthenticationFactory.NewPassword)));

            Assert.Single(responses, r => r.StatusCode == HttpStatusCode.OK);
            Assert.Single(responses, r => r.StatusCode == HttpStatusCode.BadRequest);
        }
        finally
        {
            factory.ResetBarrier.Enabled = false;
        }

        using var scope = factory.Services.CreateScope();
        var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var tokens = await database.PasswordResetTokens.ToListAsync();
        Assert.Single(tokens);
        Assert.NotNull(tokens[0].UsedAtUtc);

        // Exactly one password change: the old password is dead and the new one works.
        var oldLogin = await client.PostAsJsonAsync("/api/auth/login",
            new LoginRequest(AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        Assert.NotEqual(HttpStatusCode.OK, oldLogin.StatusCode);
        var newLogin = await client.PostAsJsonAsync("/api/auth/login",
            new LoginRequest(AuthenticationFactory.AdminEmail, AuthenticationFactory.NewPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.OK, newLogin.StatusCode);
    }

    [PostgresFact]
    public async Task ConcurrentWrongCodeAttemptsBurnAttemptsExactlyOnce()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = factory.Email.OneTimeCodes[^1].Code;
        var wrongCode = code == "111111" ? "222222" : "111111";

        factory.ResetBarrier.Enabled = true;
        try
        {
            var responses = await Task.WhenAll(
                client.PostAsJsonAsync(ResetEndpoint, new OneTimeCodeResetRequest(
                    AuthenticationFactory.AdminEmail, "antioch-college", wrongCode, AuthenticationFactory.NewPassword)),
                client.PostAsJsonAsync(ResetEndpoint, new OneTimeCodeResetRequest(
                    AuthenticationFactory.AdminEmail, "antioch-college", wrongCode, AuthenticationFactory.NewPassword)));

            Assert.All(responses, r => Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode));
        }
        finally
        {
            factory.ResetBarrier.Enabled = false;
        }

        using var scope = factory.Services.CreateScope();
        var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var token = await database.PasswordResetTokens.SingleAsync();
        // Both transactions read Attempts = 0 before either commits; the serialized
        // loser must abort, so exactly one increment is persisted.
        Assert.Equal(1, token.Attempts);
        Assert.Null(token.UsedAtUtc);
    }
}
