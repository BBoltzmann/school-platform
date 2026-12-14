using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Domain.Students;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Infrastructure.Assessments;

public static class AssessmentEligibility
{
    public static IQueryable<StudentEnrollment> ActiveEnrollments(SchoolPlatformDbContext db,
        Guid tenantId, Guid sessionId, Guid classId) => db.StudentEnrollments.AsNoTracking().Where(e =>
            e.TenantId == tenantId && e.AcademicSessionId == sessionId && e.ClassGroupId == classId &&
            e.IsCurrent && e.IsActive && e.Student.IsActive && e.Student.TenantId == tenantId);

    // Every applicable group must permit this subject. An explicit choice is authoritative;
    // absent choices permit only same-context, non-voided historical score evidence.
    public static IQueryable<StudentEnrollment> Eligible(SchoolPlatformDbContext db,
        Guid tenantId, Guid sessionId, Guid termId, Guid classId, Guid subjectId) =>
        ActiveEnrollments(db, tenantId, sessionId, classId).Where(e =>
            !db.ParallelSubjectGroupMembers.Any(m =>
                m.TenantId == tenantId && m.ClassSubject.TenantId == tenantId &&
                m.ClassSubject.ClassGroupId == classId && m.ClassSubject.SubjectId == subjectId &&
                m.ParallelSubjectGroup.TenantId == tenantId &&
                (m.ParallelSubjectGroup.IsActive || m.ParallelSubjectGroup.IsDraft) &&
                m.ParallelSubjectGroup.AcademicSessionId == sessionId && m.ParallelSubjectGroup.ClassGroupId == classId &&
                !db.StudentParallelSubjectChoices.Any(c => c.TenantId == tenantId &&
                    c.StudentId == e.StudentId && c.AcademicSessionId == sessionId && c.ClassGroupId == classId &&
                    c.ParallelSubjectGroupId == m.ParallelSubjectGroupId && c.SubjectId == subjectId) &&
                (db.StudentParallelSubjectChoices.Any(c => c.TenantId == tenantId &&
                    c.StudentId == e.StudentId && c.AcademicSessionId == sessionId && c.ClassGroupId == classId &&
                    c.ParallelSubjectGroupId == m.ParallelSubjectGroupId) ||
                 !db.AcademicAssessmentScores.Any(sc => sc.TenantId == tenantId && sc.StudentId == e.StudentId &&
                    !sc.IsVoided && sc.AcademicAssessment.TenantId == tenantId && sc.AcademicAssessment.IsActive &&
                    sc.AcademicAssessment.AcademicSessionId == sessionId && sc.AcademicAssessment.AcademicTermId == termId &&
                    sc.AcademicAssessment.ClassGroupId == classId && sc.AcademicAssessment.SubjectId == subjectId))));
}
