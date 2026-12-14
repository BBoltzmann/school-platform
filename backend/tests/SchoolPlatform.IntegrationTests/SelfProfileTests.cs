using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Profile;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class SelfProfileTests
{
    private const string Endpoint = "/api/profile/self";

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

    [Fact]
    public async Task GetReturnsPersonalProfileForTheSignedInUserOnly()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);

        var response = await client.GetAsync(Endpoint);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var view = await response.Content.ReadFromJsonAsync<SelfProfileView>();
        Assert.NotNull(view);
        Assert.Equal(AuthenticationFactory.AdminEmail, view.Email);
        Assert.Equal("School", view.FirstName);
        Assert.Equal("Admin", view.LastName);
        Assert.Contains("Administrator", view.Roles);
    }

    [Fact]
    public async Task PatchUpdatesNamesAndAuditsWithoutPersonalData()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);

        var response = await client.PatchAsJsonAsync(Endpoint, new SelfProfileRequest("Grace", "Ayo"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<SelfProfileResult>();
        Assert.Equal(SelfProfileResult.Updated, result!.Status);

        // The change is persisted and visible through the read path.
        var view = await client.GetFromJsonAsync<SelfProfileView>(Endpoint);
        Assert.Equal("Grace", view!.FirstName);
        Assert.Equal("Ayo", view.LastName);

        // The audit trail records the action, not the personal values.
        using var scope = factory.Services.CreateScope();
        var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var audit = await database.AuditLogs.SingleAsync(x => x.Action == "auth.profile.updated");
        Assert.NotNull(audit.EntityId);
        Assert.DoesNotContain("Grace", audit.NewValuesJson!);
        Assert.DoesNotContain("Ayo", audit.NewValuesJson!);
    }

    [Fact]
    public async Task PatchRejectsBlankNames()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);

        var response = await client.PatchAsJsonAsync(Endpoint, new SelfProfileRequest("", ""));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<SelfProfileResult>();
        Assert.Equal(SelfProfileResult.Invalid, result!.Status);
    }

    [Fact]
    public async Task PatchRejectsNamesOverOneHundredCharacters()
    {
        using var factory = new AuthenticationFactory();
        var client = await LoginAsAdmin(factory);

        var response = await client.PatchAsJsonAsync(
            Endpoint,
            new SelfProfileRequest(new string('A', 101), "Ayo"));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var result = await response.Content.ReadFromJsonAsync<SelfProfileResult>();
        Assert.Equal(SelfProfileResult.Invalid, result!.Status);
    }

    [Fact]
    public async Task UnauthenticatedCallerIsRejected()
    {
        using var factory = new AuthenticationFactory();
        var client = await factory.InitializeAsync();

        var getResponse = await client.GetAsync(Endpoint);
        Assert.Equal(HttpStatusCode.Unauthorized, getResponse.StatusCode);

        var patchResponse = await client.PatchAsJsonAsync(
            Endpoint,
            new SelfProfileRequest("Grace", "Ayo"));
        Assert.Equal(HttpStatusCode.Unauthorized, patchResponse.StatusCode);
    }
}
