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
    public async Task ProtectedModuleRoutesDenyAnonymousRevokedAndDisabledAccounts()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        var id = Guid.NewGuid();
        (HttpMethod method, string path, object? body)[] cases =
        [
            (HttpMethod.Get, $"/api/students/{id}", null),
            (HttpMethod.Get, $"/api/students/{id}/guardians", null),
            (HttpMethod.Get, $"/api/admissions/{id}", null),
            (HttpMethod.Get, $"/api/assessments/{id}/scores", null),
            (HttpMethod.Delete, $"/api/assessments/{id}", null),
            (HttpMethod.Get, $"/api/staff/{id}", null),
            (HttpMethod.Get, $"/api/fees/students/{id}/account?academicTermId={id}", null),
            (HttpMethod.Delete, $"/api/fees/students/{id}/charges/{id}", null),
            (HttpMethod.Post, $"/api/fees/students/{id}/bills", new { academicTermId = id, revision = "synthetic" }),
            (HttpMethod.Get, "/api/inventory/setup", null),
            (HttpMethod.Post, "/api/inventory/categories", new { name = "Synthetic category" }),
            (HttpMethod.Get, "/api/academics/setup", null),
            (HttpMethod.Post, "/api/academics/campuses", new { name = "Synthetic campus" }),
            (HttpMethod.Get, $"/api/timetable/generated/{id}", null),
            (HttpMethod.Delete, $"/api/teaching-assignments/{id}", null),
            (HttpMethod.Get, "/api/platform-admin/schools", null),
        ];
        async Task Verify(HttpStatusCode expected)
        {
            foreach (var (method, path, body) in cases)
            {
                using var request = new HttpRequestMessage(method, path);
                if (body is not null) request.Content = JsonContent.Create(body);
                using var response = await client.SendAsync(request);
                Assert.True(response.StatusCode == expected, $"{method} {path}: expected {expected}, got {response.StatusCode}");
            }
        }
        await Verify(HttpStatusCode.Unauthorized);
        using var loginResponse = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        loginResponse.EnsureSuccessStatusCode();
        var login = await loginResponse.Content.ReadFromJsonAsync<LoginResult>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", login!.AccessToken);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var role = await db.Roles.SingleAsync(x => x.Name == "Administrator");
        db.Entry(role).Property(x => x.IsActive).CurrentValue = false;
        await db.SaveChangesAsync();
        await Verify(HttpStatusCode.Forbidden);
        var user = await db.Users.SingleAsync(x => x.Email == AuthenticationFactory.AdminEmail);
        user.Deactivate();
        await db.SaveChangesAsync();
        await Verify(HttpStatusCode.Unauthorized);
    }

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
