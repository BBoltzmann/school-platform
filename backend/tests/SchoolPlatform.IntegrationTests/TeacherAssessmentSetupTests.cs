using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Platform;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Domain.Staff;
using SchoolPlatform.Domain.Students;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class TeacherAssessmentSetupTests
{
    [Fact]
    public async Task CustomOfferingDoesNotHideCurrentAssignmentOrGrantAnotherTeacherAccess()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync(seed: false);
        Guid assignedStaffId, otherStaffId, classId, mathId, termId, studentId;
        using (var scope = factory.Services.CreateScope())
        {
            var bootstrap = scope.ServiceProvider.GetRequiredService<ISchoolBootstrapService>();
            await bootstrap.BootstrapAsync(new BootstrapSchoolRequest("Example School", "example-school", "Main", "admin@example.test", "Alex", "Admin", "Local-admin-password-123"));
            var db = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
            var tenantId = await db.Tenants.Select(x => x.Id).SingleAsync();
            var campusId = await db.Campuses.Select(x => x.Id).SingleAsync();
            var session = new AcademicSession(tenantId, "Example session", new DateOnly(2025, 1, 1), new DateOnly(2030, 12, 31), true);
            var term = new AcademicTerm(tenantId, session.Id, "Term 1", new DateOnly(2025, 1, 1), new DateOnly(2030, 12, 31), 1);
            var level = new AcademicLevel(tenantId, "Junior", "Secondary", 1);
            var classroom = new ClassGroup(tenantId, campusId, level.Id, "JSS 1");
            classroom.SetSubjectOfferingMode(true); // no active custom Mathematics offering
            var math = new Subject(tenantId, "Mathematics", "MATH", "Core");
            var assigned = new StaffMember(tenantId, "T001", "Ada", null, "Teacher", "Female", null, "teacher@example.test", "08000000000", null, new DateOnly(2025, 1, 1), "Teacher", null, "Full-Time", true);
            var other = new StaffMember(tenantId, "T002", "Bola", null, "Teacher", "Female", null, "other@example.test", "08000000001", null, new DateOnly(2025, 1, 1), "Teacher", null, "Full-Time", true);
            var student = new Student(tenantId, "E2E001", "Fictional", null, "Learner", new DateOnly(2010, 1, 1), "Female", new DateOnly(2025, 1, 1), null, null);
            db.AddRange(session, term, level, classroom, math, assigned, other, student);
            db.TeachingAssignments.Add(new TeachingAssignment(tenantId, assigned.Id, session.Id, classroom.Id, math.Id));
            db.StudentEnrollments.Add(new StudentEnrollment(tenantId, student.Id, session.Id, level.Id, classroom.Id, new DateOnly(2025, 1, 1), true));
            await db.SaveChangesAsync();
            assignedStaffId = assigned.Id; otherStaffId = other.Id; classId = classroom.Id; mathId = math.Id; termId = term.Id; studentId = student.Id;
        }

        var admin = await LoginAsync(client, "admin@example.test", "Local-admin-password-123");
        await ActivateTeacherAsync(client, admin, assignedStaffId, "teacher@example.test");
        await ActivateTeacherAsync(client, admin, otherStaffId, "other@example.test");
        var teacher = await LoginAsync(client, "teacher@example.test", "Local-teacher-password-123");
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", teacher);
        using var setup = JsonDocument.Parse(await client.GetStringAsync("/api/assessments/setup"));
        Assert.Contains(setup.RootElement.GetProperty("classes").EnumerateArray(), item => item.GetProperty("id").GetGuid() == classId);
        Assert.Contains(setup.RootElement.GetProperty("assignments").EnumerateArray(), item => item.GetProperty("classGroupId").GetGuid() == classId && item.GetProperty("subjectId").GetGuid() == mathId);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync($"/api/assessments?academicTermId={termId}&classGroupId={classId}&subjectId={mathId}")).StatusCode);

        var created = await client.PostAsJsonAsync("/api/assessments", new { academicTermId = termId, classGroupId = classId, subjectId = mathId, type = "Test", title = "Fictional persistence check", maximumScore = 20m, weightPercentage = 20m });
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        using var createdJson = JsonDocument.Parse(await created.Content.ReadAsStringAsync());
        var assessmentId = createdJson.RootElement.GetProperty("id").GetGuid();
        using var initialSheet = JsonDocument.Parse(await client.GetStringAsync($"/api/assessments/{assessmentId}/scores"));
        var revision = initialSheet.RootElement.GetProperty("revision").GetString();
        var saved = await client.PutAsJsonAsync($"/api/assessments/{assessmentId}/scores", new { expectedRevision = revision, scores = new[] { new { studentId, rawScore = 17m } } });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        using var savedJson = JsonDocument.Parse(await saved.Content.ReadAsStringAsync());
        Assert.Equal(17m, savedJson.RootElement.GetProperty("students")[0].GetProperty("rawScore").GetDecimal());
        var stale = await client.PutAsJsonAsync($"/api/assessments/{assessmentId}/scores", new { expectedRevision = revision, scores = new[] { new { studentId, rawScore = 5m } } });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var legacy = await client.PutAsJsonAsync($"/api/assessments/{assessmentId}/scores", new { scores = new[] { new { studentId, rawScore = 5m } } });
        Assert.Equal(HttpStatusCode.Conflict, legacy.StatusCode);
        using var reopenedAssessments = JsonDocument.Parse(await client.GetStringAsync($"/api/assessments?academicTermId={termId}&classGroupId={classId}&subjectId={mathId}"));
        Assert.Contains(reopenedAssessments.RootElement.EnumerateArray(), item => item.GetProperty("id").GetGuid() == assessmentId && item.GetProperty("title").GetString() == "Fictional persistence check");
        using var reopenedScores = JsonDocument.Parse(await client.GetStringAsync($"/api/assessments/{assessmentId}/scores"));
        Assert.Equal(17m, reopenedScores.RootElement.GetProperty("students")[0].GetProperty("rawScore").GetDecimal());
        var concurrentRevision = reopenedScores.RootElement.GetProperty("revision").GetString();
        var concurrent = await Task.WhenAll(
            client.PutAsJsonAsync($"/api/assessments/{assessmentId}/scores", new { expectedRevision = concurrentRevision, scores = new[] { new { studentId, rawScore = 13m } } }),
            client.PutAsJsonAsync($"/api/assessments/{assessmentId}/scores", new { expectedRevision = concurrentRevision, scores = new[] { new { studentId, rawScore = 14m } } }));
        Assert.Equal(1, concurrent.Count(x => x.StatusCode == HttpStatusCode.OK));
        Assert.Equal(1, concurrent.Count(x => x.StatusCode == HttpStatusCode.Conflict));
        using var concurrentResult = JsonDocument.Parse(await client.GetStringAsync($"/api/assessments/{assessmentId}/scores"));
        Assert.Contains(concurrentResult.RootElement.GetProperty("students")[0].GetProperty("rawScore").GetDecimal(), new[] { 13m, 14m });

        var otherTeacher = await LoginAsync(client, "other@example.test", "Local-teacher-password-123");
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", otherTeacher);
        using var otherSetup = JsonDocument.Parse(await client.GetStringAsync("/api/assessments/setup"));
        Assert.DoesNotContain(otherSetup.RootElement.GetProperty("classes").EnumerateArray(), item => item.GetProperty("id").GetGuid() == classId);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync($"/api/assessments?academicTermId={termId}&classGroupId={classId}&subjectId={mathId}")).StatusCode);
    }

    [Fact]
    public async Task AdminSeesClassOfferingsAndTeacherSetupTracksCurrentAssignments()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync(seed: false);
        Guid staffId, jss1GapId, jss1OfferedId, jss2Id, digitalTechnologyId, englishId, termId, studentId;
        using (var scope = factory.Services.CreateScope())
        {
            var bootstrap = scope.ServiceProvider.GetRequiredService<ISchoolBootstrapService>();
            await bootstrap.BootstrapAsync(new BootstrapSchoolRequest("Example School", "example-school", "Main", "admin@example.test", "Alex", "Admin", "Local-admin-password-123"));
            var db = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
            var tenantId = await db.Tenants.Select(x => x.Id).SingleAsync();
            var campusId = await db.Campuses.Select(x => x.Id).SingleAsync();
            var session = new AcademicSession(tenantId, "Example session", new DateOnly(2025, 1, 1), new DateOnly(2030, 12, 31), true);
            var term = new AcademicTerm(tenantId, session.Id, "Term 1", new DateOnly(2025, 1, 1), new DateOnly(2030, 12, 31), 1);
            var level = new AcademicLevel(tenantId, "Junior", "Secondary", 1);
            var jss1Gap = new ClassGroup(tenantId, campusId, level.Id, "JSS 1 - assignment only");
            var jss1Offered = new ClassGroup(tenantId, campusId, level.Id, "JSS 1 - offered");
            var jss2 = new ClassGroup(tenantId, campusId, level.Id, "JSS 2");
            jss1Gap.SetSubjectOfferingMode(true);
            jss1Offered.SetSubjectOfferingMode(true);
            jss2.SetSubjectOfferingMode(true);
            var digitalTechnology = new Subject(tenantId, "Digital Technology", "DT-E2E", "Elective");
            var english = new Subject(tenantId, "English Studies", "ENG-E2E", "Core");
            var teacherStaff = new StaffMember(tenantId, "T001", "Ada", null, "Teacher", "Female", null, "teacher@example.test", "08000000000", null, new DateOnly(2025, 1, 1), "Teacher", null, "Full-Time", true);
            var student = new Student(tenantId, "FICTIONAL001", "Fictional", null, "Learner", new DateOnly(2010, 1, 1), "Female", new DateOnly(2025, 1, 1), null, null);
            db.AddRange(session, term, level, jss1Gap, jss1Offered, jss2, digitalTechnology, english, teacherStaff, student);
            // Case A: active JSS 1 Digital Technology assignment, no matching offering.
            // English is actively offered but has no teacher assignment.
            db.TeachingAssignments.Add(new TeachingAssignment(tenantId, teacherStaff.Id, session.Id, jss1Gap.Id, digitalTechnology.Id));
            db.ClassSubjects.Add(new ClassSubject(tenantId, jss1Gap.Id, english.Id));
            // Case B and control: offering and current-session assignment both exist.
            db.ClassSubjects.AddRange(new ClassSubject(tenantId, jss1Offered.Id, digitalTechnology.Id),
                new ClassSubject(tenantId, jss2.Id, digitalTechnology.Id));
            db.TeachingAssignments.AddRange(new TeachingAssignment(tenantId, teacherStaff.Id, session.Id, jss1Offered.Id, digitalTechnology.Id),
                new TeachingAssignment(tenantId, teacherStaff.Id, session.Id, jss2.Id, digitalTechnology.Id));
            db.StudentEnrollments.Add(new StudentEnrollment(tenantId, student.Id, session.Id, level.Id, jss1Offered.Id, new DateOnly(2025, 1, 1), true));
            await db.SaveChangesAsync();
            staffId = teacherStaff.Id; jss1GapId = jss1Gap.Id; jss1OfferedId = jss1Offered.Id; jss2Id = jss2.Id;
            digitalTechnologyId = digitalTechnology.Id; englishId = english.Id; termId = term.Id; studentId = student.Id;
        }

        var admin = await LoginAsync(client, "admin@example.test", "Local-admin-password-123");
        await ActivateTeacherAsync(client, admin, staffId, "teacher@example.test");
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", admin);
        using var adminSetup = JsonDocument.Parse(await client.GetStringAsync("/api/assessments/setup"));
        var adminPairs = adminSetup.RootElement.GetProperty("assignments").EnumerateArray().ToArray();
        Assert.Contains(adminPairs, x => x.GetProperty("classGroupId").GetGuid() == jss1GapId && x.GetProperty("subjectId").GetGuid() == englishId);
        Assert.DoesNotContain(adminPairs, x => x.GetProperty("classGroupId").GetGuid() == jss1GapId && x.GetProperty("subjectId").GetGuid() == digitalTechnologyId);
        Assert.Contains(adminPairs, x => x.GetProperty("classGroupId").GetGuid() == jss1OfferedId && x.GetProperty("subjectId").GetGuid() == digitalTechnologyId);
        Assert.Contains(adminPairs, x => x.GetProperty("classGroupId").GetGuid() == jss2Id && x.GetProperty("subjectId").GetGuid() == digitalTechnologyId);
        var adminCreate = await client.PostAsJsonAsync("/api/assessments", new { academicTermId = termId, classGroupId = jss1GapId, subjectId = englishId, type = "Test", title = "Offered but unassigned", maximumScore = 20m, weightPercentage = 20m });
        Assert.Equal(HttpStatusCode.OK, adminCreate.StatusCode);

        var teacherToken = await LoginAsync(client, "teacher@example.test", "Local-teacher-password-123");
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", teacherToken);
        using var teacherSetup = JsonDocument.Parse(await client.GetStringAsync("/api/assessments/setup"));
        var teacherPairs = teacherSetup.RootElement.GetProperty("assignments").EnumerateArray().ToArray();
        var oldApiExpected = Environment.GetEnvironmentVariable("ASSESSMENT_SETUP_EXPECT_OLD") == "1";
        var teacherGetsGapPair = teacherPairs.Any(x => x.GetProperty("classGroupId").GetGuid() == jss1GapId && x.GetProperty("subjectId").GetGuid() == digitalTechnologyId);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync($"/api/assessments?academicTermId={termId}&classGroupId={jss1GapId}&subjectId={digitalTechnologyId}")).StatusCode);
        static string DescribePairs(JsonElement setup)
        {
            var classes = setup.GetProperty("classes").EnumerateArray().ToDictionary(x => x.GetProperty("id").GetGuid(), x => x.GetProperty("name").GetString());
            var subjects = setup.GetProperty("subjects").EnumerateArray().ToDictionary(x => x.GetProperty("id").GetGuid(), x => x.GetProperty("name").GetString());
            return string.Join("; ", setup.GetProperty("assignments").EnumerateArray().Select(x => $"{classes[x.GetProperty("classGroupId").GetGuid()]} / {subjects[x.GetProperty("subjectId").GetGuid()]}"));
        }
        Console.WriteLine($"ADMIN setup pairs: {DescribePairs(adminSetup.RootElement)}");
        Console.WriteLine($"TEACHER setup pairs: {DescribePairs(teacherSetup.RootElement)}");
        Console.WriteLine($"Fixture checks: admin unassigned English offered={adminPairs.Any(x => x.GetProperty("classGroupId").GetGuid() == jss1GapId && x.GetProperty("subjectId").GetGuid() == englishId)}; teacher assigned-only Digital Technology in JSS 1={teacherGetsGapPair}; teacher JSS 1 offered Digital Technology={teacherPairs.Any(x => x.GetProperty("classGroupId").GetGuid() == jss1OfferedId && x.GetProperty("subjectId").GetGuid() == digitalTechnologyId)}; teacher JSS 2 Digital Technology control={teacherPairs.Any(x => x.GetProperty("classGroupId").GetGuid() == jss2Id && x.GetProperty("subjectId").GetGuid() == digitalTechnologyId)}");
        Assert.Equal(!oldApiExpected, teacherGetsGapPair);
        Assert.Contains(teacherPairs, x => x.GetProperty("classGroupId").GetGuid() == jss1OfferedId && x.GetProperty("subjectId").GetGuid() == digitalTechnologyId);
        Assert.Contains(teacherPairs, x => x.GetProperty("classGroupId").GetGuid() == jss2Id && x.GetProperty("subjectId").GetGuid() == digitalTechnologyId);
        Assert.DoesNotContain(teacherPairs, x => x.GetProperty("classGroupId").GetGuid() == jss1GapId && x.GetProperty("subjectId").GetGuid() == englishId);

        var teacherAssessment = await client.PostAsJsonAsync("/api/assessments", new { academicTermId = termId, classGroupId = jss1OfferedId, subjectId = digitalTechnologyId, type = "Test", title = "Fictional JSS 1 Digital Technology", maximumScore = 20m, weightPercentage = 20m });
        Assert.Equal(HttpStatusCode.OK, teacherAssessment.StatusCode);
        using var assessmentJson = JsonDocument.Parse(await teacherAssessment.Content.ReadAsStringAsync());
        var assessmentId = assessmentJson.RootElement.GetProperty("id").GetGuid();
        using var initialSheet = JsonDocument.Parse(await client.GetStringAsync($"/api/assessments/{assessmentId}/scores"));
        var sheetRevision = initialSheet.RootElement.TryGetProperty("revision", out var revisionProperty) ? revisionProperty.GetString() : null;
        var scoreSave = await client.PutAsJsonAsync($"/api/assessments/{assessmentId}/scores", new { expectedRevision = sheetRevision, scores = new[] { new { studentId, rawScore = 18m } } });
        Assert.Equal(HttpStatusCode.OK, scoreSave.StatusCode);
        using var reopenedScores = JsonDocument.Parse(await client.GetStringAsync($"/api/assessments/{assessmentId}/scores"));
        Assert.Equal(18m, reopenedScores.RootElement.GetProperty("students")[0].GetProperty("rawScore").GetDecimal());
    }

    [Fact]
    public async Task TeacherPortalUsesOnlyCurrentSessionAssignmentsAndEnrollments()
    {
        using var factory = new AuthenticationFactory();
        using var client = await factory.InitializeAsync(seed: false);
        Guid staffId, currentClassId, oldClassId;
        using (var scope = factory.Services.CreateScope())
        {
            var bootstrap = scope.ServiceProvider.GetRequiredService<ISchoolBootstrapService>();
            await bootstrap.BootstrapAsync(new BootstrapSchoolRequest("Example School", "example-school", "Main", "admin@example.test", "Alex", "Admin", "Local-admin-password-123"));
            var db = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
            var tenantId = await db.Tenants.Select(x => x.Id).SingleAsync();
            var campusId = await db.Campuses.Select(x => x.Id).SingleAsync();
            var current = new AcademicSession(tenantId, "Current", new DateOnly(2025, 1, 1), new DateOnly(2030, 12, 31), true);
            var old = new AcademicSession(tenantId, "Old", new DateOnly(2023, 1, 1), new DateOnly(2023, 12, 31));
            var level = new AcademicLevel(tenantId, "Junior", "Secondary", 1);
            var currentClass = new ClassGroup(tenantId, campusId, level.Id, "JSS 1");
            var oldClass = new ClassGroup(tenantId, campusId, level.Id, "JSS 2");
            var math = new Subject(tenantId, "Mathematics", "MATH", "Core");
            var teacher = new StaffMember(tenantId, "T001", "Ada", null, "Teacher", "Female", null, "teacher@example.test", "08000000000", null, new DateOnly(2025, 1, 1), "Teacher", null, "Full-Time", true);
            var currentStudent = new Student(tenantId, "CUR001", "Current", null, "Student", new DateOnly(2010, 1, 1), "Female", new DateOnly(2025, 1, 1), null, null);
            var oldStudent = new Student(tenantId, "OLD001", "Old", null, "Student", new DateOnly(2010, 1, 1), "Female", new DateOnly(2023, 1, 1), null, null);
            db.AddRange(current, old, level, currentClass, oldClass, math, teacher, currentStudent, oldStudent);
            db.TeachingAssignments.AddRange(new TeachingAssignment(tenantId, teacher.Id, current.Id, currentClass.Id, math.Id), new TeachingAssignment(tenantId, teacher.Id, old.Id, oldClass.Id, math.Id));
            db.StudentEnrollments.AddRange(new StudentEnrollment(tenantId, currentStudent.Id, current.Id, level.Id, currentClass.Id, new DateOnly(2025, 1, 1), true), new StudentEnrollment(tenantId, oldStudent.Id, old.Id, level.Id, currentClass.Id, new DateOnly(2023, 1, 1), true));
            await db.SaveChangesAsync();
            staffId = teacher.Id; currentClassId = currentClass.Id; oldClassId = oldClass.Id;
        }
        var admin = await LoginAsync(client, "admin@example.test", "Local-admin-password-123");
        await ActivateTeacherAsync(client, admin, staffId, "teacher@example.test");
        var token = await LoginAsync(client, "teacher@example.test", "Local-teacher-password-123");
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var portal = JsonDocument.Parse(await client.GetStringAsync("/api/me/teacher-portal"));
        var classes = portal.RootElement.GetProperty("classes").EnumerateArray().ToArray();
        var subjects = portal.RootElement.GetProperty("subjects").EnumerateArray().ToArray();
        var students = portal.RootElement.GetProperty("students").EnumerateArray().ToArray();
        Assert.Single(classes); Assert.Equal(currentClassId, classes[0].GetProperty("id").GetGuid());
        Assert.Single(subjects); Assert.Equal(1, subjects[0].GetProperty("studentCount").GetInt32());
        Assert.Single(students); Assert.Equal("CUR001", students[0].GetProperty("admissionNumber").GetString());
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync($"/api/me/classes/{oldClassId}/timetable")).StatusCode);
    }

    private static async Task<string> LoginAsync(HttpClient client, string email, string password)
    {
        client.DefaultRequestHeaders.Authorization = null;
        var response = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(email, password, "example-school"));
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<LoginResult>())!.AccessToken;
    }

    private static async Task ActivateTeacherAsync(HttpClient client, string admin, Guid staffId, string email)
    {
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", admin);
        var invitationResponse = await client.PostAsJsonAsync($"/api/staff/{staffId}/teacher-invite", new { });
        invitationResponse.EnsureSuccessStatusCode();
        using var invite = JsonDocument.Parse(await invitationResponse.Content.ReadAsStringAsync());
        var url = new Uri(invite.RootElement.GetProperty("inviteUrl").GetString()!);
        var token = Uri.UnescapeDataString(url.Query["?token=".Length..]);
        client.DefaultRequestHeaders.Authorization = null;
        var activation = await client.PostAsJsonAsync("/api/auth/teacher-invite/activate", new { token, email, password = "Local-teacher-password-123" });
        activation.EnsureSuccessStatusCode();
    }
}
