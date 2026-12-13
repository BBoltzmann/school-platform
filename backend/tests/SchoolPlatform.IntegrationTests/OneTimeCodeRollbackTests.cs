using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Domain.Identity;
using SchoolPlatform.Infrastructure.Authentication;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

// Rollback-safety regression tests for the staff one-time-code flow. The
// legacy reset-link endpoints must never consume a token issued for the
// one-time-code purpose, even if a token's Purpose column were ignored or
// the token hashing were aligned with the legacy scheme.
public sealed class OneTimeCodeRollbackTests
{
    private const string RequestEndpoint = "/api/auth/one-time-code/request";
    private const string ResetEndpoint = "/api/auth/one-time-code/reset";
    private const string LegacyEndpoint = "/api/auth/reset-password";
    private const string HealthEndpoint = "/api/auth/one-time-code/health";
    private static readonly ForgotPasswordRequest Known = new(AuthenticationFactory.AdminEmail, "antioch-college");

    [Fact]
    public async Task LegacyResetEndpointCannotConsumeOneTimeCodePurposeTokens()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        // Deliberately craft a token whose stored hash is compatible with the
        // legacy scheme, so the only thing preventing its consumption here is
        // the Purpose filter.
        var rawToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var storedHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(rawToken)));
        using (var scope = factory.Services.CreateScope())
        {
            var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
            var user = await database.Users.SingleAsync();
            var tenant = await database.Tenants.SingleAsync();
            database.PasswordResetTokens.Add(new PasswordResetToken(
                user.Id, tenant.Id, storedHash, DateTime.UtcNow.AddHours(1),
                PasswordResetPurposes.OneTimeCode, DateTime.UtcNow));
            await database.SaveChangesAsync();
        }

        var response = await client.PostAsJsonAsync(LegacyEndpoint,
            new ResetPasswordRequest(rawToken, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        // The pre-reset password remains usable and the stamp is untouched.
        var login = await client.PostAsJsonAsync("/api/auth/login",
            new LoginRequest(AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
    }

    [Fact]
    public async Task LegacyResetEndpointStillConsumesLegitimateResetLinkToken()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync("/api/auth/forgot-password", Known);
        await factory.DeliverNextAsync();
        var rawToken = factory.Email.LatestToken;

        var response = await client.PostAsJsonAsync(LegacyEndpoint,
            new ResetPasswordRequest(rawToken, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var oldLogin = await client.PostAsJsonAsync("/api/auth/login",
            new LoginRequest(AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        Assert.NotEqual(HttpStatusCode.OK, oldLogin.StatusCode);
        var newLogin = await client.PostAsJsonAsync("/api/auth/login",
            new LoginRequest(AuthenticationFactory.AdminEmail, AuthenticationFactory.NewPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.OK, newLogin.StatusCode);
    }

    [Fact]
    public async Task OneTimeCodeCannotBeSubmittedThroughLegacyResetEndpoint()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        await client.PostAsJsonAsync(RequestEndpoint, Known);
        var code = factory.Email.OneTimeCodes[^1].Code;

        var response = await client.PostAsJsonAsync(LegacyEndpoint,
            new ResetPasswordRequest(code, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task OneTimeCodeProtectionFailsClosedWhenUnconfigured()
    {
        using var factory = new AuthenticationFactory(oneTimeCodeConfigured: false);
        using var client = await factory.InitializeAsync();

        // Issuance: generic response, but nothing is emailed or persisted.
        var request = await client.PostAsJsonAsync(RequestEndpoint, Known);
        Assert.Equal(HttpStatusCode.OK, request.StatusCode);
        Assert.Empty(factory.Email.OneTimeCodes);
        using var scope = factory.Services.CreateScope();
        var tokenCount = await scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>().PasswordResetTokens.CountAsync();
        Assert.Equal(0, tokenCount);

        // Verification: the endpoint fails closed, not open.
        var reset = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", "123456", AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, reset.StatusCode);

        // Health reports unavailable rather than green.
        var health = await client.GetAsync(HealthEndpoint);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, health.StatusCode);
    }

    [Fact]
    public async Task OutstandingOneTimeCodeTokenCannotBeVerifiedWhenProtectionIsUnconfigured()
    {
        using var factory = new AuthenticationFactory(oneTimeCodeConfigured: false);
        using var client = await factory.InitializeAsync();

        // Craft an outstanding token as the configured service would have issued it.
        var rawCode = "424242";
        var keyed = new OneTimeCodeProtection(name => name == "ONE_TIME_CODE_HMAC_KEY" ? factory.OneTimeCodeHmacKey : null);
        using (var scope = factory.Services.CreateScope())
        {
            var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
            var user = await database.Users.SingleAsync();
            var tenant = await database.Tenants.SingleAsync();
            database.PasswordResetTokens.Add(new PasswordResetToken(
                user.Id, tenant.Id, keyed.Protect(rawCode), DateTime.UtcNow.AddMinutes(10),
                PasswordResetPurposes.OneTimeCode, DateTime.UtcNow));
            await database.SaveChangesAsync();
        }

        var reset = await client.PostAsJsonAsync(ResetEndpoint,
            new OneTimeCodeResetRequest(AuthenticationFactory.AdminEmail, "antioch-college", rawCode, AuthenticationFactory.NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, reset.StatusCode);

        // The pre-reset password remains usable.
        var login = await client.PostAsJsonAsync("/api/auth/login",
            new LoginRequest(AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
    }

    [Fact]
    public async Task HealthEndpointIsGreenWhenProtectionIsConfigured()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        var health = await client.GetAsync(HealthEndpoint);
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
        Assert.Contains("available", await health.Content.ReadAsStringAsync());
    }
}
