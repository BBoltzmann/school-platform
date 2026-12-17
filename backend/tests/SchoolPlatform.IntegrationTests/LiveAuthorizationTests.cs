using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Platform;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class LiveAuthorizationTests
{
    [PostgresTimetableFact]
    public async Task ExistingBearerLosesPermissionsAfterRoleDisableAndSessionAfterMembershipDisable()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        async Task Login()
        {
            using var response = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
                AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
            response.EnsureSuccessStatusCode();
            var login = await response.Content.ReadFromJsonAsync<LoginResult>();
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", login!.AccessToken);
        }
        await Login();
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/dashboard")).StatusCode);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var role = await db.Roles.SingleAsync(x => x.Name == "Administrator");
        db.Entry(role).Property(x => x.IsActive).CurrentValue = false;
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/dashboard")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync($"/api/students/{Guid.NewGuid()}/report-preview")).StatusCode);
        await Login();
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/dashboard")).StatusCode);
        var membership = await db.TenantMemberships.SingleAsync();
        db.Entry(membership).Property(x => x.IsActive).CurrentValue = false;
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/me")).StatusCode);
    }

    [PostgresTimetableFact]
    public async Task RevokedPlatformAssignmentInvalidatesExistingBearer()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        await scope.ServiceProvider.GetRequiredService<IPlatformAdminService>().PromoteSuperAdminAsync(AuthenticationFactory.AdminEmail);
        using var response = await client.PostAsJsonAsync("/api/auth/platform-login", new PlatformLoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword));
        response.EnsureSuccessStatusCode();
        var login = await response.Content.ReadFromJsonAsync<PlatformLoginResult>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", login!.AccessToken);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/platform-admin/schools")).StatusCode);
        var assignment = await db.PlatformRoleAssignments.SingleAsync();
        db.Entry(assignment).Property(x => x.IsActive).CurrentValue = false;
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/platform-admin/schools")).StatusCode);
    }
}
