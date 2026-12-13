using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Platform;
using SchoolPlatform.Domain.Identity;
using SchoolPlatform.Domain.Staff;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class AdminPasswordRecoveryTests
{
    private const string Endpoint = "/password-recovery";

    private static async Task<HttpClient> LoginAsAdmin(AuthenticationFactory factory, HttpClient client)
    {
        var login = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(
            AuthenticationFactory.AdminEmail, AuthenticationFactory.OldPassword, "antioch-college"));
        var session = await login.Content.ReadFromJsonAsync<LoginResult>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session!.AccessToken);
        return client;
    }

    private static async Task<(Guid StaffId, string UserEmail)> CreateStaffAndUserAsync(
        AuthenticationFactory factory,
        bool linkUser,
        string? staffEmail = null,
        bool isTeachingStaff = true)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var email = staffEmail ?? $"staff-member-{suffix}@example.test";
        using var scope = factory.Services.CreateScope();
        var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var tenantId = await database.Tenants.Where(x => x.Slug == "antioch-college").Select(x => x.Id).SingleAsync();
        var hasher = scope.ServiceProvider.GetRequiredService<IPasswordHasher<User>>();
        var user = new User(email, "Test", "Teacher");
        user.SetPasswordHash(hasher.HashPassword(user, "Staff-password-123"));
        database.Users.Add(user);
        database.TenantMemberships.Add(new TenantMembership(tenantId, user.Id));
        var staff = new StaffMember(tenantId, $"T/90{suffix}", "Test", null, "Teacher", "Female", null,
            email, "08000000000", null, new DateOnly(2026, 1, 1), "Teacher", null, "Full-time", isTeachingStaff);
        if (linkUser) staff.LinkUser(user.Id);
        database.StaffMembers.Add(staff);
        await database.SaveChangesAsync();
        return (staff.Id, email);
    }

    [Fact]
    public async Task AdminInitiatedRecoverySendsCodeToRegisteredEmailAndAuditsWithoutSecrets()
    {
        using var factory = new AuthenticationFactory();
        var client = await factory.InitializeAsync();
        await LoginAsAdmin(factory, client);
        var (staffId, expectedEmail) = await CreateStaffAndUserAsync(factory, linkUser: true);

        var response = await client.PostAsJsonAsync($"/api/staff/{staffId}{Endpoint}", new { });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<RecoveryResult>();
        Assert.Equal("sent", result!.Status);
        Assert.Single(factory.Email.OneTimeCodes);
        Assert.Equal(expectedEmail, factory.Email.OneTimeCodes[0].Email);
        Assert.Equal(6, factory.Email.OneTimeCodes[0].Code.Length);

        using var scope = factory.Services.CreateScope();
        var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var audit = await database.AuditLogs.SingleAsync(x => x.Action == "staff.password.recovery.requested");
        Assert.Equal(staffId, audit.EntityId);
        // jsonb columns are normalized by the database; parse and assert the values.
        var json = System.Text.Json.JsonDocument.Parse(audit.NewValuesJson!).RootElement;
        Assert.True(json.GetProperty("instructionsSent").GetBoolean());
        Assert.Equal("sent", json.GetProperty("outcome").GetString());
        Assert.DoesNotContain(factory.Email.OneTimeCodes[0].Code, audit.NewValuesJson!);
        Assert.DoesNotContain(expectedEmail, audit.NewValuesJson!);
        Assert.DoesNotContain("Staff-password", audit.NewValuesJson!);
        Assert.True(audit.UserId is not null);
    }

    [Fact]
    public async Task AdminInitiatedRecoveryHonorsTheSingleLiveCodeCooldown()
    {
        using var factory = new AuthenticationFactory();
        var client = await factory.InitializeAsync();
        await LoginAsAdmin(factory, client);
        var (staffId, _) = await CreateStaffAndUserAsync(factory, linkUser: true);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync($"/api/staff/{staffId}{Endpoint}", new { })).StatusCode);
        var cooldown = await client.PostAsJsonAsync($"/api/staff/{staffId}{Endpoint}", new { });
        Assert.Equal(HttpStatusCode.TooManyRequests, cooldown.StatusCode);
        var body = await cooldown.Content.ReadFromJsonAsync<RecoveryResult>();
        Assert.Equal("cooldown", body!.Status);
        Assert.Single(factory.Email.OneTimeCodes);
    }

    [Fact]
    public async Task UnlinkedTeacherIsRefusedWithInvitationGuidanceAndNonTeachingWithoutLink()
    {
        using var factory = new AuthenticationFactory();
        var client = await factory.InitializeAsync();
        await LoginAsAdmin(factory, client);

        var (teacherStaffId, _) = await CreateStaffAndUserAsync(factory, linkUser: false, isTeachingStaff: true);
        var teacherResponse = await client.PostAsJsonAsync($"/api/staff/{teacherStaffId}{Endpoint}", new { });
        Assert.Equal(HttpStatusCode.BadRequest, teacherResponse.StatusCode);
        var teacherBody = await teacherResponse.Content.ReadFromJsonAsync<RecoveryResult>();
        Assert.Equal("not_eligible", teacherBody!.Status);
        Assert.Contains("invitation", teacherBody.Message);

        var (nonTeachingStaffId, _) = await CreateStaffAndUserAsync(factory, linkUser: false, isTeachingStaff: false,
            staffEmail: "office-staff@example.test");
        var nonTeachingResponse = await client.PostAsJsonAsync($"/api/staff/{nonTeachingStaffId}{Endpoint}", new { });
        Assert.Equal(HttpStatusCode.BadRequest, nonTeachingResponse.StatusCode);
        var nonTeachingBody = await nonTeachingResponse.Content.ReadFromJsonAsync<RecoveryResult>();
        Assert.Contains("linked login", nonTeachingBody!.Message);
        Assert.Empty(factory.Email.OneTimeCodes);
    }

    [Fact]
    public async Task InactiveLinkedUserIsRefused()
    {
        using var factory = new AuthenticationFactory();
        var client = await factory.InitializeAsync();
        await LoginAsAdmin(factory, client);
        // Link a staff record to a user that is already inactive.
        using var scope = factory.Services.CreateScope();
        var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var tenantId = await database.Tenants.Where(x => x.Slug == "antioch-college").Select(x => x.Id).SingleAsync();
        var hasher = scope.ServiceProvider.GetRequiredService<IPasswordHasher<User>>();
        var user = new User("inactive-staff@example.test", "Test", "Teacher");
        user.SetPasswordHash(hasher.HashPassword(user, "Staff-password-123"));
        user.Deactivate();
        database.Users.Add(user);
        database.TenantMemberships.Add(new TenantMembership(tenantId, user.Id));
        var staff = new StaffMember(tenantId, $"T/901-{Guid.NewGuid().ToString("N")[..6]}", "Test", null, "Teacher", "Female", null,
            "inactive-staff@example.test", "08000000000", null, new DateOnly(2026, 1, 1), "Teacher", null, "Full-time", true);
        staff.LinkUser(user.Id);
        database.StaffMembers.Add(staff);
        await database.SaveChangesAsync();

        var response = await client.PostAsJsonAsync($"/api/staff/{staff.Id}{Endpoint}", new { });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<RecoveryResult>();
        Assert.Equal("not_eligible", result!.Status);
        Assert.Empty(factory.Email.OneTimeCodes);
    }

    [Fact]
    public async Task CrossTenantStaffMemberIsNotFound()
    {
        using var factory = new AuthenticationFactory();
        var client = await factory.InitializeAsync();
        var (staffId, _) = await CreateStaffAndUserAsync(factory, linkUser: true);

        // Bootstrap a second school and log in as its administrator.
        using var scope = factory.Services.CreateScope();
        var bootstrap = scope.ServiceProvider.GetRequiredService<ISchoolBootstrapService>();
        await bootstrap.BootstrapAsync(new BootstrapSchoolRequest("Other School", "other-school", "Other campus", "other-admin@example.test", "Other", "Admin", "Other-password-123"));
        var login = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest("other-admin@example.test", "Other-password-123", "other-school"));
        var session = await login.Content.ReadFromJsonAsync<LoginResult>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session!.AccessToken);

        var response = await client.PostAsJsonAsync($"/api/staff/{staffId}{Endpoint}", new { });
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Empty(factory.Email.OneTimeCodes);
    }

    [Fact]
    public async Task UnauthenticatedAdminCannotInitiateRecovery()
    {
        using var factory = new AuthenticationFactory();
        var client = await factory.InitializeAsync();
        var (staffId, _) = await CreateStaffAndUserAsync(factory, linkUser: true);
        var response = await client.PostAsJsonAsync($"/api/staff/{staffId}{Endpoint}", new { });
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    private sealed record RecoveryResult(string Status, string Message, string? Warning);
}
