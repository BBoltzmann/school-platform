using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Infrastructure.Fees;

public static class StudentBillingLifecycle
{
    public const string Action = "student.billing.lifecycle";
    public sealed record Change(DateOnly EffectiveDate, bool Withdrawn, string Reason);
    public sealed record Entry(Guid StudentId, Change Change, DateTime RecordedAt, Guid? ActorId);
    public static DateOnly BillingDate(DateOnly termStart)
    {
        var schoolToday = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(1));
        return termStart > schoolToday ? termStart : schoolToday;
    }

    public static async Task<Entry[]> HistoryAsync(SchoolPlatformDbContext db, Guid tenantId, Guid[] ids, CancellationToken ct)
    {
        var rows = await db.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenantId && x.Action == Action &&
            x.EntityId.HasValue && ids.Contains(x.EntityId.Value)).OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id)
            .Select(x => new { x.EntityId, x.NewValuesJson, x.CreatedAtUtc, x.UserId }).ToListAsync(ct);
        return rows.Select(x => new Entry(x.EntityId!.Value, JsonSerializer.Deserialize<Change>(x.NewValuesJson!)!, x.CreatedAtUtc, x.UserId)).ToArray();
    }

    public static async Task<HashSet<Guid>> WithdrawnAsync(SchoolPlatformDbContext db, Guid tenantId, Guid[] ids, DateOnly date, CancellationToken ct) =>
        (await HistoryAsync(db, tenantId, ids, ct)).Where(x => x.Change.EffectiveDate <= date).GroupBy(x => x.StudentId)
            .Where(g => g.OrderByDescending(x => x.Change.EffectiveDate).First().Change.Withdrawn).Select(g => g.Key).ToHashSet();
}
