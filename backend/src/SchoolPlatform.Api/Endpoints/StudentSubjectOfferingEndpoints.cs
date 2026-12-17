using System.Data;
using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Infrastructure.Persistence;
using SchoolPlatform.Infrastructure.Academics;

namespace SchoolPlatform.Api.Endpoints;

public static class StudentSubjectOfferingEndpoints
{
    public sealed record ChangeRequest(Guid EnrollmentId, Guid AcademicTermId, Guid SubjectId,
        string? Selection, string? Reason, Guid? ExpectedRevision, bool AcknowledgeMarks = false);

    public static void MapStudentSubjectOfferingEndpoints(WebApplication app)
    {
        var route = app.MapGroup("/api/students/{studentId:guid}/subject-offerings").RequireAuthorization();
        route.MapGet("", async (Guid studentId, Guid? enrollmentId, Guid? termId, SchoolPlatformDbContext db,
            ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("academics.configure")) return Results.Forbid();
            var tid = tenant.TenantId;
            var enrollments = await db.StudentEnrollments.AsNoTracking().Where(x => x.TenantId == tid && x.StudentId == studentId && x.Student.TenantId == tid)
                .OrderByDescending(x => x.IsCurrent).ThenByDescending(x => x.EnrollmentDate).Select(x => new
                { x.Id, x.AcademicSessionId, sessionName = x.AcademicSession.Name, className = x.ClassGroup.Name, x.ClassGroupId,
                    x.IsCurrent, x.IsActive, studentActive = x.Student.IsActive, x.ClassGroup.UsesCustomSubjectOffering }).ToListAsync(ct);
            var enrollment = enrollmentId.HasValue ? enrollments.FirstOrDefault(x => x.Id == enrollmentId.Value) : enrollments.FirstOrDefault();
            if (enrollment is null) return Results.NotFound(new { error = "No matching student enrollment was found." });
            var terms = await db.AcademicTerms.AsNoTracking().Where(x => x.TenantId == tid && x.AcademicSessionId == enrollment.AcademicSessionId)
                .OrderBy(x => x.SortOrder).Select(x => new { x.Id, x.Name, x.IsActive, x.StartDate, x.EndDate }).ToListAsync(ct);
            var today = DateOnly.FromDateTime(DateTime.UtcNow);
            var term = termId.HasValue ? terms.FirstOrDefault(x => x.Id == termId.Value)
                : terms.FirstOrDefault(x => x.StartDate <= today && x.EndDate >= today) ?? terms.FirstOrDefault(x => x.EndDate >= today) ?? terms.LastOrDefault();
            if (term is null) return Results.NotFound(new { error = "No matching academic term was found." });
            var changes = await db.Set<StudentSubjectOfferingChange>().AsNoTracking().Where(x => x.TenantId == tid && x.EnrollmentId == enrollment.Id && x.AcademicTermId == term.Id)
                .OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id).ToListAsync(ct);
            var archived = await SubjectOfferingHistory.ResolvePlacementAsync(db, tid, studentId, enrollment.AcademicSessionId, term.EndDate, ct);
            var reportingClass = archived?.ClassId ?? enrollment.ClassGroupId;
            var latest = changes.Where(x => x.ClassGroupId == reportingClass).GroupBy(x => x.SubjectId).ToDictionary(x => x.Key, x => x.First());
            var defaults = await SubjectOfferingHistory.ResolveDefaultsAsync(db, tid, reportingClass, enrollment.AcademicSessionId, term.Id, enrollment.UsesCustomSubjectOffering, ct);
            var memberships = await db.ParallelSubjectGroupMembers.AsNoTracking().Where(x => x.TenantId == tid &&
                x.ClassSubject.TenantId == tid && x.ParallelSubjectGroup.TenantId == tid &&
                (x.ParallelSubjectGroup.IsActive || x.ParallelSubjectGroup.IsDraft) &&
                x.ParallelSubjectGroup.AcademicSessionId == enrollment.AcademicSessionId &&
                x.ParallelSubjectGroup.ClassGroupId == reportingClass)
                .Select(x => new { x.ParallelSubjectGroupId, x.ClassSubject.SubjectId }).ToArrayAsync(ct);
            var choices = await db.StudentParallelSubjectChoices.AsNoTracking().Where(x => x.TenantId == tid &&
                x.StudentId == studentId && x.AcademicSessionId == enrollment.AcademicSessionId && x.ClassGroupId == reportingClass)
                .Select(x => new { x.ParallelSubjectGroupId, x.SubjectId }).ToArrayAsync(ct);
            var marked = await db.AcademicAssessmentScores.Where(x => x.TenantId == tid && x.StudentId == studentId && !x.IsVoided &&
                x.AcademicAssessment.TenantId == tid && x.AcademicAssessment.AcademicTermId == term.Id && x.AcademicAssessment.ClassGroupId == reportingClass)
                .Select(x => x.AcademicAssessment.SubjectId).Distinct().ToArrayAsync(ct);
            var catalog = await db.Subjects.AsNoTracking().Where(x => x.TenantId == tid).OrderBy(x => x.Name).Select(x => new { x.Id, x.Name, x.IsActive }).ToListAsync(ct);
            return Results.Ok(new { enrollments, enrollmentId = enrollment.Id, terms, termId = term.Id,
                editable = archived is null && enrollment.IsCurrent && enrollment.IsActive && enrollment.studentActive && term.IsActive && term.EndDate >= today,
                history = changes,
                subjects = catalog.Select(x =>
                {
                    var change = latest.GetValueOrDefault(x.Id);
                    var inherited = defaults.Contains(x.Id);
                    var studentOffered = change?.Selection == "Include" || (change?.Selection != "Exclude" && inherited);
                    var groups = memberships.Where(m => m.SubjectId == x.Id).Select(m => m.ParallelSubjectGroupId).Distinct().ToArray();
                    // An existing group choice is evidence; marks alone are not an assignment.
                    // A missing or conflicting choice stays unknown for authorized review.
                    bool? takes = groups.Length == 0 ? studentOffered :
                        (term.EndDate < today || archived is not null || groups.Any(g =>
                            choices.Count(c => c.ParallelSubjectGroupId == g && memberships.Any(m =>
                                m.ParallelSubjectGroupId == g && m.SubjectId == c.SubjectId)) != 1)) ? null :
                        studentOffered && groups.All(g => choices.Any(c => c.ParallelSubjectGroupId == g && c.SubjectId == x.Id));
                    return new { x.Id, x.Name, x.IsActive, inherited, selection = change?.Selection ?? "Inherit", revision = change?.Id,
                        offered = studentOffered, takes, isParallel = groups.Length > 0, hasMarks = marked.Contains(x.Id) };
                }) });
        });

        route.MapPost("", async (Guid studentId, ChangeRequest request, SchoolPlatformDbContext db,
            ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("academics.configure")) return Results.Forbid();
            var reason = request.Reason?.Trim();
            if (request.Selection is not ("Include" or "Exclude" or "Inherit") || reason is null or "" || reason.Length > 500)
                return Results.BadRequest(new { error = "Choose an offering change and enter a reason of at most 500 characters." });
            var tid = tenant.TenantId;
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
            // A stable enrollment row serializes offering edits, including the first revision.
            if (db.Database.IsNpgsql())
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    SELECT "Id" FROM student_enrollments
                    WHERE "TenantId" = {tid} AND "Id" = {request.EnrollmentId} AND "StudentId" = {studentId}
                    FOR UPDATE
                    """, ct);
            var enrollment = await db.StudentEnrollments.AsNoTracking().SingleOrDefaultAsync(x => x.TenantId == tid && x.Id == request.EnrollmentId &&
                x.StudentId == studentId && x.Student.TenantId == tid && x.Student.IsActive && x.IsActive && x.IsCurrent, ct);
            if (enrollment is null) return Results.NotFound(new { error = "The active student enrollment was not found." });
            var today = DateOnly.FromDateTime(DateTime.UtcNow);
            if (!await db.AcademicTerms.AnyAsync(x => x.TenantId == tid && x.Id == request.AcademicTermId && x.AcademicSessionId == enrollment.AcademicSessionId && x.IsActive && x.EndDate >= today, ct) ||
                !await db.Subjects.AnyAsync(x => x.TenantId == tid && x.Id == request.SubjectId && (x.IsActive || request.Selection != "Include"), ct))
                return Results.BadRequest(new { error = "Select a valid subject and an open term in the student's session." });
            if (await ParallelSubjects(db, tid, enrollment.AcademicSessionId, enrollment.ClassGroupId).ContainsAsync(request.SubjectId, ct))
                return Results.Conflict(new { error = "Use the parallel subject choice workflow for this subject." });
            var previous = await db.Set<StudentSubjectOfferingChange>().AsNoTracking().Where(x => x.TenantId == tid && x.EnrollmentId == request.EnrollmentId &&
                x.ClassGroupId == enrollment.ClassGroupId && x.AcademicTermId == request.AcademicTermId && x.SubjectId == request.SubjectId)
                .OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id).FirstOrDefaultAsync(ct);
            if (previous?.Id != request.ExpectedRevision) return Results.Conflict(new { error = "This offering changed. Reload it and review the current selection." });
            if ((previous?.Selection ?? "Inherit") == request.Selection) return Results.Ok(new { revision = previous?.Id });
            if (request.Selection != "Include" && !request.AcknowledgeMarks && await db.AcademicAssessmentScores.AnyAsync(x =>
                x.TenantId == tid && x.StudentId == studentId && !x.IsVoided && x.AcademicAssessment.TenantId == tid &&
                x.AcademicAssessment.AcademicTermId == request.AcademicTermId && x.AcademicAssessment.ClassGroupId == enrollment.ClassGroupId && x.AcademicAssessment.SubjectId == request.SubjectId, ct))
                return Results.Conflict(new { error = "This subject has historical marks. Confirm that those marks will be preserved before changing the offering." });
            var change = new StudentSubjectOfferingChange(tid, enrollment.Id, enrollment.ClassGroupId, request.AcademicTermId, request.SubjectId, request.Selection!, user.UserId, reason);
            change.EnsureCreatedAfter(previous?.CreatedAtUtc);
            db.Add(change);
            try { await db.SaveChangesAsync(ct); await tx.CommitAsync(ct); }
            catch (Exception ex) when (ex is Npgsql.PostgresException { SqlState: "40001" } || ex.InnerException is Npgsql.PostgresException { SqlState: "40001" })
            { return Results.Conflict(new { error = "This offering changed concurrently. Reload before saving again." }); }
            return Results.Ok(new { revision = change.Id });
        });
    }

    private static IQueryable<Guid> ParallelSubjects(SchoolPlatformDbContext db, Guid tid, Guid session, Guid group) =>
        db.ParallelSubjectGroupMembers.Where(x => x.TenantId == tid && x.ClassSubject.TenantId == tid && x.ParallelSubjectGroup.TenantId == tid &&
            (x.ParallelSubjectGroup.IsActive || x.ParallelSubjectGroup.IsDraft) && x.ParallelSubjectGroup.AcademicSessionId == session && x.ParallelSubjectGroup.ClassGroupId == group)
            .Select(x => x.ClassSubject.SubjectId).Distinct();
}
