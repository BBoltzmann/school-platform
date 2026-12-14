namespace SchoolPlatform.Application.Assessments;

public sealed record AssessmentReadiness(IReadOnlyCollection<string> Reasons, int ActiveStudents,
    int EligibleStudents, int UnresolvedStudents, int ComponentCount, decimal ConfiguredWeightTotal);
public sealed record ChoiceEvidence(Guid SubjectId, string SubjectName, int ScoreCount);
public sealed record ChoiceStudent(Guid StudentId, string StudentName, Guid? CurrentSubjectId,
    Guid? SuggestedSubjectId, string State, IReadOnlyCollection<ChoiceEvidence> Evidence);
public sealed record ChoiceAlternative(Guid SubjectId, string SubjectName);
public sealed record ChoiceGroup(Guid GroupId, string Name, Guid ClassGroupId, string ClassName,
    Guid AcademicSessionId, string SessionName, Guid AcademicTermId, string TermName, bool IsDraft,
    int AssignedStudents, int UnresolvedStudents, IReadOnlyCollection<ChoiceAlternative> Alternatives,
    IReadOnlyCollection<ChoiceStudent> Students);
public sealed record ReadinessAssignment(Guid ClassGroupId, string ClassName, Guid SubjectId,
    string SubjectName, AssessmentReadiness Readiness);
public sealed record AssessmentReadinessReport(Guid AcademicTermId, Guid AcademicSessionId,
    string SessionName, string TermName, IReadOnlyCollection<ReadinessAssignment> Assignments,
    IReadOnlyCollection<ChoiceGroup> Groups);
public sealed record ReviewedStudentChoice(Guid StudentId, Guid SubjectId, bool Confirmed,
    bool ConfirmConflictingScores = false, Guid? ExpectedSubjectId = null);
public sealed record ReviewedGroupChoices(Guid GroupId, Guid ClassGroupId, Guid AcademicSessionId,
    Guid AcademicTermId, IReadOnlyCollection<ReviewedStudentChoice> Choices, bool Activate = false);
public sealed record ApplyReviewedChoicesRequest(IReadOnlyCollection<ReviewedGroupChoices> Groups);
