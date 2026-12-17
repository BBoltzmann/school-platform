using SchoolPlatform.Infrastructure.Academics;
using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Assessments;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Domain.Audit;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Infrastructure.Assessments;

public sealed class AssessmentReadinessService(SchoolPlatformDbContext db, ITenantContext tenant,
    ICurrentUserContext user)
{
    private void RequireAdministrator()
    {
        if (!user.HasPermission("academics.configure")) throw new UnauthorizedAccessException();
    }

    public async Task<AssessmentReadiness> SubjectAsync(Guid termId, Guid classId, Guid subjectId, CancellationToken ct)
    {
        var tid = tenant.TenantId;
        var term = await TermAsync(termId, ct);
        if (!await db.ClassGroups.AnyAsync(x => x.TenantId == tid && x.Id == classId && x.IsActive, ct) ||
            !await db.Subjects.AnyAsync(x => x.TenantId == tid && x.Id == subjectId && x.IsActive, ct))
            throw new InvalidOperationException("Class or subject was not found.");
        var active = await AssessmentEligibility.ActiveEnrollments(db, tid, term.AcademicSessionId, classId)
            .Select(x => x.StudentId).Distinct().CountAsync(ct);
        var eligible = await AssessmentEligibility.Eligible(db, tid, term.AcademicSessionId, termId, classId, subjectId)
            .Select(x => x.StudentId).Distinct().CountAsync(ct);
        var weights = await db.AcademicAssessments.AsNoTracking().Where(x => x.TenantId == tid &&
            x.AcademicSessionId == term.AcademicSessionId && x.AcademicTermId == termId &&
            x.ClassGroupId == classId && x.SubjectId == subjectId && x.IsActive).Select(x => new { x.WeightPercentage, x.Type }).ToListAsync(ct);
        var groups = (await GroupsAsync(termId, classId, ct)).Where(g => g.Alternatives.Any(a => a.SubjectId == subjectId)).ToArray();
        var enrollments = await AssessmentEligibility.ActiveEnrollments(db, tid, term.AcademicSessionId, classId)
            .Select(x => new { x.Id, x.StudentId }).ToArrayAsync(ct);
        var changes = await db.Set<StudentSubjectOfferingChange>().AsNoTracking().Where(x => x.TenantId == tid &&
            x.ClassGroupId == classId && x.AcademicTermId == termId && x.SubjectId == subjectId)
            .OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id)
            .Select(x => new { x.EnrollmentId, x.Selection }).ToArrayAsync(ct);
        var decisions = changes.GroupBy(x => x.EnrollmentId).ToDictionary(x => x.Key, x => x.First().Selection);
        var individuallyResolved = enrollments.Where(x => decisions.GetValueOrDefault(x.Id) is "Include" or "Exclude")
            .Select(x => x.StudentId).ToHashSet();
        var unresolved = groups.SelectMany(g => g.Students.Where(s => !individuallyResolved.Contains(s.StudentId) &&
                (s.CurrentSubjectId == null || s.State == "conflicting_choice")))
            .Select(s => s.StudentId).Distinct().Count();
        var reasons = new List<string>();
        if (active == 0) reasons.Add("no_active_students");
        if (unresolved > 0) reasons.Add("missing_parallel_choices");
        if (groups.Any(g => g.Students.Any(s => s.State.StartsWith("conflicting", StringComparison.Ordinal)))) reasons.Add("conflicting_choices");
        if (groups.Any(g => g.IsDraft)) reasons.Add("parallel_group_draft");
        if (weights.Count == 0) reasons.Add("missing_components");
        else
        {
            if (weights.Sum(x => x.WeightPercentage) != 100m) reasons.Add("incomplete_weight");
            if (!weights.Any(x => string.Equals(x.Type.Trim(), "Exam", StringComparison.OrdinalIgnoreCase))) reasons.Add("missing_exam_component");
        }
        if (!await db.TeachingAssignments.AnyAsync(x => x.TenantId == tid && x.AcademicSessionId == term.AcademicSessionId &&
            x.ClassGroupId == classId && x.SubjectId == subjectId && x.IsActive && x.StaffMember.IsActive &&
            x.StaffMember.IsTeachingStaff, ct)) reasons.Add("missing_teaching_assignment");
        if (active > 0 && eligible == 0 && unresolved == 0) reasons.Add("no_students_for_alternative");
        return new(reasons, active, eligible, unresolved, weights.Count, weights.Sum(x => x.WeightPercentage));
    }

    public async Task<AssessmentReadinessReport> ReportAsync(Guid termId, CancellationToken ct)
    {
        RequireAdministrator();
        var term = await TermAsync(termId, ct);
        var tid = tenant.TenantId;
        // Include offerings without assignments as well as assignment-only subjects.
        var assigned = await db.TeachingAssignments.AsNoTracking().Where(x => x.TenantId == tid && x.IsActive &&
            x.AcademicSessionId == term.AcademicSessionId && x.ClassGroup.IsActive && x.Subject.IsActive)
            .Select(x => new { ClassId = x.ClassGroupId, ClassName = x.ClassGroup.Name, x.SubjectId, SubjectName = x.Subject.Name }).ToListAsync(ct);
        var offered = await db.ClassSubjects.AsNoTracking().Where(x => x.TenantId == tid && x.IsActive &&
            x.ClassGroup.IsActive && x.Subject.IsActive)
            .Select(x => new { ClassId = x.ClassGroupId, ClassName = x.ClassGroup.Name, x.SubjectId, SubjectName = x.Subject.Name }).ToListAsync(ct);
        // Assessment-only subjects need review too; this does not change any data.
        var assessed = await db.AcademicAssessments.AsNoTracking().Where(x => x.TenantId == tid && x.IsActive &&
            x.AcademicSessionId == term.AcademicSessionId && x.AcademicTermId == termId && x.ClassGroup.IsActive && x.Subject.IsActive)
            .Select(x => new { ClassId = x.ClassGroupId, ClassName = x.ClassGroup.Name, x.SubjectId, SubjectName = x.Subject.Name }).ToListAsync(ct);
        var groups = await GroupsAsync(termId, null, ct);
        var complexClasses = groups.Select(x=>x.ClassGroupId).ToHashSet();
        var overrideClasses = await db.Set<StudentSubjectOfferingChange>().AsNoTracking()
            .Where(x=>x.TenantId==tid && x.AcademicTermId==termId)
            .Select(x=>x.ClassGroupId).Distinct().ToListAsync(ct);
        complexClasses.UnionWith(overrideClasses);
        var customClasses = await db.ClassGroups.AsNoTracking().Where(x=>x.TenantId==tid && x.UsesCustomSubjectOffering)
            .Select(x=>x.Id).ToListAsync(ct);
        complexClasses.UnionWith(customClasses);
        var counts = await db.StudentEnrollments.AsNoTracking().Where(x=>x.TenantId==tid && x.AcademicSessionId==term.AcademicSessionId &&
            x.IsCurrent && x.IsActive && x.Student.TenantId==tid && x.Student.IsActive)
            .GroupBy(x=>x.ClassGroupId).Select(g=>new { ClassId=g.Key, Count=g.Select(x=>x.StudentId).Distinct().Count() })
            .ToDictionaryAsync(x=>x.ClassId,x=>x.Count,ct);
        var weights = await db.AcademicAssessments.AsNoTracking().Where(x=>x.TenantId==tid && x.AcademicSessionId==term.AcademicSessionId &&
            x.AcademicTermId==termId && x.IsActive).GroupBy(x=>new {x.ClassGroupId,x.SubjectId})
            .Select(g=>new {g.Key.ClassGroupId,g.Key.SubjectId,Count=g.Count(),Weight=g.Sum(x=>x.WeightPercentage), ExamCount=g.Count(x=>x.Type.Trim().ToLower()=="exam")}).ToListAsync(ct);
        var componentLookup = weights.ToDictionary(x=>(x.ClassGroupId,x.SubjectId));
        var staffing = (await db.TeachingAssignments.AsNoTracking().Where(x=>x.TenantId==tid && x.AcademicSessionId==term.AcademicSessionId &&
            x.IsActive && x.StaffMember.IsActive && x.StaffMember.IsTeachingStaff)
            .Select(x=>new {x.ClassGroupId,x.SubjectId}).Distinct().ToListAsync(ct)).Select(x=>(x.ClassGroupId,x.SubjectId)).ToHashSet();
        var rows = new List<ReadinessAssignment>();
        foreach (var pair in assigned.Concat(offered).Concat(assessed).DistinctBy(x => (x.ClassId, x.SubjectId)).OrderBy(x => x.ClassName).ThenBy(x => x.SubjectName))
        {
            AssessmentReadiness readiness;
            if (complexClasses.Contains(pair.ClassId))
                readiness = await SubjectAsync(termId,pair.ClassId,pair.SubjectId,ct);
            else
            {
                var active = counts.GetValueOrDefault(pair.ClassId);
                var components = componentLookup.GetValueOrDefault((pair.ClassId,pair.SubjectId));
                var reasons = new List<string>();
                if (active == 0) reasons.Add("no_active_students");
                if (components is null) reasons.Add("missing_components");
                else
                {
                    if (components.Weight != 100m) reasons.Add("incomplete_weight");
                    if (components.ExamCount == 0) reasons.Add("missing_exam_component");
                }
                if (!staffing.Contains((pair.ClassId,pair.SubjectId))) reasons.Add("missing_teaching_assignment");
                readiness = new(reasons,active,active,0,components?.Count ?? 0,components?.Weight ?? 0m);
            }
            rows.Add(new(pair.ClassId,pair.ClassName,pair.SubjectId,pair.SubjectName,readiness));
        }
        return new(termId, term.AcademicSessionId, term.AcademicSession.Name, term.Name, rows, groups);
    }

    private async Task<AcademicTerm> TermAsync(Guid termId, CancellationToken ct) =>
        await db.AcademicTerms.AsNoTracking().Include(x => x.AcademicSession).SingleOrDefaultAsync(x =>
            x.TenantId == tenant.TenantId && x.Id == termId && x.IsActive &&
            x.AcademicSession.TenantId == tenant.TenantId && x.AcademicSession.IsActive, ct)
        ?? throw new InvalidOperationException("Academic term was not found in this school and session.");

    private async Task<List<ChoiceGroup>> GroupsAsync(Guid termId, Guid? classId, CancellationToken ct)
    {
        var tid = tenant.TenantId;
        var term = await TermAsync(termId, ct);
        var groups = await db.ParallelSubjectGroups.AsNoTracking().Include(g => g.ClassGroup)
            .Include(g => g.Members).ThenInclude(m => m.ClassSubject).ThenInclude(cs => cs.Subject)
            .Where(g => g.TenantId == tid && g.AcademicSessionId == term.AcademicSessionId &&
                (g.IsActive || g.IsDraft) && (!classId.HasValue || g.ClassGroupId == classId)).ToListAsync(ct);
        var result = new List<ChoiceGroup>();
        foreach (var g in groups)
        {
            var alternatives = g.Members.Where(m => m.TenantId == tid && m.ClassSubject.TenantId == tid &&
                m.ClassSubject.ClassGroupId == g.ClassGroupId && m.ClassSubject.IsActive && m.ClassSubject.Subject.IsActive)
                .Select(m => new ChoiceAlternative(m.ClassSubject.SubjectId, m.ClassSubject.Subject.Name)).DistinctBy(x => x.SubjectId).ToArray();
            var subjectIds = alternatives.Select(x => x.SubjectId).ToArray();
            var pupils = await AssessmentEligibility.ActiveEnrollments(db, tid, term.AcademicSessionId, g.ClassGroupId)
                .Select(e => new { e.StudentId, Name = e.Student.FirstName + " " + e.Student.LastName }).Distinct().ToListAsync(ct);
            var choices = await db.StudentParallelSubjectChoices.AsNoTracking().Where(c => c.TenantId == tid &&
                c.AcademicSessionId == term.AcademicSessionId && c.ClassGroupId == g.ClassGroupId && c.ParallelSubjectGroupId == g.Id).ToListAsync(ct);
            // Choices apply to the whole session: surface evidence from every term before changing them.
            var scores = await db.AcademicAssessmentScores.AsNoTracking().Where(s => s.TenantId == tid && !s.IsVoided &&
                s.AcademicAssessment.TenantId == tid && s.AcademicAssessment.AcademicSessionId == term.AcademicSessionId &&
                s.AcademicAssessment.ClassGroupId == g.ClassGroupId && subjectIds.Contains(s.AcademicAssessment.SubjectId))
                .Select(s => new { s.StudentId, s.AcademicAssessment.SubjectId }).ToListAsync(ct);
            var students = pupils.OrderBy(p => p.Name).Select(p =>
            {
                var recorded = choices.Where(c => c.StudentId == p.StudentId).ToArray();
                var current = recorded.Length == 1 ? (Guid?)recorded[0].SubjectId : null;
                var validChoice = current.HasValue && subjectIds.Contains(current.Value);
                var evidence = scores.Where(s => s.StudentId == p.StudentId).GroupBy(s => s.SubjectId)
                    .Select(s => new ChoiceEvidence(s.Key, alternatives.Single(a => a.SubjectId == s.Key).SubjectName, s.Count())).ToArray();
                var state = recorded.Length > 1 || (recorded.Length == 1 && !validChoice) ? "conflicting_choice" :
                    current.HasValue ? (evidence.Any(e => e.SubjectId != current) ? "conflicting_evidence" : "assigned") :
                    evidence.Length > 1 ? "conflicting_evidence" : evidence.Length == 1 ? "suggested" : "unresolved";
                return new ChoiceStudent(p.StudentId, p.Name, current, current == null && evidence.Length == 1 ? evidence[0].SubjectId : null, state, evidence);
            }).ToArray();
            var assigned = students.Count(s => s.CurrentSubjectId.HasValue && s.State != "conflicting_choice");
            result.Add(new(g.Id, g.DisplayName ?? string.Join(" / ", alternatives.Select(a => a.SubjectName)), g.ClassGroupId,
                g.ClassGroup.Name, term.AcademicSessionId, term.AcademicSession.Name, termId, term.Name, g.IsDraft,
                assigned, students.Length - assigned, alternatives, students));
        }
        return result;
    }

    public async Task ApplyAsync(ApplyReviewedChoicesRequest request, CancellationToken ct)
    {
        RequireAdministrator();
        if (request.Groups.Count == 0 || request.Groups.Select(g => g.GroupId).Distinct().Count() != request.Groups.Count)
            throw new InvalidOperationException("Provide distinct reviewed groups.");
        var tid = tenant.TenantId;
        // Serializable plus the unique student/group index prevents concurrent duplicate choices.
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        foreach (var review in request.Groups.OrderBy(g => g.GroupId))
        {
            var term = await TermAsync(review.AcademicTermId, ct);
            if (term.AcademicSessionId != review.AcademicSessionId) throw new InvalidOperationException("Term and session do not match.");
            var group = await db.ParallelSubjectGroups.SingleOrDefaultAsync(g => g.TenantId == tid && g.Id == review.GroupId &&
                g.ClassGroupId == review.ClassGroupId && g.AcademicSessionId == review.AcademicSessionId && (g.IsActive || g.IsDraft), ct)
                ?? throw new InvalidOperationException("Parallel group was not found in this class and session.");
            await SubjectOfferingHistory.CaptureClosedTermsAsync(db, tid, review.ClassGroupId, review.AcademicSessionId,
                DateOnly.FromDateTime(DateTime.UtcNow), ct);
            var snapshot = (await GroupsAsync(review.AcademicTermId, review.ClassGroupId, ct)).Single(g => g.GroupId == group.Id);
            if (review.Choices.Select(c => c.StudentId).Distinct().Count() != review.Choices.Count)
                throw new InvalidOperationException("Each student must have only one choice per group.");
            foreach (var choice in review.Choices)
            {
                var pupil = snapshot.Students.SingleOrDefault(s => s.StudentId == choice.StudentId)
                    ?? throw new InvalidOperationException("Student must actively belong to this class and session.");
                if (!choice.Confirmed || !snapshot.Alternatives.Any(a => a.SubjectId == choice.SubjectId))
                    throw new InvalidOperationException("Confirm a valid subject alternative for each reviewed student.");
                var existing = await db.StudentParallelSubjectChoices.SingleOrDefaultAsync(c => c.TenantId == tid &&
                    c.StudentId == choice.StudentId && c.AcademicSessionId == review.AcademicSessionId &&
                    c.ClassGroupId == review.ClassGroupId && c.ParallelSubjectGroupId == group.Id, ct);
                if (existing?.SubjectId == choice.SubjectId) continue; // Repeat application has no writes or duplicate audit events.
                if (existing?.SubjectId != choice.ExpectedSubjectId)
                    throw new InvalidOperationException("A recorded choice changed since review. Reload before saving.");
                if (pupil.Evidence.Any(e => e.SubjectId != choice.SubjectId) && !choice.ConfirmConflictingScores)
                    throw new InvalidOperationException("Scores exist in another alternative. Explicitly confirm this conflict; all scores will be preserved.");
                var previous = existing?.SubjectId;
                if (existing == null) db.StudentParallelSubjectChoices.Add(new(tid, choice.StudentId, review.AcademicSessionId,
                    review.ClassGroupId, group.Id, choice.SubjectId));
                else existing.Select(choice.SubjectId);
                db.AuditLogs.Add(new(tid, user.UserId, "ParallelSubjectChoiceResolved", "Student", choice.StudentId,
                    JsonSerializer.Serialize(new { subjectId = previous, groupId = group.Id }),
                    JsonSerializer.Serialize(new { choice.SubjectId, groupId = group.Id, review.AcademicTermId, choice.ConfirmConflictingScores })));
            }
            await db.SaveChangesAsync(ct);
            if (review.Activate && group.IsDraft)
            {
                var resolved = (await GroupsAsync(review.AcademicTermId, review.ClassGroupId, ct)).Single(g => g.GroupId == group.Id);
                if (resolved.Students.Count == 0 || resolved.UnresolvedStudents > 0)
                    throw new InvalidOperationException("Assign every active student before activating this group.");
                // A draft must still have exclusive subject membership at activation time.
                var subjects = resolved.Alternatives.Select(a => a.SubjectId).ToArray();
                if (await db.ParallelSubjectGroupMembers.AnyAsync(m => m.TenantId == tid &&
                    m.ParallelSubjectGroupId != group.Id && m.ParallelSubjectGroup.IsActive &&
                    m.ParallelSubjectGroup.ClassGroupId == group.ClassGroupId &&
                    m.ParallelSubjectGroup.AcademicSessionId == group.AcademicSessionId && subjects.Contains(m.ClassSubject.SubjectId), ct))
                    throw new InvalidOperationException("A subject already belongs to another active group.");
                group.Activate();
                db.AuditLogs.Add(new(tid, user.UserId, "ParallelSubjectGroupActivated", "ParallelSubjectGroup", group.Id));
                await db.SaveChangesAsync(ct);
            }
        }
        await transaction.CommitAsync(ct);
    }
}
