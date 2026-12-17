namespace SchoolPlatform.Application.Fees;

public sealed record FeeItemCollectionResult(
    Guid FeeItemId,
    string FeeItemName,
    decimal TotalBilled,
    decimal TotalCollected,
    decimal TotalOutstanding);

public sealed record FeesOverviewResult(
    Guid AcademicSessionId,
    Guid AcademicTermId,
    decimal TotalBilled,
    decimal TotalCollected,
    decimal TotalOutstanding,
    decimal CreditBalance,
    decimal CollectionRate,
    int StudentAccountCount,
    int StudentsOwing,
    int FullyPaidStudents,
    IReadOnlyCollection<OutstandingStudentResult> TopOutstanding,
    IReadOnlyCollection<RecentFeePaymentResult> RecentPayments,
    IReadOnlyCollection<FeeItemCollectionResult> CollectionsByFeeItem,
    decimal NetPayable = 0m,
    decimal SettledCharges = 0m,
    decimal UnallocatedCashApplied = 0m,
    decimal TotalDiscounts = 0m,
    decimal DebitAdjustments = 0m,
    decimal CreditAdjustments = 0m,
    IReadOnlyCollection<ClassFeeSummaryResult>? ClassSummaries = null);

public sealed record ClassFeeSummaryResult(Guid? ClassGroupId, string ClassName,
    decimal TotalBilled, decimal TotalCollected, decimal TotalOutstanding);

public sealed record RecentFeePaymentResult(
    Guid PaymentId,
    Guid StudentId,
    string AdmissionNumber,
    string StudentName,
    decimal Amount,
    string PaymentMethod,
    string ReceiptNumber,
    string? Reference,
    DateTime CreatedAtUtc);
