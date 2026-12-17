using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Assessments;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Application.Platform;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Domain.Assessments;
using SchoolPlatform.Domain.Staff;
using SchoolPlatform.Domain.Students;
using SchoolPlatform.Domain.Timetabling;
using SchoolPlatform.Infrastructure.Academics;
using SchoolPlatform.Infrastructure.Assessments;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class AssessmentEligibilityTests
{
    [PostgresTimetableFact]
    public async Task IndividualOfferingsGateMarksAndPreserveHistoricalGradebookScores()
    {
        await using var f = await Fixture.Create();
        var core = new Subject(f.TenantId, "Individual core", "IND-CORE", "Core");
        var extra = new Subject(f.TenantId, "Individual extra", "IND-EXTRA", "Elective");
        var coreAssessment = new AcademicAssessment(f.TenantId, f.Session.Id, f.Term.Id, f.Class.Id, core.Id, "Test", "Core", 20, 100, 1);
        var extraAssessment = new AcademicAssessment(f.TenantId, f.Session.Id, f.Term.Id, f.Class.Id, extra.Id, "Test", "Extra", 20, 100, 1);
        var later = new AcademicTerm(f.TenantId, f.Session.Id, "Different term", new(2027, 1, 1), new(2027, 4, 1), 2);
        f.Class.SetSubjectOfferingMode(true);
        var staff = await f.Db.StaffMembers.SingleAsync(x => x.UserId == f.UserId);
        f.Db.AddRange(new TeachingAssignment(f.TenantId, staff.Id, f.Session.Id, f.Class.Id, core.Id),
            new TeachingAssignment(f.TenantId, staff.Id, f.Session.Id, f.Class.Id, extra.Id));
        f.Db.AddRange(core, extra, coreAssessment, extraAssessment, later, new ClassSubject(f.TenantId, f.Class.Id, core.Id));
        await f.Db.SaveChangesAsync();
        Assert.Equal(f.Pupils.Length, (await f.Service.GetScoreSheetAsync(coreAssessment.Id)).Students.Count);
        Assert.Empty((await f.Service.GetScoreSheetAsync(extraAssessment.Id)).Students);
        await f.Save(coreAssessment.Id, new SaveAssessmentScoreItemRequest(f.Pupils[0].Id, 12));
        var first = await f.Db.StudentEnrollments.SingleAsync(x => x.StudentId == f.Pupils[0].Id && x.IsCurrent);
        var second = await f.Db.StudentEnrollments.SingleAsync(x => x.StudentId == f.Pupils[1].Id && x.IsCurrent);
        f.Db.AddRange(
            new StudentSubjectOfferingChange(f.TenantId, first.Id, f.Class.Id, f.Term.Id, core.Id, "Exclude", f.UserId, "No longer studies the subject"),
            new StudentSubjectOfferingChange(f.TenantId, second.Id, f.Class.Id, f.Term.Id, extra.Id, "Include", f.UserId, "Individual elective"));
        await f.Db.SaveChangesAsync();
        Assert.DoesNotContain((await f.Service.GetScoreSheetAsync(coreAssessment.Id)).Students, x => x.StudentId == first.StudentId);
        Assert.Equal(second.StudentId, Assert.Single((await f.Service.GetScoreSheetAsync(extraAssessment.Id)).Students).StudentId);
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Save(coreAssessment.Id, new SaveAssessmentScoreItemRequest(first.StudentId, 18)));
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Save(extraAssessment.Id, new SaveAssessmentScoreItemRequest(first.StudentId, 18)));
        await f.Save(extraAssessment.Id, new SaveAssessmentScoreItemRequest(second.StudentId, 14));
        Assert.Equal(12, await f.Db.AcademicAssessmentScores.Where(x => x.AcademicAssessmentId == coreAssessment.Id && x.StudentId == first.StudentId).Select(x => x.RawScore).SingleAsync());
        Assert.Contains((await f.Service.GetGradebookAsync(f.Term.Id, f.Class.Id, core.Id)).Students, x => x.StudentId == first.StudentId);
        Assert.Equal(f.Pupils.Length, await AssessmentEligibility.Eligible(f.Db, f.TenantId, f.Session.Id, later.Id, f.Class.Id, core.Id).CountAsync());
        var restored = new StudentSubjectOfferingChange(f.TenantId, first.Id, f.Class.Id, f.Term.Id, core.Id, "Inherit", f.UserId, "Restore class default");
        f.Db.Add(restored);
        await f.Db.SaveChangesAsync();
        Assert.Contains((await f.Service.GetScoreSheetAsync(coreAssessment.Id)).Students, x => x.StudentId == first.StudentId);
        Assert.Equal(2, await f.Db.Set<StudentSubjectOfferingChange>().CountAsync(x => x.EnrollmentId == first.Id));
    }

    [PostgresTimetableFact]
    public async Task ClosedTermDefaultsAndPlacementSurviveClassChanges()
    {
        await using var f = await Fixture.Create();
        f.Class.SetSubjectOfferingMode(true);
        var destination = new ClassGroup(f.TenantId, f.Class.CampusId, f.Class.AcademicLevelId, "Destination");
        f.Db.Add(destination);
        var next = new AcademicTerm(f.TenantId, f.Session.Id, "Next term", new(2027, 1, 2), new(2027, 3, 30), 2);
        f.Db.Add(next);
        await f.Db.SaveChangesAsync();
        var enrollment = await f.Db.StudentEnrollments.SingleAsync(x => x.StudentId == f.Pupils[0].Id);
        var transfer = new DateOnly(2027, 1, 2);
        await SubjectOfferingHistory.CaptureClosedTermsAsync(f.Db, f.TenantId, f.Class.Id, f.Session.Id, transfer, default);
        SubjectOfferingHistory.ArchivePlacement(f.Db, f.TenantId, enrollment.StudentId,
            new(enrollment.Id, f.Session.Id, f.Class.Id, enrollment.EnrollmentDate, transfer));
        var removed = await f.Db.ClassSubjects.SingleAsync(x => x.ClassGroupId == f.Class.Id && x.SubjectId == f.A.Id);
        removed.Deactivate();
        enrollment.UpdatePlacement(destination.AcademicLevelId, destination.Id, transfer);
        await f.Db.SaveChangesAsync();
        Assert.Contains(f.A.Id, await SubjectOfferingHistory.ResolveDefaultsAsync(f.Db, f.TenantId, f.Class.Id, f.Session.Id, f.Term.Id, true, default));
        Assert.DoesNotContain(f.A.Id, await SubjectOfferingHistory.ResolveDefaultsAsync(f.Db, f.TenantId, f.Class.Id, f.Session.Id, next.Id, true, default));
        var previous = await SubjectOfferingHistory.ResolvePlacementAsync(f.Db, f.TenantId, enrollment.StudentId, f.Session.Id, f.Term.EndDate, default);
        Assert.Equal(f.Class.Id, previous!.ClassId);
        Assert.Null(await SubjectOfferingHistory.ResolvePlacementAsync(f.Db, f.TenantId, enrollment.StudentId, f.Session.Id, next.EndDate, default));
        Assert.Null(await SubjectOfferingHistory.ResolvePlacementAsync(f.Db, Guid.NewGuid(), enrollment.StudentId, f.Session.Id, f.Term.EndDate, default));
    }

    [Fact]
    public async Task ExplicitChoicesAreAuthoritativeAndZeroScoreStudentsRemainVisible()
    {
        await using var f = await Fixture.Create();
        f.Db.StudentParallelSubjectChoices.Add(new(f.TenantId, f.Pupils[0].Id, f.Session.Id, f.Class.Id, f.Group.Id, f.A.Id));
        f.Db.AcademicAssessmentScores.Add(new(f.TenantId, f.AssessmentB.Id, f.Pupils[0].Id, 12));
        await f.Db.SaveChangesAsync();
        var selected = await f.Service.GetScoreSheetAsync(f.AssessmentA.Id);
        Assert.Single(selected.Students); Assert.Null(selected.Students.Single().RawScore);
        Assert.Empty((await f.Service.GetScoreSheetAsync(f.AssessmentB.Id)).Students);
        Assert.Single((await f.Service.GetGradebookAsync(f.Term.Id, f.Class.Id, f.B.Id)).Students); // historical evidence is preserved
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Save(f.AssessmentB.Id, new SaveAssessmentScoreItemRequest(f.Pupils[0].Id, 13)));
    }

    [PostgresTimetableFact]
    public async Task ParallelMembersAreIndividuallySelectableWithoutChangingLegacyChoicesOrOtherPupils()
    {
        await using var f = await Fixture.Create();
        var first = await f.Db.StudentEnrollments.SingleAsync(x => x.StudentId == f.Pupils[0].Id);
        var second = await f.Db.StudentEnrollments.SingleAsync(x => x.StudentId == f.Pupils[1].Id);
        f.Db.AddRange(new StudentParallelSubjectChoice(f.TenantId, first.StudentId, f.Session.Id, f.Class.Id, f.Group.Id, f.A.Id),
            new StudentParallelSubjectChoice(f.TenantId, second.StudentId, f.Session.Id, f.Class.Id, f.Group.Id, f.B.Id),
            new AcademicAssessmentScore(f.TenantId, f.AssessmentA.Id, first.StudentId, 12));
        await f.Db.SaveChangesAsync();
        f.Db.Add(new StudentSubjectOfferingChange(f.TenantId, first.Id, f.Class.Id, f.Term.Id, f.B.Id, "Include", f.UserId, "Takes both subjects"));
        await f.Db.SaveChangesAsync();
        Assert.Contains((await f.Service.GetScoreSheetAsync(f.AssessmentA.Id)).Students, x => x.StudentId == first.StudentId);
        Assert.Equal(2, (await f.Service.GetScoreSheetAsync(f.AssessmentB.Id)).Students.Count);
        f.Db.Add(new StudentSubjectOfferingChange(f.TenantId, first.Id, f.Class.Id, f.Term.Id, f.A.Id, "Exclude", f.UserId, "Individual removal"));
        await f.Db.SaveChangesAsync();
        Assert.DoesNotContain((await f.Service.GetScoreSheetAsync(f.AssessmentA.Id)).Students, x => x.StudentId == first.StudentId);
        Assert.Contains((await f.Service.GetScoreSheetAsync(f.AssessmentB.Id)).Students, x => x.StudentId == first.StudentId);
        Assert.Contains((await f.Service.GetScoreSheetAsync(f.AssessmentB.Id)).Students, x => x.StudentId == second.StudentId);
        Assert.Equal(12, (await f.Db.AcademicAssessmentScores.SingleAsync()).RawScore);
        Assert.Equal(2, await f.Db.StudentParallelSubjectChoices.CountAsync());
        Assert.Equal(2, await f.Db.ParallelSubjectGroupMembers.CountAsync());
        Assert.Equal(2, await f.Db.ClassSubjects.CountAsync());
    }

    [PostgresTimetableFact]
    public async Task ScoreSaveWaitsForConcurrentIndividualRemovalAndDoesNotWriteForRemovedPupil()
    {
        await using var f = await Fixture.Create();
        f.Db.StudentParallelSubjectChoices.Add(new(f.TenantId, f.Pupils[0].Id, f.Session.Id, f.Class.Id, f.Group.Id, f.A.Id));
        await f.Db.SaveChangesAsync();
        var sheet = await f.Service.GetScoreSheetAsync(f.AssessmentA.Id);
        var enrollment = await f.Db.StudentEnrollments.SingleAsync(x => x.StudentId == f.Pupils[0].Id);
        await using var tx = await f.Db.Database.BeginTransactionAsync();
        await f.Db.Database.ExecuteSqlInterpolatedAsync($"""
            SELECT "Id" FROM student_enrollments WHERE "TenantId" = {f.TenantId} AND "Id" = {enrollment.Id} FOR UPDATE
            """);
        f.Db.Add(new StudentSubjectOfferingChange(f.TenantId, enrollment.Id, f.Class.Id, f.Term.Id, f.A.Id,
            "Exclude", f.UserId, "Fictional removal"));
        await f.Db.SaveChangesAsync();
        using var scope = f.Factory.Services.CreateScope();
        var otherDb = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var service = new AssessmentService(otherDb, f, new Context(f.TenantId, f.UserId, false));
        var saving = service.SaveScoresAsync(f.AssessmentA.Id,
            new([new SaveAssessmentScoreItemRequest(f.Pupils[0].Id, 15)], sheet.Revision));
        await tx.CommitAsync();
        await Assert.ThrowsAsync<InvalidOperationException>(() => saving);
        Assert.False(await f.Db.AcademicAssessmentScores.AnyAsync(x => x.StudentId == f.Pupils[0].Id && x.AcademicAssessmentId == f.AssessmentA.Id));
    }

    [Fact]
    public async Task LegacyScoresRemainAvailableForReviewWithoutCreatingChoices()
    {
        await using var f = await Fixture.Create();
        var score = new AcademicAssessmentScore(f.TenantId, f.AssessmentA.Id, f.Pupils[0].Id, 12);
        f.Db.Add(score); await f.Db.SaveChangesAsync();
        var sheet = await f.Service.GetScoreSheetAsync(f.AssessmentA.Id);
        Assert.Empty(sheet.Students);
        Assert.Contains("missing_parallel_choices", sheet.Readiness!.Reasons);
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Save(f.AssessmentA.Id, new SaveAssessmentScoreItemRequest(f.Pupils[0].Id, 15)));
        var gradebook = await f.Service.GetGradebookAsync(f.Term.Id, f.Class.Id, f.A.Id);
        Assert.Equal(12, Assert.Single(gradebook.Students).Scores.Single().RawScore);
        Assert.Empty(await f.Db.StudentParallelSubjectChoices.ToListAsync());
        Assert.Equal(12, (await f.Db.AcademicAssessmentScores.SingleAsync()).RawScore);
        Assert.Empty((await f.Service.GetScoreSheetAsync(f.AssessmentB.Id)).Students);
    }

    [Fact]
    public async Task EvidenceInOtherTermsSessionsClassesOrVoidedMarksDoesNotGrantEntry()
    {
        await using var f = await Fixture.Create();
        var otherTerm = new AcademicTerm(f.TenantId, f.Session.Id, "Other", new(2027, 1, 1), new(2027, 4, 1), 2);
        var otherClass = new ClassGroup(f.TenantId, f.Class.CampusId, f.Class.AcademicLevelId, "SS3");
        var otherSession = new AcademicSession(f.TenantId, "Old", new(2024, 1, 1), new(2024, 12, 31), false);
        var oldTerm = new AcademicTerm(f.TenantId, otherSession.Id, "Old term", new(2024, 1, 1), new(2024, 4, 1), 1);
        f.Db.AddRange(otherTerm, otherClass, otherSession, oldTerm);
        var definitions = new[] {
            new AcademicAssessment(f.TenantId, f.Session.Id, otherTerm.Id, f.Class.Id, f.A.Id, "Test", "Other term", 20, 100, 1),
            new AcademicAssessment(f.TenantId, f.Session.Id, f.Term.Id, otherClass.Id, f.A.Id, "Test", "Other class", 20, 100, 1),
            new AcademicAssessment(f.TenantId, otherSession.Id, oldTerm.Id, f.Class.Id, f.A.Id, "Test", "Other session", 20, 100, 1) };
        f.Db.AddRange(definitions);
        foreach (var definition in definitions) f.Db.Add(new AcademicAssessmentScore(f.TenantId, definition.Id, f.Pupils[0].Id, 10));
        var voided = new AcademicAssessmentScore(f.TenantId, f.AssessmentA.Id, f.Pupils[1].Id, 10);
        voided.Void(f.UserId, "Incorrect subject selection"); f.Db.Add(voided);
        await f.Db.SaveChangesAsync();
        Assert.Empty((await f.Service.GetScoreSheetAsync(f.AssessmentA.Id)).Students);
    }

    [Fact]
    public async Task ConflictRequiresConfirmationAndResolutionIsAuditedIdempotentAndPreservesScores()
    {
        await using var f = await Fixture.Create();
        f.Db.AddRange(new AcademicAssessmentScore(f.TenantId, f.AssessmentA.Id, f.Pupils[0].Id, 10),
            new AcademicAssessmentScore(f.TenantId, f.AssessmentB.Id, f.Pupils[0].Id, 11));
        await f.Db.SaveChangesAsync();
        var report = await f.Readiness.ReportAsync(f.Term.Id, default);
        Assert.Equal("conflicting_evidence", report.Groups.Single().Students.Single(s => s.StudentId == f.Pupils[0].Id).State);
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Readiness.ApplyAsync(f.Review(0, f.A.Id), default));
        f.Db.ChangeTracker.Clear();
        var reviewed = f.Review(0, f.A.Id, conflict: true);
        await f.Readiness.ApplyAsync(reviewed, default); await f.Readiness.ApplyAsync(reviewed, default);
        Assert.Single(await f.Db.StudentParallelSubjectChoices.ToListAsync());
        Assert.Single(await f.Db.AuditLogs.Where(a => a.Action == "ParallelSubjectChoiceResolved").ToListAsync());
        Assert.Equal(2, await f.Db.AcademicAssessmentScores.CountAsync());
        Assert.Empty((await f.Service.GetScoreSheetAsync(f.AssessmentB.Id)).Students);
        Assert.Single((await f.Service.GetGradebookAsync(f.Term.Id, f.Class.Id, f.B.Id)).Students);
    }

    [Fact]
    public async Task SuggestionNeedsConfirmationAndBatchFailureRollsBackEverything()
    {
        await using var f = await Fixture.Create();
        f.Db.Add(new AcademicAssessmentScore(f.TenantId, f.AssessmentA.Id, f.Pupils[0].Id, 10)); await f.Db.SaveChangesAsync();
        var pupil = (await f.Readiness.ReportAsync(f.Term.Id, default)).Groups.Single().Students.Single(s => s.StudentId == f.Pupils[0].Id);
        Assert.Equal("suggested", pupil.State); Assert.Equal(f.A.Id, pupil.SuggestedSubjectId);
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Readiness.ApplyAsync(f.Review(0, f.A.Id, confirmed: false), default));
        var batch = f.Review(0, f.A.Id);
        batch = new([batch.Groups.Single() with { Choices = [new(f.Pupils[0].Id, f.A.Id, true), new(Guid.NewGuid(), f.B.Id, true)] }]);
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Readiness.ApplyAsync(batch, default));
        f.Db.ChangeTracker.Clear(); Assert.Empty(await f.Db.StudentParallelSubjectChoices.ToListAsync());
        Assert.Empty(await f.Db.AuditLogs.Where(a => a.Action == "ParallelSubjectChoiceResolved").ToListAsync());
    }

    [Fact]
    public async Task CrossTenantUnauthorizedAndWrongContextChangesAreRejected()
    {
        await using var f = await Fixture.Create();
        var context = new Context(Guid.NewGuid(), f.UserId, true);
        await Assert.ThrowsAsync<InvalidOperationException>(() => new AssessmentReadinessService(f.Db, context, context).ApplyAsync(f.Review(0, f.A.Id), default));
        context = new Context(f.TenantId, f.UserId, false);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => new AssessmentReadinessService(f.Db, context, context).ApplyAsync(f.Review(0, f.A.Id), default));
        foreach (var bad in new[] { f.Review(0, Guid.NewGuid()), new ApplyReviewedChoicesRequest([f.Review(0, f.A.Id).Groups.Single() with { AcademicSessionId = Guid.NewGuid() }]), new([f.Review(0, f.A.Id).Groups.Single() with { ClassGroupId = Guid.NewGuid() }]) })
            await Assert.ThrowsAsync<InvalidOperationException>(() => f.Readiness.ApplyAsync(bad, default));
        Assert.Empty(await f.Db.StudentParallelSubjectChoices.ToListAsync());
        var outsider = new Context(f.TenantId, Guid.NewGuid(), false);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => new AssessmentService(f.Db, outsider, outsider).GetScoreSheetAsync(f.AssessmentA.Id));
    }

    [Fact]
    public async Task DuplicateChoicesAreRejectedByServiceAndDatabase()
    {
        await using var f = await Fixture.Create();
        var group = f.Review(0, f.A.Id).Groups.Single();
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Readiness.ApplyAsync(new([group with { Choices = [new(f.Pupils[0].Id, f.A.Id, true), new(f.Pupils[0].Id, f.B.Id, true)] }]), default));
        f.Db.StudentParallelSubjectChoices.AddRange(new StudentParallelSubjectChoice(f.TenantId, f.Pupils[0].Id, f.Session.Id, f.Class.Id, f.Group.Id, f.A.Id),
            new StudentParallelSubjectChoice(f.TenantId, f.Pupils[0].Id, f.Session.Id, f.Class.Id, f.Group.Id, f.B.Id));
        await Assert.ThrowsAsync<DbUpdateException>(() => f.Db.SaveChangesAsync());
    }

    [Fact]
    public async Task ReadinessSeparatesChoicesComponentsWeightAndEnrollment()
    {
        await using var f = await Fixture.Create();
        var readiness = await f.Service.GetReadinessAsync(f.Term.Id, f.Class.Id, f.A.Id);
        Assert.Contains("missing_parallel_choices", readiness.Reasons); Assert.DoesNotContain("missing_components", readiness.Reasons);
        f.AssessmentA.Deactivate(); await f.Db.SaveChangesAsync();
        Assert.Contains("missing_components", (await f.Service.GetReadinessAsync(f.Term.Id, f.Class.Id, f.A.Id)).Reasons);
        f.AssessmentB.Update("Test", "Partial", 20, 10, 1); await f.Db.SaveChangesAsync();
        Assert.Contains("incomplete_weight", (await f.Service.GetReadinessAsync(f.Term.Id, f.Class.Id, f.B.Id)).Reasons);
        foreach (var e in await f.Db.StudentEnrollments.ToListAsync()) e.Deactivate();
        await f.Db.SaveChangesAsync();
        Assert.Contains("no_active_students", (await f.Service.GetReadinessAsync(f.Term.Id, f.Class.Id, f.B.Id)).Reasons);
    }

    [Fact]
    public async Task ReadinessFlagsMissingExamAcrossSubjectsIncludingAssessmentOnlyDefinitions()
    {
        await using var f = await Fixture.Create();
        var assessmentOnly = new Subject(f.TenantId, "Fictional assessment only", "REVIEW", "Elective");
        f.Db.Add(assessmentOnly);
        f.Db.Add(new AcademicAssessment(f.TenantId, f.Session.Id, f.Term.Id, f.Class.Id, assessmentOnly.Id, "Test", "CA only", 100, 100, 1));
        f.AssessmentB.Update("Exam", "Exam control", 100, 100, 1);
        await f.Db.SaveChangesAsync();

        var report = await f.Readiness.ReportAsync(f.Term.Id, default);
        Assert.Contains("missing_exam_component", report.Assignments.Single(x => x.SubjectId == f.A.Id && x.ClassGroupId == f.Class.Id).Readiness.Reasons);
        Assert.Contains("missing_exam_component", report.Assignments.Single(x => x.SubjectId == assessmentOnly.Id && x.ClassGroupId == f.Class.Id).Readiness.Reasons);
        Assert.DoesNotContain("missing_exam_component", report.Assignments.Single(x => x.SubjectId == f.B.Id && x.ClassGroupId == f.Class.Id).Readiness.Reasons);
    }

    [Fact]
    public async Task NewGroupsAreDraftUntilEveryPupilHasAReviewedChoice()
    {
        await using var f = await Fixture.Create();
        f.Group.Deactivate(); await f.Db.SaveChangesAsync();
        var service = new ParallelSubjectGroupService(f.Db, f);
        var offerings = await f.Db.ClassSubjects.Select(c => c.Id).ToArrayAsync();
        var created = await service.CreateAsync(f.Class.Id, new(f.Session.Id, "New options", offerings));
        Assert.True(created.IsDraft); Assert.False(created.IsActive); Assert.Equal(2, created.UnresolvedStudents);
        var review = new ReviewedGroupChoices(created.Id, f.Class.Id, f.Session.Id, f.Term.Id, [new(f.Pupils[0].Id, f.A.Id, true)], true);
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Readiness.ApplyAsync(new([review]), default));
        f.Db.ChangeTracker.Clear();
        await f.Readiness.ApplyAsync(new([review with { Choices = [new(f.Pupils[0].Id, f.A.Id, true), new(f.Pupils[1].Id, f.B.Id, true)] }]), default);
        var activated = await f.Db.ParallelSubjectGroups.SingleAsync(g => g.Id == created.Id);
        Assert.True(activated.IsActive); Assert.False(activated.IsDraft);
    }

    [Fact]
    public async Task UnaffectedClassesKeepTheirWholeActiveRoster()
    {
        await using var f = await Fixture.Create();
        f.Group.Deactivate(); await f.Db.SaveChangesAsync();
        Assert.Equal(2, (await f.Service.GetScoreSheetAsync(f.AssessmentA.Id)).Students.Count);
    }

    private sealed record Context(Guid TenantId, Guid UserId, bool Admin) : ITenantContext, ICurrentUserContext
    {
        public string TenantSlug => "example-school";
        public bool IsAuthenticated => true; public bool IsPlatformSuperAdmin => false;
        public Guid MembershipId => Guid.Empty; public string Email => "fictional@example.test";
        public IReadOnlyCollection<string> Roles => []; public IReadOnlyCollection<string> Permissions => [];
        public bool HasPermission(string permission) => Admin || permission == "teacher.subjects.read";
    }
    private sealed class Fixture : ITenantContext, ICurrentUserContext, IAsyncDisposable
    {
        public AuthenticationFactory Factory = new(); public IServiceScope Scope = null!;
        public SchoolPlatformDbContext Db = null!;
        public Guid TenantId { get; private set; } public string TenantSlug => "example-school";
        public Guid UserId { get; private set; } public bool IsAuthenticated => true; public bool IsPlatformSuperAdmin => false;
        public Guid MembershipId => Guid.Empty; public string Email => "admin@example.test";
        public IReadOnlyCollection<string> Roles => []; public IReadOnlyCollection<string> Permissions => [];
        public bool HasPermission(string permission) => true;
        public AcademicSession Session = null!; public AcademicTerm Term = null!; public ClassGroup Class = null!;
        public Subject A = null!, B = null!; public ParallelSubjectGroup Group = null!;
        public AcademicAssessment AssessmentA = null!, AssessmentB = null!; public Student[] Pupils = [];
        public AssessmentService Service => new(Db, this, new Context(TenantId, UserId, false));
        public async Task<AssessmentScoreSheetResult> Save(Guid assessmentId, params SaveAssessmentScoreItemRequest[] scores)
        {
            var service = Service;
            var sheet = await service.GetScoreSheetAsync(assessmentId);
            return await service.SaveScoresAsync(assessmentId, new(scores, sheet.Revision));
        }
        public AssessmentReadinessService Readiness => new(Db, this, this);
        public ApplyReviewedChoicesRequest Review(int pupil, Guid subject, bool conflict = false, bool confirmed = true) =>
            new([new(Group.Id, Class.Id, Session.Id, Term.Id, [new(Pupils[pupil].Id, subject, confirmed, conflict)])]);
        public static async Task<Fixture> Create()
        {
            var f = new Fixture(); await f.Factory.InitializeAsync(seed: false);
            f.Scope = f.Factory.Services.CreateScope();
            await f.Scope.ServiceProvider.GetRequiredService<ISchoolBootstrapService>().BootstrapAsync(new("Example School", "example-school", "Main", "admin@example.test", "Admin", "Example", "Local-admin-password-123"));
            f.Db = f.Scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
            f.TenantId = await f.Db.Tenants.Select(t => t.Id).SingleAsync(); f.UserId = await f.Db.Users.Select(u => u.Id).SingleAsync();
            f.Session = new(f.TenantId, "2026/2027", new(2026, 1, 1), new(2027, 12, 31), true);
            f.Term = new(f.TenantId, f.Session.Id, "First Term", new(2026, 1, 1), new(2026, 12, 31), 1);
            var level = new AcademicLevel(f.TenantId, "Senior", "Secondary", 1);
            f.Class = new(f.TenantId, await f.Db.Campuses.Select(c => c.Id).SingleAsync(), level.Id, "SS2");
            f.A = new(f.TenantId, "Physics", "PHY", "Core"); f.B = new(f.TenantId, "Commerce", "COM", "Core");
            var staff = new StaffMember(f.TenantId, "T001", "Teacher", null, "Example", "Female", null, "teacher@example.test", "08000000000", null, new(2025, 1, 1), "Teacher", null, "Full-Time", true);
            staff.LinkUser(f.UserId);
            f.Group = new(f.TenantId, f.Session.Id, f.Class.Id, "Options");
            var offerings = new[] { new ClassSubject(f.TenantId, f.Class.Id, f.A.Id), new ClassSubject(f.TenantId, f.Class.Id, f.B.Id) };
            f.Db.AddRange(f.Session, f.Term, level, f.Class, f.A, f.B, staff, f.Group); f.Db.AddRange(offerings);
            foreach (var offering in offerings) {
                f.Db.Add(new ParallelSubjectGroupMember(f.TenantId, f.Group.Id, offering.Id));
                f.Db.Add(new TeachingAssignment(f.TenantId, staff.Id, f.Session.Id, f.Class.Id, offering.SubjectId));
                f.Db.Add(new ClassSubjectRequirement(f.TenantId, f.Session.Id, f.Class.Id, offering.SubjectId, 3));
            }
            f.Pupils = Enumerable.Range(1, 2).Select(i => new Student(f.TenantId, $"E{i}", $"Pupil{i}", null, "Example", new(2010, 1, 1), "Female", new(2026, 1, 1), null, null)).ToArray();
            foreach (var pupil in f.Pupils) { f.Db.Add(pupil); f.Db.Add(new StudentEnrollment(f.TenantId, pupil.Id, f.Session.Id, level.Id, f.Class.Id, new(2026, 1, 1), true)); }
            f.AssessmentA = new(f.TenantId, f.Session.Id, f.Term.Id, f.Class.Id, f.A.Id, "Test", "Physics test", 20, 100, 1);
            f.AssessmentB = new(f.TenantId, f.Session.Id, f.Term.Id, f.Class.Id, f.B.Id, "Test", "Commerce test", 20, 100, 1);
            f.Db.AddRange(f.AssessmentA, f.AssessmentB); await f.Db.SaveChangesAsync(); return f;
        }
        public async ValueTask DisposeAsync() { Scope.Dispose(); await Factory.DisposeAsync(); }
    }
}
