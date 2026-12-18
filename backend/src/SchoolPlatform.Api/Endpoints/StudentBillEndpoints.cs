using SchoolPlatform.Infrastructure.Fees;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Application.Fees;
using SchoolPlatform.Domain.Audit;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Api.Endpoints;

public static class StudentBillEndpoints
{
    private const string Issued = "finance.bill.issued";
    public static void Map(WebApplication app)
    {
        var routes = app.MapGroup("/api/fees/students/{studentId:guid}/bills").RequireAuthorization();
        routes.MapGet("/preview", async (Guid studentId, Guid academicTermId, IFeesService fees, SchoolPlatformDbContext db, ITenantContext tenant,
            ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("finance.read")) return Results.Forbid();
            try { return Results.Ok(await Snapshot(db, tenant.TenantId, fees, studentId, academicTermId, ct)); }
            catch (InvalidOperationException) { return Results.NotFound(); }
        });
        routes.MapPost("/", async (Guid studentId, Confirm request, IFeesService fees, SchoolPlatformDbContext db,
            ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("finance.configure")) return Results.Forbid();
            var tid = tenant.TenantId;
            await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, ct);
            // Serialize confirmations for the same student before checking the issued snapshot.
            await StudentLedgerLock.AcquireAsync(db, tid, studentId, ct);
            BillPreview preview;
            try { preview = await Snapshot(db, tenant.TenantId, fees, studentId, request.AcademicTermId, ct); }
            catch (InvalidOperationException) { return Results.NotFound(); }
            if (preview.Revision != request.Revision) return Results.Conflict(new { error = "Balance changed. Preview the bill again." });
            var prior = await db.AuditLogs.AsNoTracking().Where(x => x.TenantId == tid && x.EntityId == studentId &&
                x.Action == Issued && x.OldValuesJson == JsonSerializer.Serialize(preview.Revision))
                .Select(x => (Guid?)x.Id).FirstOrDefaultAsync(ct);
            if (prior.HasValue) return Results.Ok(new { billId = prior.Value, reference = Reference(prior.Value) });
            var row = new AuditLog(tid, user.UserId, Issued, "StudentBill", studentId,
                JsonSerializer.Serialize(preview.Revision), JsonSerializer.Serialize(preview.Bill));
            db.AuditLogs.Add(row);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return Results.Ok(new { billId = row.Id, reference = Reference(row.Id) });
        });
        routes.MapGet("/history", async (Guid studentId, Guid academicTermId, SchoolPlatformDbContext db,
            ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("finance.read")) return Results.Forbid();
            var tid = tenant.TenantId;
            if (!await db.Students.AnyAsync(x => x.Id == studentId && x.TenantId == tid, ct) ||
                !await db.AcademicTerms.AnyAsync(x => x.Id == academicTermId && x.TenantId == tid, ct)) return Results.NotFound();
            var rows = await db.AuditLogs.AsNoTracking().Where(x => x.TenantId == tid && x.EntityId == studentId && x.Action == Issued)
                .OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id)
                .Select(x => new { x.Id, x.CreatedAtUtc, x.NewValuesJson }).ToListAsync(ct);
            return Results.Ok(rows.Select(x => new { x.Id, x.CreatedAtUtc, Bill = JsonSerializer.Deserialize<BillSnapshot>(x.NewValuesJson!)! })
                .Where(x => x.Bill.AcademicTermId == academicTermId)
                .Select(x => new { billId = x.Id, reference = Reference(x.Id), issuedAt = x.CreatedAtUtc, x.Bill.OutstandingBalance }));
        });
        routes.MapGet("/{billId:guid}", async (Guid studentId, Guid billId, SchoolPlatformDbContext db,
            ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("finance.read")) return Results.Forbid();
            var row = await db.AuditLogs.AsNoTracking().SingleOrDefaultAsync(x => x.TenantId == tenant.TenantId &&
                x.EntityId == studentId && x.Action == Issued && x.Id == billId, ct);
            return row is null ? Results.NotFound() : Results.Ok(new { reference = Reference(row.Id), issuedAt = row.CreatedAtUtc,
                bill = JsonSerializer.Deserialize<BillSnapshot>(row.NewValuesJson!) });
        });
    }

    private static string Reference(Guid id) => $"BILL-{id:N}".ToUpperInvariant();
    private static async Task<BillPreview> Snapshot(SchoolPlatformDbContext db, Guid tenantId, IFeesService fees, Guid studentId, Guid termId, CancellationToken ct)
    {
        var account = await fees.GetStudentAccountAsync(studentId, termId, ct);
        var termName = await db.AcademicTerms.Where(x => x.TenantId == tenantId && x.Id == termId)
            .Select(x => x.AcademicSession.Name + " / " + x.Name).SingleAsync(ct);
        var adjustments = (account.Adjustments ?? Array.Empty<StudentFeeAdjustmentResult>())
            .Where(x => !x.IsReversed).OrderBy(x => x.CreatedAtUtc).ToArray();
        var carryAdjustmentIds = adjustments.Where(x => x.Type.StartsWith("CarryForward", StringComparison.Ordinal))
            .Select(x => x.Id).ToArray();
        var carryPeriods = await (from adjustment in db.StudentFeeAdjustments.AsNoTracking()
            join entry in db.CarryForwardEntries.AsNoTracking()
                on adjustment.CarryForwardEntryId equals (Guid?)entry.Id
            where adjustment.TenantId == tenantId && adjustment.StudentId == studentId &&
                carryAdjustmentIds.Contains(adjustment.Id) && entry.TenantId == tenantId && entry.StudentId == studentId
            select new { adjustment.Id, entry.SourceSessionId, entry.SourceTermId, entry.TargetSessionId, entry.TargetTermId })
            .ToListAsync(ct);
        var sessionIds = carryPeriods.SelectMany(x => new[] { x.SourceSessionId, x.TargetSessionId }).Distinct().ToArray();
        var sessionNames = sessionIds.Length == 0 ? new Dictionary<Guid, string>() : await db.AcademicSessions.AsNoTracking()
            .Where(x => x.TenantId == tenantId && sessionIds.Contains(x.Id))
            .ToDictionaryAsync(x => x.Id, x => x.Name, ct);
        var termIds = carryPeriods.SelectMany(x => new[] { x.SourceTermId, x.TargetTermId })
            .Where(x => x.HasValue).Select(x => x!.Value).Distinct().ToArray();
        var carryTermNames = termIds.Length == 0 ? new Dictionary<Guid, string>() : await db.AcademicTerms.AsNoTracking()
            .Where(x => x.TenantId == tenantId && termIds.Contains(x.Id))
            .ToDictionaryAsync(x => x.Id, x => x.Name, ct);
        var carryPeriodByAdjustmentId = carryPeriods.ToDictionary(x => x.Id, x => x);
        string PeriodName(Guid sessionId, Guid? academicTermId)
        {
            var name = sessionNames.GetValueOrDefault(sessionId) ?? "Previous session";
            return academicTermId.HasValue && carryTermNames.TryGetValue(academicTermId.Value, out var term)
                ? $"{name} / {term}" : name;
        }
        var lines = account.Charges.OrderBy(x => x.Id)
            .Select(x => new BillLine(x.Description, x.Amount))
            .Concat(adjustments.Select(x =>
            {
                var isCarryForward = x.Type.StartsWith("CarryForward", StringComparison.Ordinal);
                var category = isCarryForward ? "Carry-forward"
                    : x.Type.StartsWith("Opening", StringComparison.Ordinal) ? "Opening balance"
                    : x.Type.StartsWith("Manual", StringComparison.Ordinal) ? "Manual adjustment"
                    : "Adjustment";
                var kind = x.Type.EndsWith("Credit", StringComparison.Ordinal) ? "credit" : "debit";
                var period = carryPeriodByAdjustmentId.TryGetValue(x.Id, out var carry)
                    ? x.Type.Contains("TransferOut", StringComparison.Ordinal)
                        ? $" - Transferred to {PeriodName(carry.TargetSessionId, carry.TargetTermId)}"
                        : $" - From {PeriodName(carry.SourceSessionId, carry.SourceTermId)}"
                    : string.Empty;
                return new BillLine($"{category} {kind}{period} — {x.Description}", x.Amount);
            }))
            .ToArray();
        var bill = new BillSnapshot(account.StudentName, account.AdmissionNumber, termId, termName, account.TotalCharges,
            account.AppliedPayments, account.Discounts, account.DebitAdjustments, account.CreditAdjustments,
            account.OutstandingBalance, account.CreditBalance, lines);
        return new BillPreview(Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(bill))), bill);
    }
    private sealed record Confirm(Guid AcademicTermId, string Revision);
    private sealed record BillPreview(string Revision, BillSnapshot Bill);
    private sealed record BillSnapshot(string StudentName, string AdmissionNumber, Guid AcademicTermId, string TermName, decimal TotalCharges,
        decimal AppliedPayments, decimal Discounts, decimal DebitAdjustments, decimal CreditAdjustments, decimal OutstandingBalance,
        decimal CreditBalance, BillLine[] Lines);
    private sealed record BillLine(string Description, decimal Amount);
}
