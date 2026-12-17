using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Admissions;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Domain.Admissions;
using SchoolPlatform.Domain.Tenancy;
using SchoolPlatform.Domain.Inventory;
using SchoolPlatform.Domain.Students;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class AdmissionDecisionTests
{
    [PostgresTimetableFact]
    public async Task ConcurrentApprovalsWithDifferentNumbersConvertOnlyOnceAndCannotCrossTenants()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var tenant = await db.Tenants.SingleAsync();
        var foreign = new Tenant("Synthetic foreign school", "synthetic-foreign");
        var campus = await db.Campuses.SingleAsync(x => x.TenantId == tenant.Id);
        var local = Seed(tenant.Id);
        var other = Seed(foreign.Id);
        var group = new ClassGroup(tenant.Id, campus.Id, local.level.Id, "Synthetic class");
        var foreignStudent = new Student(foreign.Id, "PRIVATE-FOREIGN", "Foreign", null, "Student", new(2012,1,1), "Female", new(2027,9,1), null, null);
        var term = new AcademicTerm(foreign.Id, other.application.AcademicSessionId, "Foreign term", new(2027,9,1), new(2027,12,20), 1);
        var foreignCategory = new InventoryCategory(foreign.Id,"Synthetic foreign-only category",null);
        var foreignCampus = new Campus(foreign.Id,"Synthetic foreign-only campus");
        var foreignClass = new ClassGroup(foreign.Id,foreignCampus.Id,other.level.Id,"Synthetic foreign-only class");
        db.AddRange(foreign, group, foreignStudent, term, foreignCategory, foreignCampus, foreignClass);
        await db.SaveChangesAsync();
        var response = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(AuthenticationFactory.AdminEmail,
            AuthenticationFactory.OldPassword, "antioch-college"));
        response.EnsureSuccessStatusCode();
        var login = await response.Content.ReadFromJsonAsync<LoginResult>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", login!.AccessToken);
        ApproveAdmissionRequest Request(string number) => new(number, group.Id, new(2027, 9, 2), null);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/admissions/{other.application.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/admissions/{other.application.Id}/approve", Request("FOREIGN"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/students/{foreignStudent.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync($"/api/students/{foreignStudent.Id}/guardians")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync($"/api/fees/students/{foreignStudent.Id}/account?academicTermId={term.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/fees/students/{foreignStudent.Id}/bills/preview?academicTermId={term.Id}")).StatusCode);
        // Actual foreign record IDs, not random identifiers that would fail for either tenant.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PatchAsJsonAsync($"/api/students/{foreignStudent.Id}",new {
            firstName="Forbidden",lastName="Change",dateOfBirth="2012-01-01",gender="Female",status="Active"
        })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsJsonAsync($"/api/students/{foreignStudent.Id}/billing-lifecycle",new {
            effectiveDate="2027-10-01",withdrawn=true,reason="Must not write across schools"
        })).StatusCode);
        Assert.NotEqual("Forbidden", await db.Students.AsNoTracking().Where(x=>x.Id==foreignStudent.Id).Select(x=>x.FirstName).SingleAsync());
        Assert.False(await db.AuditLogs.AnyAsync(x=>x.EntityId==foreignStudent.Id));
        using var inventory = await client.GetAsync("/api/inventory/setup");
        inventory.EnsureSuccessStatusCode();
        Assert.DoesNotContain(foreignCategory.Id.ToString(),await inventory.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/inventory/items",new {
            name="Synthetic forbidden item", categoryId=foreignCategory.Id, unit="each", trackVariants=false,
            defaultVariantName="Standard", reorderLevel=0
        })).StatusCode);
        Assert.False(await db.Set<InventoryItem>().AnyAsync(x=>x.CategoryId==foreignCategory.Id));
        Assert.Equal(HttpStatusCode.NotFound,(await client.PostAsJsonAsync($"/api/fees/students/{foreignStudent.Id}/bills",new {
            academicTermId=term.Id, revision="Synthetic foreign request"
        })).StatusCode);
        Assert.False(await db.AuditLogs.AnyAsync(x=>x.EntityId==foreignStudent.Id));
        using var academicSetup = await client.GetAsync("/api/academics/setup");
        academicSetup.EnsureSuccessStatusCode();
        Assert.DoesNotContain(foreignClass.Id.ToString(),await academicSetup.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/academics/classes",new {
            name="Synthetic forbidden class",campusId=foreignCampus.Id,academicLevelId=local.level.Id
        })).StatusCode);
        Assert.False(await db.ClassGroups.AnyAsync(x=>x.Name=="Synthetic forbidden class"));
        var replies = await Task.WhenAll(client.PostAsJsonAsync($"/api/admissions/{local.application.Id}/approve", Request("CONVERT-A")),
            client.PostAsJsonAsync($"/api/admissions/{local.application.Id}/approve", Request("CONVERT-B")));
        Assert.Equal(new[] { HttpStatusCode.OK, HttpStatusCode.BadRequest }, replies.Select(x => x.StatusCode).Order().ToArray());
        var approved = await db.AdmissionApplications.AsNoTracking().SingleAsync(x=>x.Id == local.application.Id);
        Assert.Equal("Approved", approved.Status);
        Assert.Equal(1, await db.Students.CountAsync(x => x.TenantId == tenant.Id && x.AdmissionNumber.StartsWith("CONVERT-")));
        Assert.True(await db.StudentEnrollments.AnyAsync(x=>x.StudentId == approved.ApprovedStudentId && x.ClassGroupId == group.Id));
        Assert.Equal(1, await db.Students.CountAsync(x=>x.TenantId == foreign.Id));

        (AcademicLevel level, AdmissionApplication application) Seed(Guid tid)
        {
            var level = new AcademicLevel(tid, "Synthetic grade", "Secondary", 1);
            var session = new AcademicSession(tid, "Synthetic session", new(2027,9,1), new(2028,7,1), false);
            var application = new AdmissionApplication(tid, "APP-SYNTHETIC", "Synthetic", null, "Applicant", new(2012,1,1), "Female",
                null,null,null,null,null,null,null,null,null,null,session.Id,level.Id);
            db.AddRange(level, session, application);
            return (level, application);
        }
    }
}
