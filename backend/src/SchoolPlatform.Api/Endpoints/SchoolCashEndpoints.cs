using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Domain.Audit;
using SchoolPlatform.Domain.Fees;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Api.Endpoints;

public static class SchoolCashEndpoints
{
    public sealed record EntryRequest(Guid RequestId, DateOnly Date, string? Direction,
        string? Category, string? Description, decimal Amount, string? Reference);
    public sealed record VoidRequest(string? Reason);

    public static void MapSchoolCashEndpoints(WebApplication app)
    {
        var group = app.MapGroup("/api/finance/cash").RequireAuthorization();
        group.MapGet("", async (DateOnly from, DateOnly to, SchoolPlatformDbContext db,
            ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("finance.read")) return Results.Forbid();
            if (from == default || to < from || to == DateOnly.MaxValue || to.DayNumber - from.DayNumber > 366)
                return Results.BadRequest(new { error = "Select an inclusive date range of at most 367 days." });
            var entriesQuery = db.Set<SchoolCashEntry>().AsNoTracking().Where(x =>
                x.TenantId == tenant.TenantId && x.Date >= from && x.Date <= to);
            var totals = await entriesQuery.Where(x => x.VoidedAtUtc == null).GroupBy(x => x.Direction)
                .Select(x => new { Direction = x.Key, Amount = x.Sum(y => y.Amount) }).ToDictionaryAsync(x => x.Direction, x => x.Amount, ct);
            var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            var end = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            var feeIncome = await db.FeePayments.AsNoTracking().Where(x => x.TenantId == tenant.TenantId &&
                !x.IsReversed && x.CreatedAtUtc >= start && x.CreatedAtUtc < end).SumAsync(x => x.Amount, ct);
            var otherIncome = totals.GetValueOrDefault("Income");
            var expenditure = totals.GetValueOrDefault("Expense");
            var entries = await entriesQuery.OrderByDescending(x => x.Date).ThenByDescending(x => x.CreatedAtUtc)
                .ThenBy(x => x.Id).Take(200).ToListAsync(ct);
            return Results.Ok(new { feeIncome, otherIncome, expenditure, totalIncome = feeIncome + otherIncome,
                netCash = feeIncome + otherIncome - expenditure, entries, entryCount = await entriesQuery.CountAsync(ct) });
        });

        group.MapPost("", async (EntryRequest request, SchoolPlatformDbContext db, ITenantContext tenant,
            ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("finance.configure")) return Results.Forbid();
            var category = request.Category?.Trim();
            var description = request.Description?.Trim();
            var reference = string.IsNullOrWhiteSpace(request.Reference) ? null : request.Reference.Trim();
            if (request.RequestId == Guid.Empty || request.Date == default || request.Date > DateOnly.FromDateTime(DateTime.UtcNow) ||
                request.Direction is not ("Income" or "Expense") || category is null or "" || category.Length > 80 ||
                description is null or "" || description.Length > 250 || reference?.Length > 150 ||
                request.Amount <= 0 || request.Amount >= 10_000_000_000_000_000m || decimal.Round(request.Amount, 2) != request.Amount)
                return Results.BadRequest(new { error = "Enter a valid category, description, amount and transaction date. Future transactions are not cash movements." });

            var entries = db.Set<SchoolCashEntry>();
            async Task<SchoolCashEntry?> FindRequest() => await entries.AsNoTracking()
                .SingleOrDefaultAsync(x => x.TenantId == tenant.TenantId && x.RequestId == request.RequestId, ct);
            IResult Replay(SchoolCashEntry row) => row.Date == request.Date && row.Direction == request.Direction &&
                row.Category == category && row.Description == description && row.Amount == request.Amount && row.Reference == reference
                    ? Results.Ok(row) : Results.Conflict(new { error = "This request key belongs to a different transaction." });
            if (await FindRequest() is { } existing) return Replay(existing);
            var entry = new SchoolCashEntry(tenant.TenantId, request.RequestId, request.Date, request.Direction!, category, description, request.Amount, reference);
            entries.Add(entry);
            db.AuditLogs.Add(new AuditLog(tenant.TenantId, user.UserId, "finance.cash.recorded", nameof(SchoolCashEntry), entry.Id,
                newValuesJson: JsonSerializer.Serialize(entry)));
            try { await db.SaveChangesAsync(ct); }
            catch (DbUpdateException)
            {
                db.ChangeTracker.Clear();
                if (await FindRequest() is { } concurrent) return Replay(concurrent);
                throw;
            }
            return Results.Ok(entry);
        });

        group.MapPost("/{id:guid}/void", async (Guid id, VoidRequest request, SchoolPlatformDbContext db,
            ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("finance.configure")) return Results.Forbid();
            var reason = request.Reason?.Trim();
            if (reason is null or "" || reason.Length > 500) return Results.BadRequest(new { error = "A reason of at most 500 characters is required." });
            var entry = await db.Set<SchoolCashEntry>().SingleOrDefaultAsync(x => x.TenantId == tenant.TenantId && x.Id == id, ct);
            if (entry is null) return Results.NotFound();
            if (entry.VoidedAtUtc.HasValue) return Results.Conflict(new { error = "This transaction is already void." });
            entry.Void();
            db.AuditLogs.Add(new AuditLog(tenant.TenantId, user.UserId, "finance.cash.voided", nameof(SchoolCashEntry), entry.Id,
                JsonSerializer.Serialize(new { entry.Amount, VoidedAtUtc = (DateTime?)null }),
                JsonSerializer.Serialize(new { entry.Amount, entry.VoidedAtUtc, Reason = reason })));
            try { await db.SaveChangesAsync(ct); }
            catch (DbUpdateConcurrencyException) { return Results.Conflict(new { error = "This transaction has already changed. Reload the ledger." }); }
            return Results.Ok(entry);
        });
    }
}
