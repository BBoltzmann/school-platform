using System.Diagnostics;
using System.Globalization;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Domain.Fees;
using SchoolPlatform.Domain.Students;
using SchoolPlatform.Infrastructure.Persistence;
using Xunit.Abstractions;

namespace SchoolPlatform.IntegrationTests;

public sealed class SchoolScaleBenchmarkTests(ITestOutputHelper output)
{
    [PostgresTimetableFact]
    public async Task AuthenticatedReadLatencyAcrossThreeSchoolSizes()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var tenant = await db.Tenants.SingleAsync();
        var campus = await db.Campuses.SingleAsync();
        var session = new AcademicSession(tenant.Id, "Benchmark synthetic session", new(2026,1,1), new(2030,12,31), true);
        var term = new AcademicTerm(tenant.Id, session.Id, "Benchmark term", new(2026,1,1), new(2030,12,30), 1);
        var level = new AcademicLevel(tenant.Id,"Benchmark level","Secondary",1);
        var item = new FeeItem(tenant.Id,"Benchmark tuition","BENCH",null);
        var classes = Enumerable.Range(1,250).Select(i=>new ClassGroup(tenant.Id,campus.Id,level.Id,$"Benchmark class {i:D3}")).ToArray();
        db.AddRange(session,term,level,item);
        db.AddRange(classes);
        await db.SaveChangesAsync();
        using var login = await client.PostAsJsonAsync("/api/auth/login",new LoginRequest(AuthenticationFactory.AdminEmail,
            AuthenticationFactory.OldPassword,"antioch-college"));
        login.EnsureSuccessStatusCode();
        var auth = await login.Content.ReadFromJsonAsync<LoginResult>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",auth!.AccessToken);
        Guid selected = Guid.Empty;
        var seeded = 0;
        var evidence = new List<string>();
        foreach (var size in new[] { 1000, 5000, 10000 })
        {
            while (seeded < size)
            {
                var end = Math.Min(seeded + 500, size);
                for (; seeded < end; seeded++)
                {
                    var student = new Student(tenant.Id,$"BENCH-{seeded:D5}","Synthetic",null,$"Student {seeded:D5}",
                        new(2012,1,1),"Female",new(2026,1,1),null,null);
                    if (selected == Guid.Empty) selected = student.Id;
                    db.AddRange(student,new StudentEnrollment(tenant.Id,student.Id,session.Id,level.Id,classes[seeded/40].Id,new(2026,1,1),true),
                        new StudentFeeCharge(tenant.Id,student.Id,session.Id,term.Id,item.Id,null,null,"Benchmark tuition",100m));
                }
                await db.SaveChangesAsync();
                db.ChangeTracker.Clear();
            }
            foreach (var (name,path) in new (string,string)[]
            {
                ("dashboard","/api/dashboard"), ("student list","/api/students"), ("student profile",$"/api/students/{selected}"),
                ("report roster",$"/api/reports/classes/{classes[0].Id}/roster?academicTermId={term.Id}"),
                ("student account",$"/api/fees/students/{selected}/account?academicTermId={term.Id}"),
                ("finance overview",$"/api/fees/overview?academicSessionId={session.Id}&academicTermId={term.Id}"),
                ("outstanding",$"/api/fees/outstanding?academicTermId={term.Id}"), ("inventory setup","/api/inventory/setup"),
                ("report data",$"/api/students/{selected}/report-preview?academicTermId={term.Id}"),
            })
            {
                var samples = new List<double>();
                for (var i = 0; i <= 20; i++)
                {
                    var clock = Stopwatch.StartNew();
                    using var response = await client.GetAsync(path);
                    Assert.True(response.IsSuccessStatusCode,$"{size} {name}: {response.StatusCode} {await response.Content.ReadAsStringAsync()}");
                    samples.Add(clock.Elapsed.TotalMilliseconds);
                }
                var warm = samples.Skip(1).Order().ToArray();
                var row = string.Create(CultureInfo.InvariantCulture,$"| {size} | {name} | {samples[0]:F1} | {(warm[9]+warm[10])/2:F1} | {warm[18]:F1} | 0 | ");
                output.WriteLine(row);
                evidence.Add(row);
            }
        }
        if (Environment.GetEnvironmentVariable("SCHOOL_BENCHMARK_OUTPUT") is { Length: > 0 } file)
            await File.WriteAllLinesAsync(file,evidence);
    }
}
