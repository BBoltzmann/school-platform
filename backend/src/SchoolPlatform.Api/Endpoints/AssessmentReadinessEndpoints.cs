using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Assessments;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Infrastructure.Assessments;

namespace SchoolPlatform.Api.Endpoints;
public static class AssessmentReadinessEndpoints
{
    public static void MapAssessmentReadinessEndpoints(this WebApplication app)
    {
        app.MapGet("/api/assessments/readiness", async (Guid academicTermId, Guid classGroupId, Guid subjectId,
            IAssessmentService service, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("students.read") && !user.HasPermission("teacher.subjects.read")) return Results.Forbid();
            try { return Results.Ok(await service.GetReadinessAsync(academicTermId, classGroupId, subjectId, ct)); }
            catch (UnauthorizedAccessException) { return Results.Forbid(); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();
        app.MapGet("/api/assessments/readiness/report", async (Guid academicTermId, AssessmentReadinessService service, CancellationToken ct) =>
        {
            try { return Results.Ok(await service.ReportAsync(academicTermId, ct)); }
            catch (UnauthorizedAccessException) { return Results.Forbid(); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
        }).RequireAuthorization();
        app.MapPut("/api/assessments/readiness/choices", async (ApplyReviewedChoicesRequest request, AssessmentReadinessService service, CancellationToken ct) =>
        {
            try { await service.ApplyAsync(request, ct); return Results.Ok(new { saved = true }); }
            catch (UnauthorizedAccessException) { return Results.Forbid(); }
            catch (InvalidOperationException ex) { return Results.BadRequest(new { error = ex.Message }); }
            catch (DbUpdateException) { return Results.Conflict(new { error = "Choices changed concurrently. Reload the review and try again." }); }
            catch (System.Data.Common.DbException) { return Results.Conflict(new { error = "Choices changed concurrently. Reload the review and try again." }); }
        }).RequireAuthorization();
    }
}
