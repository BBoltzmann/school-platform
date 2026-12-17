using SchoolPlatform.Infrastructure.Fees;
using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Domain.Audit;
using SchoolPlatform.Domain.Fees;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Api.Endpoints;

public static class ClassTuitionEndpoints
{
    public sealed record Request(Guid AcademicTermId, Guid ClassGroupId, Guid FeeItemId, decimal Amount, bool Confirm = false);

    public static void MapClassTuitionEndpoints(WebApplication app)
    {
        app.MapPost("/api/fees/class-tuition", async (Request request, SchoolPlatformDbContext db,
            ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("finance.configure")) return Results.Forbid();
            if (request.Amount <= 0 || request.Amount >= 10_000_000_000_000_000m || decimal.Round(request.Amount, 2) != request.Amount)
                return Results.BadRequest(new { error = "Enter a positive tuition amount with at most two decimal places." });
            var tenantId = tenant.TenantId;
            await using var tx = request.Confirm ? await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct) : null;
            var term = await db.AcademicTerms.AsNoTracking().SingleOrDefaultAsync(x => x.TenantId == tenantId && x.Id == request.AcademicTermId && x.IsActive, ct);
            var group = await db.ClassGroups.AsNoTracking().SingleOrDefaultAsync(x => x.TenantId == tenantId && x.Id == request.ClassGroupId && x.IsActive, ct);
            var item = await db.FeeItems.AsNoTracking().SingleOrDefaultAsync(x => x.TenantId == tenantId && x.Id == request.FeeItemId && x.IsActive, ct);
            if (term is null || group is null || item is null || !await db.AcademicSessions.AnyAsync(x => x.TenantId == tenantId && x.Id == term.AcademicSessionId && x.IsActive, ct))
                return Results.BadRequest(new { error = "Select an active term, class and fee item in this school." });
            var students = await db.StudentEnrollments.AsNoTracking().Where(x => x.TenantId == tenantId && x.AcademicSessionId == term.AcademicSessionId &&
                x.ClassGroupId == group.Id && x.IsActive && x.EnrollmentDate <= term.EndDate && x.Student.TenantId == tenantId && x.Student.IsActive)
                .Select(x => x.StudentId).Distinct().ToListAsync(ct);
            var withdrawn = await StudentBillingLifecycle.WithdrawnAsync(db, tenantId, students.ToArray(), StudentBillingLifecycle.BillingDate(term.StartDate), ct);
            students.RemoveAll(withdrawn.Contains);
            var structureId = new Guid(SHA256.HashData(Encoding.UTF8.GetBytes($"class-tuition:{tenantId:N}:{term.Id:N}:{group.Id:N}")).AsSpan(0, 16));
            var structure = await db.FeeStructures.Include(x => x.Lines).SingleOrDefaultAsync(x => x.TenantId == tenantId && x.Id == structureId, ct);
            if (structure is not null && (!structure.IsActive || structure.Lines.Count != 1 ||
                !structure.Lines.Any(x => x.IsRequired && x.FeeItemId == item.Id && x.Amount == request.Amount)))
                return Results.Conflict(new { error = "This class already has a different saved tuition default for the term. Review it in Fee Structures." });
            var existingStudents = await db.StudentFeeCharges.AsNoTracking().Where(x => x.TenantId == tenantId && x.AcademicTermId == term.Id &&
                x.FeeItemId == item.Id && students.Contains(x.StudentId)).Select(x => x.StudentId).Distinct().ToListAsync(ct);
            var newStudents = students.Except(existingStudents).ToArray();
            var result = new { className = group.Name, termName = term.Name, eligible = students.Count, existing = existingStudents.Count,
                newCharges = newStudents.Length, newTuition = newStudents.Length * request.Amount, structureId };
            if (!request.Confirm) return Results.Ok(result);
            if (students.Count == 0) return Results.BadRequest(new { error = "No active students are enrolled in this class for the selected session. Set their placements first." });
            if (structure is null)
            {
                structure = new FeeStructure(tenantId, term.AcademicSessionId, term.Id, $"Class tuition — {group.Name}", "Class", group.Id, structureId);
                db.FeeStructures.Add(structure);
                db.FeeStructureLines.Add(new FeeStructureLine(tenantId, structure.Id, item.Id, request.Amount, true));
            }
            var line = structure.Lines.SingleOrDefault() ?? db.FeeStructureLines.Local.Single(x => x.FeeStructureId == structure.Id);
            var assigned = await db.FeeStructureStudentAssignments.AsNoTracking().Where(x => x.TenantId == tenantId && x.FeeStructureId == structure.Id)
                .Select(x => x.StudentId).ToListAsync(ct);
            foreach (var id in newStudents)
            {
                if (!assigned.Contains(id)) db.FeeStructureStudentAssignments.Add(new FeeStructureStudentAssignment(tenantId, structure.Id, id));
                db.StudentFeeCharges.Add(new StudentFeeCharge(tenantId, id, term.AcademicSessionId, term.Id, item.Id, structure.Id, line.Id, item.Name, request.Amount));
            }
            db.AuditLogs.Add(new AuditLog(tenantId, user.UserId, "finance.class_tuition.generated", nameof(FeeStructure), structure.Id,
                newValuesJson: JsonSerializer.Serialize(new { request.Amount, request.FeeItemId, term.Id, ClassGroupId = group.Id, StudentIds = newStudents })));
            await db.SaveChangesAsync(ct);
            await tx!.CommitAsync(ct);
            return Results.Ok(result);
        }).RequireAuthorization();
    }
}
