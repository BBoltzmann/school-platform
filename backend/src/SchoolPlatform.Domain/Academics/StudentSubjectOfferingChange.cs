using SchoolPlatform.Domain.Common;

namespace SchoolPlatform.Domain.Academics;

public sealed class StudentSubjectOfferingChange : TenantEntity
{
    private StudentSubjectOfferingChange() { }

    public StudentSubjectOfferingChange(Guid tenantId, Guid enrollmentId, Guid classGroupId, Guid termId, Guid subjectId,
        string selection, Guid actorId, string reason)
    {
        TenantId = tenantId;
        EnrollmentId = enrollmentId;
        ClassGroupId = classGroupId;
        AcademicTermId = termId;
        SubjectId = subjectId;
        Selection = selection;
        ActorId = actorId;
        Reason = reason;
    }

    // Revisions are read by timestamp, then ID. Advance beyond the previous
    // revision even when application hosts have skewed clocks. PostgreSQL
    // stores timestamps at microsecond precision.
    public void EnsureCreatedAfter(DateTime? previous)
    {
        if (previous.HasValue && CreatedAtUtc < previous.Value.AddTicks(10))
            CreatedAtUtc = previous.Value.AddTicks(10);
    }

    public Guid EnrollmentId { get; private set; }
    public Guid ClassGroupId { get; private set; }
    public Guid AcademicTermId { get; private set; }
    public Guid SubjectId { get; private set; }
    public string Selection { get; private set; } = "";
    public Guid ActorId { get; private set; }
    public string Reason { get; private set; } = "";
}
