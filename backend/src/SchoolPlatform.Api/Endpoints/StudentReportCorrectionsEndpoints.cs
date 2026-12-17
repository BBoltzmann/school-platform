using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Domain.Audit;
using SchoolPlatform.Infrastructure.Persistence;
using System.Text.Json;

namespace SchoolPlatform.Api.Endpoints;

public static class StudentReportCorrectionsEndpoints
{
    public sealed record ChooseParallelSubjectRequest(Guid AcademicSessionId, Guid ClassGroupId,
        Guid ParallelSubjectGroupId, Guid SubjectId, Guid? AcademicTermId = null, bool Confirmed = false,
        bool ConfirmConflictingScores = false, Guid? ExpectedSubjectId = null);
    public sealed record CorrectScoreRequest(string Reason);

    public static void MapStudentReportCorrectionsEndpoints(WebApplication app)
    {
        app.MapPut("/api/students/{studentId:guid}/parallel-subject-choice", async (
            Guid studentId, ChooseParallelSubjectRequest request,
            SchoolPlatformDbContext db, ITenantContext tenant, ICurrentUserContext user,
            CancellationToken ct) =>
        {
            if (!user.HasPermission("students.update") && !user.HasPermission("academics.configure"))
                return Results.Forbid();
            // Route all choice changes through the reviewed, transactional administrator workflow.
            if (!request.AcademicTermId.HasValue) return Results.BadRequest(new { error = "Review this student's choices on Assessment readiness before saving." });
            try
            {
                await new SchoolPlatform.Infrastructure.Assessments.AssessmentReadinessService(db, tenant, user)
                    .ApplyAsync(new([new(request.ParallelSubjectGroupId, request.ClassGroupId, request.AcademicSessionId,
                        request.AcademicTermId.Value, [new(studentId, request.SubjectId, request.Confirmed,
                            request.ConfirmConflictingScores, request.ExpectedSubjectId)])]), ct);
                return Results.NoContent();
            }
            catch (UnauthorizedAccessException) { return Results.Forbid(); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
            catch (DbUpdateException) { return Results.Conflict(new { error = "Choices changed. Reload before saving." }); }
        }).RequireAuthorization();

        app.MapPost("/api/students/{studentId:guid}/report-scores/{assessmentId:guid}/{action}", async (
            Guid studentId, Guid assessmentId, string action, CorrectScoreRequest request,
            SchoolPlatformDbContext db, ITenantContext tenant, ICurrentUserContext user,
            CancellationToken ct) =>
        {
            if (action != "void" && action != "restore") return Results.NotFound();
            if (!user.HasPermission("students.update") && !user.HasPermission("teacher.subjects.read"))
                return Results.Forbid();
            var tid = tenant.TenantId;
            var assessment = await db.AcademicAssessments.AsNoTracking().Where(x =>
                x.Id == assessmentId && x.TenantId == tid && x.IsActive)
                .Select(x => new { x.AcademicSessionId, x.ClassGroupId, x.SubjectId }).SingleOrDefaultAsync(ct);
            if (assessment is null) return Results.NotFound();
            var enrolled = await db.StudentEnrollments.AsNoTracking().AnyAsync(x =>
                x.TenantId == tid && x.StudentId == studentId && x.AcademicSessionId == assessment.AcademicSessionId &&
                x.ClassGroupId == assessment.ClassGroupId, ct);
            if (!enrolled) return Results.NotFound();
            if (!user.HasPermission("students.update"))
            {
                var currentEnrollment = await db.StudentEnrollments.AsNoTracking().AnyAsync(x =>
                    x.TenantId == tid && x.StudentId == studentId && x.IsCurrent && x.IsActive &&
                    x.Student.IsActive && x.AcademicSessionId == assessment.AcademicSessionId &&
                    x.ClassGroupId == assessment.ClassGroupId, ct);
                if (!currentEnrollment) return Results.Forbid();
                var assigned = await db.StaffMembers.AsNoTracking().AnyAsync(s =>
                    s.TenantId == tid && s.UserId == user.UserId && s.IsActive && s.IsTeachingStaff &&
                    db.TeachingAssignments.Any(a => a.TenantId == tid && a.StaffMemberId == s.Id &&
                        a.AcademicSessionId == assessment.AcademicSessionId &&
                        a.ClassGroupId == assessment.ClassGroupId && a.SubjectId == assessment.SubjectId && a.IsActive), ct);
                if (!assigned) return Results.Forbid();
            }
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            if (db.Database.IsNpgsql())
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    SELECT "Id" FROM academic_assessments WHERE "TenantId" = {tid} AND "Id" = {assessmentId} FOR UPDATE
                    """, ct);
            var score = await db.AcademicAssessmentScores.SingleOrDefaultAsync(x =>
                x.TenantId == tid && x.AcademicAssessmentId == assessmentId && x.StudentId == studentId, ct);
            if (score is null) return Results.NotFound();
            if (action == "void")
            {
                if (score.IsVoided) return Results.BadRequest(new { error = "Mark is already voided." });
                try { score.Void(user.UserId, request.Reason); }
                catch (ArgumentException ex) { return Results.BadRequest(new { error = ex.Message }); }
            }
            else
            {
                if (!score.IsVoided) return Results.BadRequest(new { error = "Mark is not voided." });
                if (string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length < 5)
                    return Results.BadRequest(new { error = "A restoration reason is required." });
                score.Restore();
            }
            db.AuditLogs.Add(new AuditLog(tid, user.UserId,
                action == "void" ? "AssessmentScoreVoided" : "AssessmentScoreRestored",
                "AcademicAssessmentScore", score.Id,
                JsonSerializer.Serialize(new { score.RawScore, score.StudentId, assessmentId }),
                JsonSerializer.Serialize(new { action, request.Reason })));
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
            return Results.NoContent();
        }).RequireAuthorization();
    }
}
