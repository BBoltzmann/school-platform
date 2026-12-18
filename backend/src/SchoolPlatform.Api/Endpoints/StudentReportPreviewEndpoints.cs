using SchoolPlatform.Domain.Audit;
using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Infrastructure.Persistence;
using SchoolPlatform.Infrastructure.Academics;
using SchoolPlatform.Infrastructure.Assessments;

namespace SchoolPlatform.Api.Endpoints;

public static class StudentReportPreviewEndpoints
{
    public static void MapStudentReportPreviewEndpoints(WebApplication app)
    {
        app.MapPut("/api/reports/terms/{termId:guid}/grade-scale", async (Guid termId, GradeScaleInput input,
            SchoolPlatformDbContext db, ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("academics.configure")) return Results.Forbid();
            if (!await db.AcademicTerms.AnyAsync(x => x.TenantId == tenant.TenantId && x.Id == termId, ct)) return Results.NotFound();
            if (input.CheckRevision != true) return Results.Conflict(new { error = "Reload the grade key before saving." });
            var bands = input.Bands;
            if (bands is null || bands.Length is < 1 or > 15 || bands.Any(b => b is null || b.Minimum < 0m || b.Minimum > 100m ||
                string.IsNullOrWhiteSpace(b.Grade) || b.Grade.Length > 12 || string.IsNullOrWhiteSpace(b.Description) || b.Description.Length > 60) ||
                bands.Select(b => b.Minimum).Distinct().Count() != bands.Length || !bands.Any(b => b.Minimum == 0m) ||
                bands.Select(b => b.Grade.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).Count() != bands.Length)
                return Results.BadRequest(new { error = "Provide unique grade labels and lower boundaries covering zero through 100." });
            // Serialize first and subsequent key saves on a stable term row.
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            if (db.Database.IsNpgsql())
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    SELECT "Id" FROM academic_terms WHERE "TenantId" = {tenant.TenantId} AND "Id" = {termId} FOR UPDATE
                    """, ct);
            var previous = await db.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenant.TenantId &&
                x.Action == GradeScaleAction && x.EntityId == termId).OrderByDescending(x => x.CreatedAtUtc)
                .ThenByDescending(x => x.Id).Select(x => new { x.Id, x.CreatedAtUtc }).FirstOrDefaultAsync(ct);
            if (previous?.Id != input.ExpectedRevision)
                return Results.Conflict(new { error = "The grade key changed. Reload it before saving." });
            var entry = new AuditLog(tenant.TenantId, user.UserId, GradeScaleAction, "AcademicTerm", termId,
                newValuesJson: System.Text.Json.JsonSerializer.Serialize(bands.OrderByDescending(b => b.Minimum).ToArray()));
            entry.EnsureCreatedAfter(previous?.CreatedAtUtc);
            db.AuditLogs.Add(entry);
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
            return Results.NoContent();
        }).RequireAuthorization();

        // Reporting display date, intentionally separate from the academic term's
        // scheduling/deadline dates. One revision per tenant and term, not per pupil.
        app.MapPut("/api/reports/terms/{termId:guid}/closing-date", async (Guid termId, ClosingDateInput input,
            SchoolPlatformDbContext db, ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
        {
            if (!user.HasPermission("academics.configure")) return Results.Forbid();
            if (input.CheckRevision != true) return Results.Conflict(new { error = "Reload the term date before saving." });
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            if (db.Database.IsNpgsql())
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    SELECT "Id" FROM academic_terms WHERE "TenantId" = {tenant.TenantId} AND "Id" = {termId} FOR UPDATE
                    """, ct);
            var term = await db.AcademicTerms.AsNoTracking().SingleOrDefaultAsync(x => x.TenantId == tenant.TenantId && x.Id == termId, ct);
            if (term is null) return Results.NotFound();
            if (input.Date < term.StartDate || input.Date > term.EndDate.AddDays(30))
                return Results.BadRequest(new { error = "The reporting closing date must be within the term or up to 30 days after its end." });
            var previous = await db.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenant.TenantId && x.Action == ClosingDateAction && x.EntityId == termId)
                .OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id).Select(x => new { x.Id, x.CreatedAtUtc }).FirstOrDefaultAsync(ct);
            if (previous?.Id != input.ExpectedRevision) return Results.Conflict(new { error = "The term date changed. Reload before saving." });
            var entry = new AuditLog(tenant.TenantId, user.UserId, ClosingDateAction, "AcademicTerm", termId,
                newValuesJson: System.Text.Json.JsonSerializer.Serialize(input.Date));
            entry.EnsureCreatedAfter(previous?.CreatedAtUtc);
            db.AuditLogs.Add(entry);
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
            return Results.NoContent();
        }).RequireAuthorization();

        // Keep the historical export roster intact. The separate active roster
        // defines current class population and rank without rewriting history.
        app.MapGet("/api/reports/classes/{classId:guid}/roster", (Guid classId, Guid academicTermId,
            SchoolPlatformDbContext db, ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
            GetClassRosterAsync(classId, academicTermId, "historical", db, tenant, user, ct)).RequireAuthorization();
        app.MapGet("/api/reports/classes/{classId:guid}/active-roster", (Guid classId, Guid academicTermId,
            SchoolPlatformDbContext db, ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
            GetClassRosterAsync(classId, academicTermId, "active", db, tenant, user, ct)).RequireAuthorization();
        app.MapGet("/api/reports/classes/{classId:guid}/ranking-roster", (Guid classId, Guid academicTermId,
            SchoolPlatformDbContext db, ITenantContext tenant, ICurrentUserContext user, CancellationToken ct) =>
            GetClassRosterAsync(classId, academicTermId, "ranking", db, tenant, user, ct)).RequireAuthorization();

        app.MapMethods("/api/students/{studentId:guid}/report-preview", ["GET", "PUT"], async (
            HttpRequest request,
            Guid studentId,
            Guid? academicTermId,
            SchoolPlatformDbContext database,
            ITenantContext tenantContext,
            ICurrentUserContext currentUser,
            CancellationToken cancellationToken) =>
        {
            // Admins can review student reports. Teachers can review only pupils
            // in a class they currently teach (verified below, on the server).
            // Guardians have neither permission; no public/report-generation route.
            var adminAccess = currentUser.HasPermission("students.read");
            var teacherAccess = currentUser.HasPermission("teacher.students.read");
            if (!adminAccess && !teacherAccess)
                return Results.Forbid();

            var tenantId = tenantContext.TenantId;
            var student = await database.Students.AsNoTracking()
                .Where(x => x.TenantId == tenantId && x.Id == studentId)
                .Select(x => new
                {
                    x.Id, x.AdmissionNumber, x.FirstName, x.MiddleName,
                    x.LastName, x.Status
                })
                .SingleOrDefaultAsync(cancellationToken);

            if (student is null) return Results.NotFound();

            var requestedTerm = adminAccess && academicTermId.HasValue
                ? await database.AcademicTerms.AsNoTracking().Where(x => x.TenantId == tenantId && x.Id == academicTermId.Value)
                    .Select(x => new { x.AcademicSessionId, x.EndDate }).SingleOrDefaultAsync(cancellationToken)
                : null;
            if (adminAccess && academicTermId.HasValue && requestedTerm is null)
                return Results.BadRequest(new { error = "Academic term was not found for this school." });

            var historicalSessionId = requestedTerm?.AcademicSessionId;
            var historicalEnd = requestedTerm?.EndDate;
            var archived = requestedTerm is not null
                ? await SubjectOfferingHistory.ResolvePlacementAsync(database, tenantId, studentId, requestedTerm.AcademicSessionId, requestedTerm.EndDate, cancellationToken)
                : null;
            var archivedEnrollmentId = archived?.EnrollmentId;
            // Inactive / withdrawn students may still have historical reports.
            var enrollment = await database.StudentEnrollments.AsNoTracking()
                .Where(x => x.TenantId == tenantId && x.StudentId == studentId &&
                    (!historicalSessionId.HasValue || (x.AcademicSessionId == historicalSessionId &&
                        (archivedEnrollmentId.HasValue ? x.Id == archivedEnrollmentId : x.EnrollmentDate <= historicalEnd))))
                .OrderByDescending(x => !historicalSessionId.HasValue && x.IsCurrent)
                .ThenByDescending(x => x.EnrollmentDate)
                .ThenByDescending(x => x.IsCurrent)
                .Select(x => new
                {
                    x.AcademicSessionId, SessionName = x.AcademicSession.Name,
                    x.ClassGroupId, ClassName = x.ClassGroup.Name,
                    x.Id, x.IsCurrent, x.IsActive
                })
                .FirstOrDefaultAsync(cancellationToken);

            if (enrollment is null)
                return Results.Conflict(new { error = "Student has no enrollment to report against." });

            if (archived is not null)
            {
                var archivedClassName = await database.ClassGroups.AsNoTracking().Where(x => x.TenantId == tenantId && x.Id == archived.ClassId)
                    .Select(x => x.Name).SingleAsync(cancellationToken);
                enrollment = enrollment with { ClassGroupId = archived.ClassId, ClassName = archivedClassName };
            }

            if (!adminAccess)
            {
                // A teaching assignment is the only existing class-scoped authority.
                // Do not grant access through a student's ID alone, and do not expose
                // past students or classes a teacher no longer teaches.
                if (!enrollment.IsCurrent || !enrollment.IsActive ||
                    !await database.Students.AsNoTracking().AnyAsync(x =>
                        x.TenantId == tenantId && x.Id == studentId && x.IsActive,
                        cancellationToken))
                    return Results.Forbid();

                var staffId = await database.StaffMembers.AsNoTracking()
                    .Where(x => x.TenantId == tenantId && x.UserId == currentUser.UserId &&
                        x.IsActive && x.IsTeachingStaff)
                    .Select(x => (Guid?)x.Id)
                    .SingleOrDefaultAsync(cancellationToken);
                if (!staffId.HasValue ||
                    !await database.TeachingAssignments.AsNoTracking().AnyAsync(x =>
                        x.TenantId == tenantId && x.StaffMemberId == staffId.Value &&
                        x.AcademicSessionId == enrollment.AcademicSessionId &&
                        x.ClassGroupId == enrollment.ClassGroupId && x.IsActive,
                        cancellationToken))
                    return Results.Forbid();
            }

            var terms = await database.AcademicTerms.AsNoTracking()
                .Where(x => x.TenantId == tenantId &&
                    x.AcademicSessionId == enrollment.AcademicSessionId && x.IsActive)
                .OrderBy(x => x.SortOrder)
                .Select(x => new { x.Id, x.Name, x.SortOrder, x.StartDate, x.EndDate, x.ResumeDate })
                .ToListAsync(cancellationToken);

            var chosen = academicTermId.HasValue
                ? terms.FirstOrDefault(x => x.Id == academicTermId.Value)
                : terms.FirstOrDefault();

            if (chosen is null)
                return Results.BadRequest(new { error = "Selected term is not in this student's enrolled session." });

            var termOptions = adminAccess
                ? await database.AcademicTerms.AsNoTracking().Where(x => x.TenantId == tenantId && x.IsActive &&
                    database.StudentEnrollments.Any(e => e.TenantId == tenantId && e.StudentId == studentId && e.AcademicSessionId == x.AcademicSessionId))
                    .OrderByDescending(x => x.StartDate).Select(x => new { x.Id, Name = x.AcademicSession.Name + " · " + x.Name }).ToListAsync(cancellationToken)
                : terms.Select(x => new { x.Id, x.Name }).ToList();
            var commentScope = $"report.teacher_comment:{chosen.Id:N}:{enrollment.ClassGroupId:N}";
            var canEditComment = currentUser.HasPermission("students.update");
            var detailsScope = $"report.student_details:{chosen.Id:N}:{enrollment.ClassGroupId:N}";
            var principalScope = $"report.principal_comment:{chosen.Id:N}:{enrollment.ClassGroupId:N}";
            // The existing role model has no principal or class-teacher designation.
            // Keep principal sign-off restricted to academic administrators; don't infer it from an assignment.
            var canEditPrincipalComment = currentUser.HasPermission("academics.configure");
            if (HttpMethods.IsPut(request.Method))
            {
                if (!academicTermId.HasValue) return Results.Forbid();
                CommentInput? input;
                try { input = await request.ReadFromJsonAsync<CommentInput>(cancellationToken); }
                catch (System.Text.Json.JsonException) { return Results.BadRequest(); }
                if (input?.PrincipalComment is not null && (!canEditPrincipalComment || input.Comment is not null || input.Details is not null))
                    return Results.Forbid();
                if (input?.PrincipalComment is null && !canEditComment) return Results.Forbid();
                // Old clients cannot supply the revisions they loaded. Reject rather
                // than silently overwrite a colleague's more recent work.
                if (input?.CheckRevision != true)
                    return Results.Conflict(new { error = "This form is out of date. Reload before saving report details." });
                await using var transaction = await database.Database.BeginTransactionAsync(cancellationToken);
                // Serialize first writes as well as updates, including two forms with null revisions.
                if (database.Database.IsNpgsql())
                    await database.Database.ExecuteSqlInterpolatedAsync($"""
                        SELECT "Id" FROM students WHERE "TenantId" = {tenantId} AND "Id" = {studentId} FOR UPDATE
                        """, cancellationToken);
                async Task<ReportRevision?> LatestRevision(string action) => await database.AuditLogs.AsNoTracking()
                    .Where(x => x.TenantId == tenantId && x.Action == action && x.EntityId == studentId)
                    .OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id)
                    .Select(x => new ReportRevision(x.Id, x.CreatedAtUtc)).FirstOrDefaultAsync(cancellationToken);
                if (input.PrincipalComment is not null)
                {
                    var principalRevision = await LatestRevision(principalScope);
                    if (principalRevision?.Id != input.ExpectedPrincipalRevision)
                        return Results.Conflict(new { error = "Principal comment changed since this form was opened. Reload before saving." });
                    if (input.PrincipalComment.Length > 1200 || input.PrincipalComment.Count(c => c == '\n') > 8)
                        return Results.BadRequest(new { error = "Use at most 1200 characters and eight line breaks." });
                    var principalChange = new AuditLog(tenantId, currentUser.UserId, principalScope, "StudentReport", studentId,
                        newValuesJson: System.Text.Json.JsonSerializer.Serialize(input.PrincipalComment.Trim()));
                    principalChange.EnsureCreatedAfter(principalRevision?.CreatedAtUtc);
                    database.AuditLogs.Add(principalChange);
                    await database.SaveChangesAsync(cancellationToken);
                    await transaction.CommitAsync(cancellationToken);
                    return Results.NoContent();
                }
                var teacherRevision = await LatestRevision(commentScope);
                var detailsRevision = input.Details is null ? null : await LatestRevision(detailsScope);
                if (teacherRevision?.Id != input.ExpectedTeacherRevision ||
                    (input.Details is not null && detailsRevision?.Id != input.ExpectedDetailsRevision))
                    return Results.Conflict(new { error = "Teacher comment or report details changed since this form was opened. Reload before saving." });
                if (input?.Comment is null || input.Comment.Length > 1200 || input.Comment.Count(c => c == '\n') > 8)
                    return Results.BadRequest(new { error = "Use at most 1200 characters and eight line breaks." });
                if (input.Details is { } details)
                {
                    if (details.SchoolOpened is < 0 || details.Present is < 0 || details.Absent is < 0 ||
                        details.SchoolOpened is > 366 || details.Present is > 366 || details.Absent is > 366 ||
                        (details.SchoolOpened is int opened && ((details.Present ?? 0) + (details.Absent ?? 0) > opened)) ||
                        (details.Ratings is not null && details.Ratings.Any(kv => !RatingKeys.Contains(kv.Key) || kv.Value is < 1 or > 5)))
                        return Results.BadRequest(new { error = "Attendance must be consistent and domain ratings must be from 1 to 5." });
                    var detailsChange = new AuditLog(tenantId, currentUser.UserId, detailsScope, "StudentReport", studentId,
                        newValuesJson: System.Text.Json.JsonSerializer.Serialize(details));
                    detailsChange.EnsureCreatedAfter(detailsRevision?.CreatedAtUtc);
                    database.AuditLogs.Add(detailsChange);
                }
                var teacherChange = new AuditLog(tenantId, currentUser.UserId, commentScope, "StudentReport", studentId,
                    newValuesJson: System.Text.Json.JsonSerializer.Serialize(input.Comment.Trim()));
                teacherChange.EnsureCreatedAfter(teacherRevision?.CreatedAtUtc);
                database.AuditLogs.Add(teacherChange);
                await database.SaveChangesAsync(cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                return Results.NoContent();
            }
            var commentRow = await database.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenantId &&
                x.Action == commentScope && x.EntityId == studentId).OrderByDescending(x => x.CreatedAtUtc)
                .ThenByDescending(x => x.Id).Select(x => new { x.Id, x.NewValuesJson }).FirstOrDefaultAsync(cancellationToken);
            var teacherComment = commentRow?.NewValuesJson is null ? null : System.Text.Json.JsonSerializer.Deserialize<string>(commentRow.NewValuesJson);
            var principalRow = await database.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenantId &&
                x.Action == principalScope && x.EntityId == studentId).OrderByDescending(x => x.CreatedAtUtc)
                .ThenByDescending(x => x.Id).Select(x => new { x.Id, x.NewValuesJson }).FirstOrDefaultAsync(cancellationToken);
            var principalComment = principalRow?.NewValuesJson is null ? null : System.Text.Json.JsonSerializer.Deserialize<string>(principalRow.NewValuesJson);
            var detailsRow = await database.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenantId &&
                x.Action == detailsScope && x.EntityId == studentId).OrderByDescending(x => x.CreatedAtUtc)
                .ThenByDescending(x => x.Id).Select(x => new { x.Id, x.NewValuesJson }).FirstOrDefaultAsync(cancellationToken);
            var reportDetails = detailsRow?.NewValuesJson is null ? null : System.Text.Json.JsonSerializer.Deserialize<ReportDetails>(detailsRow.NewValuesJson);
            var gradeRow = await database.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenantId &&
                x.Action == GradeScaleAction && x.EntityId == chosen.Id).OrderByDescending(x => x.CreatedAtUtc)
                .ThenByDescending(x => x.Id).Select(x => new { x.Id, x.NewValuesJson }).FirstOrDefaultAsync(cancellationToken);
            var closingRow = await database.AuditLogs.AsNoTracking().Where(x => x.TenantId == tenantId &&
                x.Action == ClosingDateAction && x.EntityId == chosen.Id).OrderByDescending(x => x.CreatedAtUtc)
                .ThenByDescending(x => x.Id).Select(x => new { x.Id, x.NewValuesJson }).FirstOrDefaultAsync(cancellationToken);
            var closingDate = closingRow?.NewValuesJson is null ? chosen.EndDate : System.Text.Json.JsonSerializer.Deserialize<DateOnly>(closingRow.NewValuesJson);
            var gradeBands = gradeRow?.NewValuesJson is null ? null : System.Text.Json.JsonSerializer.Deserialize<GradeBand[]>(gradeRow.NewValuesJson);
            // Default applies only to Antioch and only when no term-specific key exists.
            // A saved school key always wins and is never overwritten by this fallback.
            if (gradeBands is null)
            {
                var tenantName = await database.Tenants.AsNoTracking().Where(t => t.Id == tenantId).Select(t => t.Name).SingleAsync(cancellationToken);
                if (string.Equals(tenantName.Trim(), "ANTIOCH ROYAL COLLEGE", StringComparison.OrdinalIgnoreCase))
                    gradeBands = AntiochDefaultGradeBands;
            }
            string? ConfiguredGrade(decimal? percent) => percent.HasValue
                ? gradeBands?.OrderByDescending(x => x.Minimum).FirstOrDefault(x => percent.Value >= x.Minimum)?.Grade
                : null;
            var frozen = await SubjectOfferingHistory.GetSnapshotAsync(database, tenantId, enrollment.ClassGroupId, chosen.Id, cancellationToken);
            var historyUnconfirmed = chosen.EndDate < DateOnly.FromDateTime(DateTime.UtcNow) &&
                frozen?.Members is null;

            var classInfo = await database.ClassGroups.AsNoTracking()
                .Where(x => x.TenantId == tenantId && x.Id == enrollment.ClassGroupId)
                .Select(x => new { x.UsesCustomSubjectOffering })
                .SingleAsync(cancellationToken);

            var defaultIds = frozen?.SubjectIds ?? await SubjectOfferingHistory.ResolveDefaultsAsync(database, tenantId, enrollment.ClassGroupId,
                enrollment.AcademicSessionId, chosen.Id, classInfo.UsesCustomSubjectOffering, cancellationToken);
            var offeredSubjects = await database.Subjects.AsNoTracking().Where(x => x.TenantId == tenantId && defaultIds.Contains(x.Id))
                .Select(x => new ReportSubject(x.Id, x.Name)).ToListAsync(cancellationToken);

            // Resolve explicit membership from the class's real parallel timetable groups.
            // A mark is evidence to REVIEW, not permission to auto-enrol a child.
            var memberRows = frozen?.Members ?? await database.ParallelSubjectGroupMembers.AsNoTracking()
                .Where(m => m.TenantId == tenantId && m.ParallelSubjectGroup.TenantId == tenantId &&
                    (m.ParallelSubjectGroup.IsActive || m.ParallelSubjectGroup.IsDraft) &&
                    m.ParallelSubjectGroup.AcademicSessionId == enrollment.AcademicSessionId &&
                    m.ParallelSubjectGroup.ClassGroupId == enrollment.ClassGroupId &&
                    m.ClassSubject.TenantId == tenantId && m.ClassSubject.ClassGroupId == enrollment.ClassGroupId)
                .Select(m => new SubjectOfferingHistory.ParallelMember(m.ParallelSubjectGroupId,
                    m.ParallelSubjectGroup.DisplayName, m.ClassSubject.SubjectId, m.ClassSubject.Subject.Name))
                .ToArrayAsync(cancellationToken);
            var groupChoices = frozen?.Choices?.Where(c => c.StudentId == studentId).ToArray() ?? await database.StudentParallelSubjectChoices.AsNoTracking()
                .Where(x => x.TenantId == tenantId && x.StudentId == studentId &&
                    x.AcademicSessionId == enrollment.AcademicSessionId &&
                    x.ClassGroupId == enrollment.ClassGroupId)
                .Select(x => new SubjectOfferingHistory.ParallelChoice(x.StudentId, x.ParallelSubjectGroupId, x.SubjectId))
                .ToArrayAsync(cancellationToken);
            var revisions = await database.Set<StudentSubjectOfferingChange>().AsNoTracking()
                .Where(x => x.TenantId == tenantId && x.EnrollmentId == enrollment.Id && x.ClassGroupId == enrollment.ClassGroupId && x.AcademicTermId == chosen.Id)
                .OrderByDescending(x => x.CreatedAtUtc).ThenByDescending(x => x.Id).ToListAsync(cancellationToken);
            var latestRevisions = revisions.GroupBy(x => x.SubjectId).ToDictionary(x => x.Key, x => x.First().Selection);
            var parallelGroups = memberRows.GroupBy(x => x.GroupId).Select(g =>
            {
                var choices = groupChoices.Where(c => c.GroupId == g.Key && g.Any(m => m.SubjectId == c.SubjectId))
                    .Select(c => c.SubjectId).Distinct().ToArray();
                return new {
                    groupId = g.Key,
                    groupName = g.First().GroupName ?? "Parallel subject group",
                    selectedSubjectId = choices.Length == 1 ? (Guid?)choices[0] : null,
                    options = g.GroupBy(m => m.SubjectId).Select(m => new
                        { subjectId = m.Key, subjectName = m.First().SubjectName }).ToArray()
                };
            }).ToArray();
            var offeredBeforeChoice = offeredSubjects.Select(x => x.Id).ToHashSet();
            // A legacy choice resolves inherited members; explicit term selections
            // resolve each member independently. Missing choices are never inferred
            // from saved marks, and remain flagged for review.
            var hasUnresolvedElectives = parallelGroups.Any(g => g.options.Any(option =>
                latestRevisions.GetValueOrDefault(option.subjectId) is not ("Include" or "Exclude") &&
                (!g.selectedSubjectId.HasValue ||
                    (g.selectedSubjectId == option.subjectId && !offeredBeforeChoice.Contains(option.subjectId)))));
            var parallelIds = memberRows.Select(x => x.SubjectId).ToHashSet();
            offeredSubjects.RemoveAll(x => latestRevisions.GetValueOrDefault(x.Id) == "Exclude" ||
                (parallelIds.Contains(x.Id) && latestRevisions.GetValueOrDefault(x.Id) != "Include" &&
                 parallelGroups.Where(g => g.options.Any(o => o.subjectId == x.Id)).Any(g => g.selectedSubjectId != x.Id)));
            var individualIds = latestRevisions.Where(x => x.Value == "Include").Select(x => x.Key).ToArray();
            offeredSubjects.AddRange(await database.Subjects.AsNoTracking().Where(x => x.TenantId == tenantId && individualIds.Contains(x.Id))
                .Select(x => new ReportSubject(x.Id, x.Name)).ToListAsync(cancellationToken));

            var assessmentRows = await database.AcademicAssessments.AsNoTracking()
                .Where(x => x.TenantId == tenantId && x.IsActive &&
                    x.AcademicTermId == chosen.Id && x.ClassGroupId == enrollment.ClassGroupId)
                .OrderBy(x => x.SortOrder)
                .Select(x => new ReportAssessment(
                    x.Id, x.SubjectId, x.Subject.Name, x.Title, x.Type,
                    x.MaximumScore, x.WeightPercentage))
                .ToListAsync(cancellationToken);

            var assessmentIds = assessmentRows.Select(x => x.Id).ToArray();
            var scoreRows = await database.AcademicAssessmentScores.AsNoTracking()
                .Where(x => x.TenantId == tenantId && x.StudentId == studentId &&
                    assessmentIds.Contains(x.AcademicAssessmentId) && !x.IsVoided)
                .Select(x => new { x.AcademicAssessmentId, x.RawScore })
                .ToListAsync(cancellationToken);
            var scores = scoreRows.ToDictionary(x => x.AcademicAssessmentId, x => x.RawScore);
            var voidedMarks = await database.AcademicAssessmentScores.AsNoTracking()
                .Where(x => x.TenantId == tenantId && x.StudentId == studentId &&
                    assessmentIds.Contains(x.AcademicAssessmentId) && x.IsVoided)
                .Select(x => new { x.AcademicAssessmentId, x.RawScore, x.VoidReason, x.VoidedAtUtc })
                .ToArrayAsync(cancellationToken);

            // Only current, active classmates taking the SAME subject and with a
            // complete 20%-weighted checkpoint contribute to its class average.
            var classStudentIds = await database.StudentEnrollments.AsNoTracking()
                .Where(x => x.TenantId == tenantId && x.ClassGroupId == enrollment.ClassGroupId &&
                    x.AcademicSessionId == enrollment.AcademicSessionId &&
                    x.IsCurrent && x.IsActive && x.Student.IsActive)
                .Select(x => x.StudentId).Distinct().ToListAsync(cancellationToken);
            // Current peer calculations must use each student's independent
            // selections. Closed-term peer placement/choices are not reliably
            // reconstructible here, so do not publish a guessed average.
            var peerSubjects = new Dictionary<Guid, HashSet<Guid>>();
            if (chosen.EndDate >= DateOnly.FromDateTime(DateTime.UtcNow) && archived is null)
            {
                var changedIds = await database.Set<StudentSubjectOfferingChange>().AsNoTracking()
                    .Where(x => x.TenantId == tenantId && x.ClassGroupId == enrollment.ClassGroupId && x.AcademicTermId == chosen.Id)
                    .Select(x => x.SubjectId).Distinct().ToArrayAsync(cancellationToken);
                var possibleSubjectIds = defaultIds.Concat(assessmentRows.Select(x => x.SubjectId)).Concat(changedIds).Distinct().ToArray();
                foreach (var subjectId in possibleSubjectIds)
                    peerSubjects[subjectId] = (await AssessmentEligibility.Eligible(database, tenantId, enrollment.AcademicSessionId,
                        chosen.Id, enrollment.ClassGroupId, subjectId).Select(x => x.StudentId).ToArrayAsync(cancellationToken)).ToHashSet();
            }
            var classScores = await database.AcademicAssessmentScores.AsNoTracking()
                .Where(x => x.TenantId == tenantId && !x.IsVoided &&
                    assessmentIds.Contains(x.AcademicAssessmentId) &&
                    classStudentIds.Contains(x.StudentId))
                .Select(x => new { x.AcademicAssessmentId, x.StudentId, x.RawScore })
                .ToListAsync(cancellationToken);
            var classScoresLookup = classScores.ToDictionary(x => (x.StudentId, x.AcademicAssessmentId), x => x.RawScore);
            const decimal checkpointWeight = 20m;

            var subjects = offeredSubjects
                .GroupBy(x => x.Id)
                .Select(g => g.First())
                .OrderBy(x => x.Name)
                .Select(subject =>
                {
                    var items = assessmentRows.Where(a => a.SubjectId == subject.Id)
                        .Select(a =>
                        {
                            decimal? raw = scores.TryGetValue(a.Id, out var value) ? value : null;
                            decimal? weighted = raw.HasValue && a.MaximumScore > 0
                                ? Math.Round(raw.Value / a.MaximumScore * a.WeightPercentage, 2,
                                    MidpointRounding.AwayFromZero) : null;
                            return new ReportAssessmentMark(
                                a.Id, a.Title, a.Type, a.MaximumScore, a.WeightPercentage,
                                raw, weighted);
                        }).ToArray();
                    var recorded = items.Count(x => x.RawScore.HasValue);
                    var missing = items.Length - recorded;
                    var weight = items.Sum(x => x.WeightPercentage);
                    var complete = items.Length > 0 && missing == 0;
                    var projected = complete && weight == checkpointWeight
                        ? Math.Round(items.Sum(x => x.WeightedContribution ?? 0m) * 100m / checkpointWeight,
                            2, MidpointRounding.AwayFromZero) : (decimal?)null;
                    var peers = peerSubjects.GetValueOrDefault(subject.Id) ?? [];
                    var comparable = new List<decimal>();
                    if (weight == checkpointWeight && items.Length > 0)
                    {
                        foreach (var peer in peers)
                        {
                            if (!items.All(a => classScoresLookup.ContainsKey((peer, a.AssessmentId)))) continue;
                            decimal total = 0m;
                            foreach (var assessment in items)
                                total += classScoresLookup[(peer, assessment.AssessmentId)] /
                                    assessment.MaximumScore * assessment.WeightPercentage;
                            comparable.Add(Math.Round(total * 100m / checkpointWeight,
                                2, MidpointRounding.AwayFromZero));
                        }
                    }
                    decimal? classAverage = comparable.Count == 0 ? null :
                        Math.Round(comparable.Average(), 2, MidpointRounding.AwayFromZero);
                    var grade = ConfiguredGrade(projected);
                    var advice = projected.HasValue
                        ? "Provisional checkpoint; review progress with the subject teacher."
                        : "Awaiting complete first-half assessment data.";
                    return new ReportSubjectResult(
                        subject.Id, subject.Name, recorded, missing, weight,
                        items.Sum(x => x.WeightedContribution ?? 0m),
                        complete, items, projected, grade, classAverage, comparable.Count,
                        classAverage.HasValue && projected.HasValue
                            ? Math.Round(projected.Value - classAverage.Value, 2) : null, advice);
                }).ToArray();

            // A saved score outside today's class-offering list is genuine history.
            // Do not invent an enrollment or silently remove that score from review.
            // Assessments with NO score for this student are not a mismatch.
            var offeredIds = subjects.Select(x => x.SubjectId).ToHashSet();
            var unmatchedRecordedSubjects = assessmentRows
                .Where(a => !offeredIds.Contains(a.SubjectId) && scores.ContainsKey(a.Id))
                .GroupBy(a => new { a.SubjectId, a.SubjectName })
                .OrderBy(g => g.Key.SubjectName)
                .Select(g => new
                {
                    subjectId = g.Key.SubjectId,
                    subjectName = g.Key.SubjectName,
                    marks = g.Select(a => new ReportAssessmentMark(
                        a.Id, a.Title, a.Type, a.MaximumScore,
                        a.WeightPercentage, scores[a.Id],
                        a.MaximumScore > 0m
                            ? Math.Round(scores[a.Id] / a.MaximumScore * a.WeightPercentage,
                                2, MidpointRounding.AwayFromZero)
                            : null))
                        .ToArray()
                }).ToArray();

            // School default: first-half CA 20%, second-half CA 20%, exam 60%.
            // The raw final exam can be /100; the stored assessment WeightPercentage
            // determines its /60 term contribution. Nothing here alters scores.
            // This existing schema has no Midterm/Final identifier, so 20% can
            // only establish a PROVISIONAL draft checkpoint when each subject has
            // exactly 20% of assessments configured and every mark is recorded.
            const decimal firstHalfWeight = 20m;
            const decimal secondHalfWeight = 20m;
            const decimal finalExamWeight = 60m;
            var subjectsAtFirstHalfWeight = subjects.Count(x =>
                x.Assessments.Count > 0 && x.ConfiguredWeight == firstHalfWeight);
            var provisionalMidtermReady = subjects.Length > 0 &&
                subjectsAtFirstHalfWeight == subjects.Length &&
                subjects.All(x => x.MarksComplete) &&
                !hasUnresolvedElectives && unmatchedRecordedSubjects.Length == 0;

            var problems = new List<string>();
            if (offeredSubjects.Count == 0)
                problems.Add("No class subjects are configured for this student’s enrollment.");
            if (hasUnresolvedElectives)
                problems.Add("This class has parallel/elective subjects without a confirmed per-student selection. Subject membership requires review.");
            if (subjects.Any(x => x.Assessments.Count == 0))
                problems.Add("One or more offered subjects have no assessments configured for the selected term.");
            if (subjects.Any(x => x.MissingScores > 0))
                problems.Add("One or more configured assessments are missing this student's score.");
            if (unmatchedRecordedSubjects.Length > 0)
                problems.Add("This student has saved marks for subjects outside the current class offering: " +
                    string.Join(", ", unmatchedRecordedSubjects.Select(x => x.subjectName)) +
                    ". Review the subject offering; those marks are preserved.");
            if (subjects.Any(x => x.ConfiguredWeight > firstHalfWeight))
                problems.Add("One or more subjects already have over 20% of term assessments configured. " +
                    "The first-half marks cannot be separated safely without reporting-period labels.");
            if (subjects.Any(x => x.ConfiguredWeight < firstHalfWeight))
                problems.Add("First-half assessment weight is below the default 20% in: " +
                    string.Join(", ", subjects.Where(x => x.ConfiguredWeight < firstHalfWeight)
                        .Select(x => $"{x.SubjectName} ({x.ConfiguredWeight:0.##}%)")) + ".");

            // Overall projection is shown only when every confirmed subject is complete.
            // No score or unresolved subject is ever treated as zero.
            decimal? overallProjection = subjects.Length > 0 &&
                subjects.All(x => x.ProjectedPercentage.HasValue) && !hasUnresolvedElectives &&
                unmatchedRecordedSubjects.Length == 0
                    ? Math.Round(subjects.Average(x => x.ProjectedPercentage!.Value), 2,
                        MidpointRounding.AwayFromZero) : null;
            var fullyComparablePeers = new List<decimal>();
            if (!hasUnresolvedElectives && subjects.Length > 0 &&
                subjects.All(x => x.ConfiguredWeight == firstHalfWeight && x.Assessments.Count > 0))
            {
                foreach (var peer in classStudentIds)
                {
                    // Compare only classmates with the exact same individual subjects.
                    var peerOffered = peerSubjects.Where(x => x.Value.Contains(peer)).Select(x => x.Key).ToHashSet();
                    if (!peerOffered.SetEquals(subjects.Select(x => x.SubjectId))) continue;
                    var peerResults = new List<decimal>();
                    foreach (var subject in subjects)
                    {
                        if (!subject.Assessments.All(a =>
                            classScoresLookup.ContainsKey((peer, a.AssessmentId)))) break;
                        decimal obtained = 0m;
                        foreach (var a in subject.Assessments)
                            obtained += classScoresLookup[(peer, a.AssessmentId)] /
                                a.MaximumScore * a.WeightPercentage;
                        peerResults.Add(obtained * 100m / firstHalfWeight);
                    }
                    if (peerResults.Count == subjects.Length)
                        fullyComparablePeers.Add(peerResults.Average());
                }
            }
            decimal? classOverallAverage = fullyComparablePeers.Count > 0
                ? Math.Round(fullyComparablePeers.Average(), 2, MidpointRounding.AwayFromZero) : null;

            var studentName = string.Join(" ", new[] {
                student.FirstName, student.MiddleName, student.LastName
            }.Where(x => !string.IsNullOrWhiteSpace(x)));

            return Results.Ok(new
            {
                studentId = student.Id,
                studentName,
                student.AdmissionNumber,
                student.Status,
                enrollment.ClassGroupId,
                academicSessionId = enrollment.AcademicSessionId,
                enrollment.ClassName,
                enrollment.SessionName,
                enrollment.IsCurrent,
                enrollment.IsActive,
                academicTermId = chosen.Id,
                academicTermName = chosen.Name,
                academicTermSortOrder = chosen.SortOrder,
                termEnds = closingDate,
                closingDateRevision = (Guid?)closingRow?.Id,
                teacherComment,
                teacherRevision = (Guid?)commentRow?.Id,
                detailsRevision = (Guid?)detailsRow?.Id,
                principalComment,
                principalRevision = (Guid?)principalRow?.Id,
                canEditPrincipalComment,
                gradeBands,
                gradeRevision = (Guid?)gradeRow?.Id,
                schoolOpened = reportDetails?.SchoolOpened,
                present = reportDetails?.Present,
                absent = reportDetails?.Absent,
                ratings = reportDetails?.Ratings,
                canConfigureGradeScale = currentUser.HasPermission("academics.configure"),
                canEditComment,
                historyUnconfirmed,
                nextTermBegins = terms.FirstOrDefault(x => x.SortOrder > chosen.SortOrder)?.ResumeDate ??
                    terms.FirstOrDefault(x => x.SortOrder > chosen.SortOrder)?.StartDate,
                previousTermId = terms.LastOrDefault(x => x.SortOrder < chosen.SortOrder)?.Id,
                terms = termOptions,
                subjects,
                totalSubjects = subjects.Length,
                subjectsWithMarksComplete = subjects.Count(x => x.MarksComplete),
                totalRecordedMarks = subjects.Sum(x => x.RecordedScores),
                totalMissingMarks = subjects.Sum(x => x.MissingScores),
                hasUnresolvedElectives,
                parallelGroups,
                canManageSubjectChoices = currentUser.HasPermission("academics.configure"),
                canCorrectScores = currentUser.HasPermission("students.update") ||
                    currentUser.HasPermission("teacher.subjects.read"),
                voidedMarks = voidedMarks.Select(x => new {
                    x.AcademicAssessmentId, x.RawScore, x.VoidReason, x.VoidedAtUtc,
                    assessmentTitle = assessmentRows.First(a => a.Id == x.AcademicAssessmentId).Title,
                    subjectName = assessmentRows.First(a => a.Id == x.AcademicAssessmentId).SubjectName
                }).ToArray(),
                overallProjection,
                overallProjectedGrade = ConfiguredGrade(overallProjection),
                classOverallAverage,
                classOverallCount = fullyComparablePeers.Count,
                overallDifferenceFromClass = overallProjection.HasValue && classOverallAverage.HasValue
                    ? Math.Round(overallProjection.Value - classOverallAverage.Value, 2) : (decimal?)null,
                unmatchedRecordedSubjects,
                firstHalfWeight,
                secondHalfWeight,
                finalExamWeight,
                subjectsAtFirstHalfWeight,
                provisionalMidtermReady,
                problems,
                // Draft readiness is NOT approval: no official or guardian publishing.
                canGenerateOfficial = false,
                reportKind = provisionalMidtermReady ? "ProvisionalMidtermDraft" : "TermToDateDraft"
            });
        }).RequireAuthorization();
    }

    private static async Task<IResult> GetClassRosterAsync(Guid classId, Guid academicTermId, string rosterKind,
        SchoolPlatformDbContext db, ITenantContext tenant, ICurrentUserContext user, CancellationToken ct)
    {
        if (!user.HasPermission("students.read")) return Results.Forbid();
        var tid = tenant.TenantId;
        if (!await db.ClassGroups.AnyAsync(x => x.TenantId == tid && x.Id == classId, ct)) return Results.NotFound();
        var term = await db.AcademicTerms.AsNoTracking().SingleOrDefaultAsync(x => x.TenantId == tid && x.Id == academicTermId && x.IsActive, ct);
        if (term is null) return Results.NotFound();
        var query = db.StudentEnrollments.AsNoTracking().Where(x => x.TenantId == tid && x.Student.TenantId == tid &&
            x.AcademicSessionId == term.AcademicSessionId);
        if (rosterKind == "active")
            query = query.Where(x => x.Student.IsActive && x.Student.Status.Trim().ToLower() == "active");
        else if (rosterKind == "ranking")
            query = query.Where(x => (x.Student.IsActive && x.Student.Status.Trim().ToLower() == "active") ||
                x.Student.Status.Trim().ToLower() == "suspended");
        var enrollments = await query.OrderBy(x => x.Student.LastName).ThenBy(x => x.Student.FirstName)
            .ThenBy(x => x.Student.AdmissionNumber).Select(x => new { x.StudentId, x.ClassGroupId, x.EnrollmentDate, x.IsActive }).ToListAsync(ct);
        var archivedPlacements = await SubjectOfferingHistory.ResolvePlacementsAsync(db, tid,
            enrollments.Select(x => x.StudentId).Distinct().ToArray(), term.AcademicSessionId, term.EndDate, ct);
        var ids = new List<Guid>();
        foreach (var row in enrollments)
        {
            var archived = archivedPlacements.GetValueOrDefault(row.StudentId);
            if (archived?.ClassId == classId || (archived is null && row.ClassGroupId == classId && row.EnrollmentDate <= term.EndDate && row.IsActive))
                ids.Add(row.StudentId);
        }
        return Results.Ok(ids.Distinct().ToArray());
    }

    private const string ClosingDateAction = "report.closing_date.configured";
    private sealed record ClosingDateInput(DateOnly Date, bool? CheckRevision, Guid? ExpectedRevision);
    private const string GradeScaleAction = "report.grade_scale.configured";
    private sealed record GradeBand(decimal Minimum, string Grade, string Description);
    // School-supplied scale: 45 belongs to D7, so E8 is 40 to below 45.
    private static readonly GradeBand[] AntiochDefaultGradeBands = [
        new(75m, "A1", "Excellent"), new(70m, "B2", "Very good"), new(65m, "B3", "Good"),
        new(60m, "C4", "Credit"), new(55m, "C5", "Credit"), new(50m, "C6", "Credit"),
        new(45m, "D7", "Pass"), new(40m, "E8", "Fail"), new(0m, "F9", "Fail")];
    private sealed record GradeScaleInput(GradeBand[]? Bands, bool? CheckRevision, Guid? ExpectedRevision);
    private static readonly HashSet<string> RatingKeys = ["Punctuality", "Neatness", "Politeness", "Honesty", "Cooperation with others",
        "Leadership", "Helping others", "Emotional stability", "Health", "Attitude to school work", "Attentiveness", "Perseverance",
        "Speaking/writing", "Relationship with teachers", "Handling tools", "Games", "Sports", "Drawing & painting", "Musical skills", "Verbal fluency"];
    private sealed record ReportRevision(Guid Id, DateTime CreatedAtUtc);
    private sealed record CommentInput(string? Comment, ReportDetails? Details, string? PrincipalComment,
        bool? CheckRevision, Guid? ExpectedTeacherRevision, Guid? ExpectedDetailsRevision, Guid? ExpectedPrincipalRevision);
    private sealed record ReportDetails(int? SchoolOpened, int? Present, int? Absent, Dictionary<string, int>? Ratings);

    private sealed record ReportSubject(Guid Id, string Name);
    private sealed record ReportAssessment(
        Guid Id, Guid SubjectId, string SubjectName, string Title, string Type,
        decimal MaximumScore, decimal WeightPercentage);
    private sealed record ReportAssessmentMark(
        Guid AssessmentId, string Title, string Type, decimal MaximumScore,
        decimal WeightPercentage, decimal? RawScore, decimal? WeightedContribution);
    private sealed record ReportSubjectResult(
        Guid SubjectId, string SubjectName, int RecordedScores, int MissingScores,
        decimal ConfiguredWeight, decimal TotalWeightedScore, bool MarksComplete,
        IReadOnlyCollection<ReportAssessmentMark> Assessments,
        decimal? ProjectedPercentage, string? ProjectedGrade,
        decimal? ClassAverage, int ClassAverageCount, decimal? DifferenceFromClassAverage,
        string Advice);
}
