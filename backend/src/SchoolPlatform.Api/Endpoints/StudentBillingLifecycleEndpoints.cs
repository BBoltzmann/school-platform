using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Domain.Audit;
using SchoolPlatform.Infrastructure.Fees;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Api.Endpoints;

public static class StudentBillingLifecycleEndpoints
{
    public static void Map(WebApplication app)
    {
        var route = app.MapGroup("/api/students/{studentId:guid}/billing-lifecycle").RequireAuthorization();
        route.MapGet("/", async (Guid studentId, SchoolPlatformDbContext db, ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("students.read") || !user.HasPermission("finance.read")) return Results.Forbid();
            if (!await db.Students.AnyAsync(x=>x.Id == studentId && x.TenantId == tenant.TenantId, ct)) return Results.NotFound();
            return Results.Ok(await StudentBillingLifecycle.HistoryAsync(db, tenant.TenantId, [studentId], ct));
        });
        route.MapPost("/", async (Guid studentId, StudentBillingLifecycle.Change request, SchoolPlatformDbContext db,
            ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("students.update") || !user.HasPermission("finance.configure")) return Results.Forbid();
            var tid = tenant.TenantId;
            var reason = request.Reason?.Trim();
            if (reason is null || reason.Length is < 5 or > 500) return Results.BadRequest(new { error = "Enter an audit reason of 5–500 characters." });
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await StudentLedgerLock.AcquireAsync(db, tid, studentId, ct);
            var student = await db.Students.AsNoTracking().SingleOrDefaultAsync(x=>x.Id == studentId && x.TenantId == tid, ct);
            if (student is null) return Results.NotFound();
            if (request.EffectiveDate < student.AdmissionDate) return Results.BadRequest(new { error = "Effective date cannot precede admission." });
            var history = await StudentBillingLifecycle.HistoryAsync(db,tid,[studentId],ct);
            var last = history.OrderByDescending(x=>x.Change.EffectiveDate).FirstOrDefault();
            if ((last is not null && request.EffectiveDate <= last.Change.EffectiveDate) || request.Withdrawn == (last?.Change.Withdrawn ?? false))
                return Results.Conflict(new { error = "Dates must advance and withdrawal and reinstatement must alternate." });
            db.AuditLogs.Add(new AuditLog(tid, user.UserId, StudentBillingLifecycle.Action, "StudentBillingLifecycle", studentId,
                last is null ? null : JsonSerializer.Serialize(last.Change), JsonSerializer.Serialize(request with { Reason = reason })));
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return Results.NoContent();
        });
    }
}
