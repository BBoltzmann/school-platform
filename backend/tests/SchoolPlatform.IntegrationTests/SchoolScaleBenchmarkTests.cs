using System.Diagnostics;
using System.Globalization;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Domain.Assessments;
using SchoolPlatform.Domain.Fees;
using SchoolPlatform.Domain.Students;
using SchoolPlatform.Infrastructure.Persistence;
using Xunit.Abstractions;

namespace SchoolPlatform.IntegrationTests;

[CollectionDefinition("Serial API measurements", DisableParallelization = true)]
public sealed class SerialApiMeasurementsCollection { }

[Collection("Serial API measurements")]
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
        var subject = new Subject(tenant.Id,"Synthetic mathematics","BENCH-MATH","Core");
        db.AddRange(session,term,level,item,subject);
        db.AddRange(classes.Select(x=>new ClassSubject(tenant.Id,x.Id,subject.Id)));
        client.Timeout = TimeSpan.FromSeconds(12);
        db.AddRange(classes);
        var assessments = classes.Select(group => new[] {
            new AcademicAssessment(tenant.Id,session.Id,term.Id,group.Id,subject.Id,"Test","Synthetic test",20m,40m,1),
            new AcademicAssessment(tenant.Id,session.Id,term.Id,group.Id,subject.Id,"Exam","Synthetic exam",60m,60m,2)
        }).ToArray();
        db.AddRange(assessments.SelectMany(x=>x));
        await db.SaveChangesAsync();
        using var login = await client.PostAsJsonAsync("/api/auth/login",new LoginRequest(AuthenticationFactory.AdminEmail,
            AuthenticationFactory.OldPassword,"antioch-college"));
        login.EnsureSuccessStatusCode();
        var auth = await login.Content.ReadFromJsonAsync<LoginResult>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",auth!.AccessToken);
        Guid selected = Guid.Empty;
        var seeded = 0;
        var evidence = new List<string> {
            "Serial TestHost/PG17. One first request, three unmeasured warm-ups, twenty measured warm requests per endpoint. Cohorts grow in place in ascending order; database cache is not reset.",
            "",
            "| Students | Endpoint | First ms | Warm median ms | Warm p95 ms | Response bytes | Errors |",
            "|---:|---|---:|---:|---:|---:|---|"
        };
        var failures = new List<string>();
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
                        new StudentFeeCharge(tenant.Id,student.Id,session.Id,term.Id,item.Id,null,null,"Benchmark tuition",100m),
                        new AcademicAssessmentScore(tenant.Id,assessments[seeded/40][0].Id,student.Id,12m + seeded%8),
                        new AcademicAssessmentScore(tenant.Id,assessments[seeded/40][1].Id,student.Id,35m + seeded%20));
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
                ("gradebook",$"/api/assessments/gradebook?academicTermId={term.Id}&classGroupId={classes[0].Id}&subjectId={subject.Id}"),
                ("result readiness",$"/api/assessments/readiness/report?academicTermId={term.Id}"),
                ("timetable readiness","/api/timetable/readiness"),
                ("report data",$"/api/students/{selected}/report-preview?academicTermId={term.Id}"),
            })
            {
                double? first = null;
                int bytes = 0;
                var samples = new List<double>();
                var errors = new List<string>();
                for (var i = 0; i <= 23; i++)
                {
                    var clock = Stopwatch.StartNew();
                    try
                    {
                        using var response = await client.GetAsync(path);
                        if (!response.IsSuccessStatusCode) { errors.Add($"HTTP {(int)response.StatusCode}"); break; }
                        bytes = (await response.Content.ReadAsByteArrayAsync()).Length;
                        if (i == 0) first = clock.Elapsed.TotalMilliseconds;
                        else if (i > 3) samples.Add(clock.Elapsed.TotalMilliseconds);
                    }
                    catch (OperationCanceledException) { errors.Add("timeout"); break; }
                    catch (HttpRequestException) { errors.Add("transport error"); break; }
                }
                var warm = samples.Order().ToArray();
                string Format(double? value) => value?.ToString("F1",CultureInfo.InvariantCulture) ?? "—";
                var median = warm.Length == 0 ? (double?)null : (warm[(warm.Length-1)/2]+warm[warm.Length/2])/2;
                var p95 = warm.Length == 0 ? (double?)null : warm[(int)Math.Ceiling(warm.Length*.95)-1];
                var error = errors.Count == 0 ? "0" : $"{string.Join(", ",errors)} ({warm.Length}/20 warm samples)";
                if (errors.Count != 0) failures.Add($"{size} {name}: {error}");
                var row = $"| {size} | {name} | {Format(first)} | {Format(median)} | {Format(p95)} | {bytes} | {error} |";
                output.WriteLine(row);
                evidence.Add(row);
            }
        }
        if (Environment.GetEnvironmentVariable("SCHOOL_BENCHMARK_OUTPUT") is { Length: > 0 } file)
            await File.WriteAllLinesAsync(file,evidence);
        Assert.True(failures.Count == 0, string.Join(Environment.NewLine,failures));
    }
}
