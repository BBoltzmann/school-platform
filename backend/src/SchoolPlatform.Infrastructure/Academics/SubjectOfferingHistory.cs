using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Domain.Audit;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Infrastructure.Academics;

/// <summary>Append-only, tenant-scoped snapshots persisted in the same save as a configuration change.</summary>
public static class SubjectOfferingHistory
{
    private const string DefaultsAction = "academics.class_subject_defaults.frozen";
    private const string PlacementAction = "academics.student_placement.archived";
    public sealed record ArchivedPlacement(Guid EnrollmentId, Guid SessionId, Guid ClassId, DateOnly From, DateOnly Until);
    public sealed record ParallelMember(Guid GroupId, string? GroupName, Guid SubjectId, string SubjectName);
    public sealed record ParallelChoice(Guid StudentId, Guid GroupId, Guid SubjectId);
    public sealed record DefaultsRecord(Guid[] SubjectIds, bool Custom, ParallelMember[]? Members = null, ParallelChoice[]? Choices = null);

    private static Guid Key(Guid classId, Guid termId) => new(SHA256.HashData(
        Encoding.UTF8.GetBytes($"class-subject-defaults:{classId:N}:{termId:N}")).AsSpan(0, 16));

    public static async Task CaptureClosedTermsAsync(SchoolPlatformDbContext db, Guid tenantId,
        Guid classId, Guid? sessionId, DateOnly cutoff, CancellationToken ct)
    {
        var custom = await db.ClassGroups.AsNoTracking().Where(x => x.TenantId == tenantId && x.Id == classId)
            .Select(x => x.UsesCustomSubjectOffering).SingleAsync(ct);
        var terms = await db.AcademicTerms.AsNoTracking().Where(x => x.TenantId == tenantId && x.EndDate < cutoff &&
            (!sessionId.HasValue || x.AcademicSessionId == sessionId)).Select(x => new { x.Id, x.AcademicSessionId }).ToListAsync(ct);
        if (terms.Count == 0) return;
        var ids = terms.Select(x => Key(classId, x.Id)).ToArray();
        var captured = (await db.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenantId && x.Action == DefaultsAction &&
            x.EntityId.HasValue && ids.Contains(x.EntityId.Value)).Select(x => x.EntityId!.Value).ToListAsync(ct)).ToHashSet();
        foreach (var term in terms)
        {
            var key = Key(classId, term.Id);
            if (!captured.Add(key)) continue;
            var defaults = await CurrentDefaultsAsync(db, tenantId, classId, term.AcademicSessionId, custom, ct);
            var members = await db.ParallelSubjectGroupMembers.AsNoTracking().Where(m => m.TenantId == tenantId &&
                m.ParallelSubjectGroup.TenantId == tenantId && m.ParallelSubjectGroup.IsActive &&
                m.ParallelSubjectGroup.AcademicSessionId == term.AcademicSessionId && m.ParallelSubjectGroup.ClassGroupId == classId &&
                m.ClassSubject.TenantId == tenantId && m.ClassSubject.ClassGroupId == classId && m.ClassSubject.IsActive)
                .Select(m => new ParallelMember(m.ParallelSubjectGroupId, m.ParallelSubjectGroup.DisplayName,
                    m.ClassSubject.SubjectId, m.ClassSubject.Subject.Name)).ToArrayAsync(ct);
            var groups = members.Select(m => m.GroupId).Distinct().ToArray();
            var choices = await db.StudentParallelSubjectChoices.AsNoTracking().Where(c => c.TenantId == tenantId &&
                c.AcademicSessionId == term.AcademicSessionId && c.ClassGroupId == classId && groups.Contains(c.ParallelSubjectGroupId))
                .Select(c => new ParallelChoice(c.StudentId, c.ParallelSubjectGroupId, c.SubjectId)).ToArrayAsync(ct);
            db.AuditLogs.Add(new AuditLog(tenantId, null, DefaultsAction, "ClassSubjectDefaults", key,
                newValuesJson: JsonSerializer.Serialize(new DefaultsRecord(defaults, custom, members, choices))));
        }
    }

    public static Task<bool> HasSnapshotAsync(SchoolPlatformDbContext db, Guid tenantId, Guid classId, Guid termId, CancellationToken ct)
    {
        var key = Key(classId, termId);
        return db.AuditLogs.AnyAsync(x => x.TenantId == tenantId && x.Action == DefaultsAction && x.EntityId == key, ct);
    }

    public static async Task<DefaultsRecord?> GetSnapshotAsync(SchoolPlatformDbContext db, Guid tenantId,
        Guid classId, Guid termId, CancellationToken ct)
    {
        var key = Key(classId, termId);
        var json = await db.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenantId && x.Action == DefaultsAction && x.EntityId == key)
            .OrderBy(x => x.CreatedAtUtc).ThenBy(x => x.Id).Select(x => x.NewValuesJson).FirstOrDefaultAsync(ct);
        return json is null ? null : JsonSerializer.Deserialize<DefaultsRecord>(json);
    }

    public static async Task<Guid[]> ResolveDefaultsAsync(SchoolPlatformDbContext db, Guid tenantId,
        Guid classId, Guid sessionId, Guid termId, bool custom, CancellationToken ct) =>
        (await GetSnapshotAsync(db, tenantId, classId, termId, ct))?.SubjectIds ??
        await CurrentDefaultsAsync(db, tenantId, classId, sessionId, custom, ct);

    private static async Task<Guid[]> CurrentDefaultsAsync(SchoolPlatformDbContext db, Guid tenantId, Guid classId, Guid sessionId, bool custom, CancellationToken ct)
    {
        var ids = custom ? await db.ClassSubjects.AsNoTracking().Where(x => x.TenantId == tenantId && x.ClassGroupId == classId &&
            x.IsActive && x.Subject.TenantId == tenantId && x.Subject.IsActive).Select(x => x.SubjectId).ToArrayAsync(ct) : [];
        if (custom) return ids;
        return await db.TeachingAssignments.AsNoTracking().Where(x => x.TenantId == tenantId && x.AcademicSessionId == sessionId && x.ClassGroupId == classId &&
            x.IsActive && x.Subject.TenantId == tenantId && x.Subject.IsActive).Select(x => x.SubjectId).Distinct().ToArrayAsync(ct);
    }

    public static void ArchivePlacement(SchoolPlatformDbContext db, Guid tenantId, Guid studentId, ArchivedPlacement placement) =>
        db.AuditLogs.Add(new AuditLog(tenantId, null, PlacementAction, "StudentPlacement", studentId,
            newValuesJson: JsonSerializer.Serialize(placement)));

    public static async Task<IReadOnlyDictionary<Guid, ArchivedPlacement>> ResolvePlacementsAsync(SchoolPlatformDbContext db,
        Guid tenantId, Guid[] studentIds, Guid sessionId, DateOnly asOf, CancellationToken ct)
    {
        var rows = await db.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenantId && x.Action == PlacementAction &&
            x.EntityId.HasValue && studentIds.Contains(x.EntityId.Value))
            .OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id)
            .Select(x => new { StudentId = x.EntityId!.Value, x.NewValuesJson }).ToListAsync(ct);
        var placements = new Dictionary<Guid, ArchivedPlacement>();
        foreach (var row in rows)
        {
            if (placements.ContainsKey(row.StudentId)) continue;
            var placement = JsonSerializer.Deserialize<ArchivedPlacement>(row.NewValuesJson!);
            if (placement is not null && placement.SessionId == sessionId && placement.From <= asOf && asOf < placement.Until)
                placements.Add(row.StudentId, placement);
        }
        return placements;
    }

    public static async Task<ArchivedPlacement?> ResolvePlacementAsync(SchoolPlatformDbContext db, Guid tenantId, Guid studentId, Guid sessionId, DateOnly asOf, CancellationToken ct)
    {
        var placements = await ResolvePlacementsAsync(db, tenantId, [studentId], sessionId, asOf, ct);
        return placements.GetValueOrDefault(studentId);
    }
}
