namespace SchoolPlatform.Application.Fees;

public interface IFeesService
{
    Task<FeesOverviewResult> GetOverviewAsync(
        Guid academicSessionId,
        Guid academicTermId,
        CancellationToken cancellationToken = default);

    Task<FeesOverviewResult> GetOverviewAsync(
        Guid academicTermId,
        CancellationToken cancellationToken = default);

    Task<FeesSetupResult> GetSetupAsync(
        CancellationToken cancellationToken = default);

    Task<FeeItemResult> CreateFeeItemAsync(
        CreateFeeItemRequest request,
        CancellationToken cancellationToken = default);

    Task<FeeStructureResult> CreateStructureAsync(
        CreateFeeStructureRequest request,
        CancellationToken cancellationToken = default);

    Task<FeeStructureResult> UpdateStructureAsync(
        Guid feeStructureId,
        UpdateFeeStructureRequest request,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyCollection<FeeStructureStudentResult>>
        GetAssignedStudentsAsync(
            Guid feeStructureId,
            CancellationToken cancellationToken = default);

    Task<IReadOnlyCollection<FeeStructureStudentResult>>
        ReplaceAssignedStudentsAsync(
            Guid feeStructureId,
            ReplaceFeeStructureStudentsRequest request,
            CancellationToken cancellationToken = default);

    Task RemoveStudentAssignmentAsync(
        Guid feeStructureId,
        Guid studentId,
        CancellationToken cancellationToken = default);

    Task<GenerateChargesResult> GenerateChargesAsync(
        Guid feeStructureId,
        CancellationToken cancellationToken = default);

    Task<ReconcileTermFeesResult> ReconcileTermFeesAsync(
        Guid academicTermId,
        CancellationToken cancellationToken = default);

    Task<StudentFeeChargeResult> CreateStudentChargeAsync(
        Guid studentId,
        CreateStudentChargeRequest request,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyCollection<OptionalFeeComponentResult>>
        GetOptionalFeeComponentsAsync(
            Guid studentId,
            Guid academicTermId,
            CancellationToken cancellationToken = default);

    Task<StudentFeeChargeResult> AddOptionalFeeComponentAsync(
        Guid studentId,
        AddOptionalFeeComponentRequest request,
        CancellationToken cancellationToken = default);

    Task<StudentFeeChargeResult> UpdateOptionalFeeChargeAsync(
        Guid studentId,
        Guid chargeId,
        UpdateOptionalFeeChargeRequest request,
        Guid? actorId,
        CancellationToken cancellationToken = default);

    Task RemoveStudentChargeAsync(
        Guid studentId,
        Guid chargeId,
        CancellationToken cancellationToken = default);

    Task<StudentFeeAccountResult> GetStudentAccountAsync(
        Guid studentId,
        Guid academicTermId,
        CancellationToken cancellationToken = default);

    Task<FeePaymentResult> RecordPaymentAsync(
        Guid studentId,
        RecordFeePaymentRequest request,
        CancellationToken cancellationToken = default,
        Guid? actorId = null);

    Task ReversePaymentAsync(
        Guid paymentId,
        ReverseFeePaymentRequest request,
        CancellationToken cancellationToken = default, Guid? actorId = null);

    Task VoidPaymentAsync(
        Guid studentId,
        Guid paymentId,
        ReverseFeePaymentRequest request,
        CancellationToken cancellationToken = default, Guid? actorId = null);

    Task<IReadOnlyCollection<OutstandingStudentResult>> GetOutstandingAsync(
        Guid academicTermId,
        CancellationToken cancellationToken = default);
}
