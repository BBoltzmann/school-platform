using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Application.Fees;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Domain.Fees;
using SchoolPlatform.Domain.Students;
using SchoolPlatform.Domain.Tenancy;
using SchoolPlatform.Infrastructure.Fees;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class DiscountPreviewFlowTests
{
    [PostgresTimetableFact]
    public async Task PreviewIsReadOnlyAndApplyIsScopedThenIdempotent()
    {
        using var factory = new AuthenticationFactory();
        await factory.InitializeAsync();
        using var scope = factory.Services.CreateScope();
        var database = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var tenant = await database.Tenants.SingleAsync();
        var session = new AcademicSession(tenant.Id, "2029/2030-preview", new(2029, 9, 1), new(2030, 7, 1), true);
        var term = new AcademicTerm(tenant.Id, session.Id, "First Term", new(2029, 9, 1), new(2029, 12, 20), 1);
        var item = new FeeItem(tenant.Id, "Tuition", "TUI-PREVIEW", null);
        var studentA = NewStudent(tenant.Id, "PREVIEW-A-1", "Alice");
        var studentB = NewStudent(tenant.Id, "PREVIEW-B-1", "Beatrice");
        database.AddRange(
            session,
            term,
            item,
            studentA,
            studentB,
            new StudentFeeCharge(tenant.Id, studentA.Id, session.Id, term.Id, item.Id, null, null, "Tuition", 150000m),
            new StudentFeeCharge(tenant.Id, studentB.Id, session.Id, term.Id, item.Id, null, null, "Tuition", 100000m));
        await database.SaveChangesAsync();

        var finance = new FinanceEnhancementsService(database, new FixedTenantContext(tenant.Id), new FixedUserContext());
        var definition = await finance.CreateDiscountAsync(new CreateDiscountDefinitionRequest("Staff Discount", null, 20000m));

        var request = new ApplyDiscountRequest(
            definition.Id,
            session.Id,
            term.Id,
            "SelectedStudents",
            null,
            null,
            [studentA.Id],
            null,
            "preview-flow-key-1");

        var preview = await finance.PreviewDiscountAsync(request);
        Assert.Equal(1, preview.StudentCount);
        Assert.Equal(20000m, preview.AmountPerStudent);
        Assert.Equal(20000m, preview.TotalAmount);
        Assert.Equal(new[] { studentA.Id }, preview.StudentIds.ToArray());

        // Preview must not write any billing state.
        Assert.Equal(0, await database.DiscountApplications.CountAsync(x => x.TenantId == tenant.Id));
        Assert.Equal(0, await database.StudentDiscountAssignments.CountAsync(x => x.TenantId == tenant.Id));

        var feesService = new FeesService(database, new FixedTenantContext(tenant.Id));
        var studentBBefore = await feesService.GetStudentAccountAsync(studentB.Id, term.Id);

        var applied = await finance.ApplyDiscountAsync(request);
        Assert.Equal(1, applied.StudentCount);
        Assert.Equal(20000m, applied.TotalAmount);

        // Exactly one application and one assignment, scoped to the tenant and selected student.
        var application = await database.DiscountApplications.SingleAsync(x => x.TenantId == tenant.Id);
        Assert.Equal("preview-flow-key-1", application.IdempotencyKey);
        var assignment = await database.StudentDiscountAssignments.SingleAsync(x => x.TenantId == tenant.Id);
        Assert.Equal(studentA.Id, assignment.StudentId);
        Assert.Equal(definition.Id, assignment.DiscountDefinitionId);
        Assert.Equal(application.Id, assignment.DiscountApplicationId);
        Assert.Equal(20000m, assignment.AppliedAmount);

        // The discount is reflected in the selected student's balance.
        var studentAAccount = await feesService.GetStudentAccountAsync(studentA.Id, term.Id);
        Assert.Equal(20000m, studentAAccount.Discounts);
        Assert.Equal(130000m, studentAAccount.OutstandingBalance);

        // Another student's balance is untouched.
        var studentBAfter = await feesService.GetStudentAccountAsync(studentB.Id, term.Id);
        Assert.Equal(studentBBefore.OutstandingBalance, studentBAfter.OutstandingBalance);
        Assert.Equal(0m, studentBAfter.Discounts);

        // Preview remains read-only after an application, and retrying the same
        // application under the same key does not create another discount.
        var readOnlyPreview = await finance.PreviewDiscountAsync(request);
        Assert.Equal(20000m, readOnlyPreview.TotalAmount);

        var repeated = await finance.ApplyDiscountAsync(request);
        Assert.Equal(20000m, repeated.TotalAmount);
        Assert.Equal(1, await database.DiscountApplications.CountAsync(x => x.TenantId == tenant.Id));
        Assert.Equal(1, await database.StudentDiscountAssignments.CountAsync(x => x.TenantId == tenant.Id));
        Assert.Equal(1, await database.DiscountApplications.CountAsync(x => x.TenantId == tenant.Id && x.IdempotencyKey == "preview-flow-key-1"));

        // Adjusting one assignment creates a replacement and retains the original audit entry.
        await finance.AdjustStudentDiscountAsync(assignment.Id, new AdjustStudentDiscountRequest(30000m, "Approved increase"));
        var afterIncrease = await feesService.GetStudentAccountAsync(studentA.Id, term.Id);
        Assert.Equal(30000m, afterIncrease.Discounts);
        Assert.Equal(120000m, afterIncrease.OutstandingBalance);
        Assert.Equal(FinanceRecordStatus.Reversed, assignment.Status);
        var replacement = await database.StudentDiscountAssignments.SingleAsync(x => x.TenantId == tenant.Id && x.StudentId == studentA.Id && x.Status == FinanceRecordStatus.Active);
        Assert.Equal(30000m, replacement.AppliedAmount);
        Assert.Contains(await database.AuditLogs.Where(x => x.TenantId == tenant.Id && x.EntityId == assignment.Id).Select(x => x.NewValuesJson).ToListAsync(), x => x!.Contains("Approved increase"));

        await finance.ReverseStudentDiscountAsync(replacement.Id, "Family request");
        var afterCancellation = await feesService.GetStudentAccountAsync(studentA.Id, term.Id);
        Assert.Equal(0m, afterCancellation.Discounts);
        Assert.Equal(150000m, afterCancellation.OutstandingBalance);
        Assert.Contains(afterCancellation.DiscountsApplied!, x => x.Id == replacement.Id && x.IsReversed && x.Reason == "Family request");

        // A fresh application key permits an intentional reapplication after cancellation.
        var reapplied = await finance.ApplyDiscountAsync(request with { IdempotencyKey = "preview-flow-reapply" });
        Assert.Equal(20000m, reapplied.TotalAmount);
        Assert.Equal(20000m, (await feesService.GetStudentAccountAsync(studentA.Id, term.Id)).Discounts);
    }

    private static Student NewStudent(Guid tenantId, string admissionNumber, string firstName) =>
        new(
            tenantId,
            admissionNumber,
            firstName,
            null,
            "Student",
            new(2012, 1, 1),
            "Female",
            new(2026, 9, 1),
            null,
            null);

    private sealed class FixedTenantContext(Guid tenantId) : ITenantContext
    {
        public Guid TenantId { get; } = tenantId;
        public string TenantSlug => "test-school";
    }

    private sealed class FixedUserContext : ICurrentUserContext
    {
        public bool IsAuthenticated => true;
        public bool IsPlatformSuperAdmin => false;
        public Guid UserId { get; } = Guid.NewGuid();
        public Guid MembershipId { get; } = Guid.NewGuid();
        public string Email => "finance@test.local";
        public IReadOnlyCollection<string> Roles => ["Administrator"];
        public IReadOnlyCollection<string> Permissions => ["finance.read", "finance.configure"];
        public bool HasPermission(string permission) => Permissions.Contains(permission);
    }
}
