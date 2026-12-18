using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Platform;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Domain.Students;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class ReportRosterStatusTests
{
    [Fact]
    public async Task ActiveClassRosterExcludesEveryNonActiveStatusAndPreservesHistoricalRoster()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync(seed: false);
        Guid classId, termId;
        var active = new List<Guid>();
        var inactive = new List<Guid>();
        var suspended = new List<Guid>();
        using (var scope = factory.Services.CreateScope())
        {
            var bootstrap = scope.ServiceProvider.GetRequiredService<ISchoolBootstrapService>();
            await bootstrap.BootstrapAsync(new BootstrapSchoolRequest("Report Test School", "report-test-school", "Main", "admin@report.test", "Alex", "Admin", "Local-admin-password-123"));
            var db = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
            var tenantId = await db.Tenants.Select(x => x.Id).SingleAsync();
            var campusId = await db.Campuses.Select(x => x.Id).SingleAsync();
            var session = new AcademicSession(tenantId, "Fictional", new DateOnly(2025, 1, 1), new DateOnly(2035, 12, 31), true);
            var term = new AcademicTerm(tenantId, session.Id, "Term 1", new DateOnly(2025, 1, 1), new DateOnly(2035, 12, 31), 1);
            var level = new AcademicLevel(tenantId, "Junior", "Secondary", 1);
            var classroom = new ClassGroup(tenantId, campusId, level.Id, "Fictional Class");
            db.AddRange(session, term, level, classroom);
            int i = 0;
            foreach (var status in new[] { "Active", "aCtIvE", "Inactive", "Graduated", "Withdrawn", "Suspended", "sUsPeNdEd" })
            {
                var student = new Student(tenantId, $"REPORT-TEST-{i++}", "Fictional", null, status,
                    new DateOnly(2010, 1, 1), "Female", new DateOnly(2025, 1, 1), null, null);
                student.SetStatus(status);
                db.Add(student);
                db.StudentEnrollments.Add(new StudentEnrollment(tenantId, student.Id, session.Id, level.Id, classroom.Id, new DateOnly(2025, 1, 1), true));
                if (status.Equals("Active", StringComparison.OrdinalIgnoreCase)) active.Add(student.Id);
                else inactive.Add(student.Id);
                if (status.Equals("Suspended", StringComparison.OrdinalIgnoreCase)) suspended.Add(student.Id);
                // A legacy inconsistency must not count a non-active status even
                // if its separate IsActive flag was left true.
                if (status == "Suspended") db.Entry(student).Property(x => x.IsActive).CurrentValue = true;
            }
            await db.SaveChangesAsync();
            classId = classroom.Id;
            termId = term.Id;
        }
        var login = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest("admin@report.test", "Local-admin-password-123", "report-test-school"));
        login.EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", (await login.Content.ReadFromJsonAsync<LoginResult>())!.AccessToken);
        var prefix = $"/api/reports/classes/{classId}";
        var current = await client.GetFromJsonAsync<Guid[]>($"{prefix}/active-roster?academicTermId={termId}");
        Assert.NotNull(current);
        Assert.Equal(active.Order(), current.Order());
        Assert.DoesNotContain(current, id => inactive.Contains(id));
        var ranking = await client.GetFromJsonAsync<Guid[]>($"{prefix}/ranking-roster?academicTermId={termId}");
        Assert.NotNull(ranking);
        Assert.Equal(active.Concat(suspended).Order(), ranking.Order());
        var historical = await client.GetFromJsonAsync<Guid[]>($"{prefix}/roster?academicTermId={termId}");
        Assert.NotNull(historical);
        Assert.Equal(active.Concat(inactive).Order(), historical.Order());
        client.DefaultRequestHeaders.Authorization = null;
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync($"{prefix}/active-roster?academicTermId={termId}")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync($"{prefix}/ranking-roster?academicTermId={termId}")).StatusCode);
    }
}
