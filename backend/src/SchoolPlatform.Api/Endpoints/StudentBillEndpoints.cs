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
            if (db.Database.IsNpgsql())
                await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM students WHERE \"Id\" = {studentId} AND \"TenantId\" = {tid} FOR UPDATE", ct);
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
        var bill = new BillSnapshot(account.StudentName, account.AdmissionNumber, termId, termName, account.TotalCharges,
            account.AppliedPayments, account.Discounts, account.DebitAdjustments, account.CreditAdjustments,
            account.OutstandingBalance, account.CreditBalance,
            account.Charges.OrderBy(x => x.Id).Select(x => new BillLine(x.Description, x.Amount)).ToArray());
        return new BillPreview(Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(bill))), bill);
    }
    private sealed record Confirm(Guid AcademicTermId, string Revision);
    private sealed record BillPreview(string Revision, BillSnapshot Bill);
    private sealed record BillSnapshot(string StudentName, string AdmissionNumber, Guid AcademicTermId, string TermName, decimal TotalCharges,
        decimal AppliedPayments, decimal Discounts, decimal DebitAdjustments, decimal CreditAdjustments, decimal OutstandingBalance,
        decimal CreditBalance, BillLine[] Lines);
    private sealed record BillLine(string Description, decimal Amount);
}
