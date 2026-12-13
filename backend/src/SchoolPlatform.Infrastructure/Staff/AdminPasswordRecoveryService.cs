using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Application.Staff;
using SchoolPlatform.Domain.Audit;
using SchoolPlatform.Domain.Staff;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Infrastructure.Staff;

public sealed class AdminPasswordRecoveryService(
    SchoolPlatformDbContext database,
    ITenantContext tenantContext,
    ICurrentUserContext currentUser,
    IPasswordRecoveryService recovery) : IAdminPasswordRecoveryService
{
    public async Task<AdminPasswordRecoveryResult> SendRecoveryInstructionsAsync(
        Guid staffId,
        CancellationToken cancellationToken = default)
    {
        var tenantId = tenantContext.TenantId;
        var staff = await database.StaffMembers.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == staffId && x.TenantId == tenantId, cancellationToken)
            ?? throw new InvalidOperationException("Staff member was not found.");

        // Pre-checks run before any email is sent. They never reveal codes,
        // tokens, or emails — only a clear, safe status for this tenant's own
        // staff record, which the administrator is authorized to see.
        var rejected = await RejectedAsync(staff, cancellationToken);
        if (rejected is not null)
            return rejected;

        return await RecoveryInstructionsAsync(staff, cancellationToken);

        async Task<AdminPasswordRecoveryResult> RecoveryInstructionsAsync(StaffMember staff, CancellationToken ct)
        {
            var userId = staff.UserId!.Value;
            var user = await database.Users.AsNoTracking()
                .SingleAsync(x => x.Id == userId, ct);
            var registeredEmail = user.Email.Trim().ToLowerInvariant();

            // Tenant-scoped issuance: the code is emailed to the account's
            // registered email by the existing one-time-code flow. Only the
            // enum outcome is read back — never the code itself.
            var recoveryOutcome = await recovery.RequestStaffOneTimeCodeAsync(
                new ForgotPasswordRequest(registeredEmail, tenantContext.TenantSlug), ct);

            var sent = recoveryOutcome == OneTimeCodeIssueOutcome.Sent;
            var outcomeName = sent ? "sent" : OutcomeName(recoveryOutcome);
            var warning = WarningFor(staff.Email, registeredEmail);
            await RecordAuditAsync(tenantId, staffId, sent, outcomeName, ct);

            return recoveryOutcome switch
            {
                OneTimeCodeIssueOutcome.Sent => new(AdminPasswordRecoveryResult.Sent,
                    "Recovery instructions were emailed to the registered email for this staff member. The staff member should enter the six-digit code at the staff reset page.",
                    warning),
                OneTimeCodeIssueOutcome.CooldownOrRateLimited => new(AdminPasswordRecoveryResult.CooldownOrRateLimited,
                    "Recovery instructions were sent recently or the hourly limit was reached. Try again shortly."),
                OneTimeCodeIssueOutcome.NotEligible => new(AdminPasswordRecoveryResult.NotEligible,
                    "Recovery instructions could not be sent right now."),
                _ => new(AdminPasswordRecoveryResult.Unavailable,
                    "Recovery instructions could not be delivered. Check the email provider configuration and try again.",
                    warning),
            };
        }

        async Task<AdminPasswordRecoveryResult?> RejectedAsync(StaffMember staff, CancellationToken ct)
        {
            if (staff.UserId is null)
            {
                var message = staff.IsTeachingStaff
                    ? "This teacher does not have a linked login account yet. Use the teacher portal invitation above to activate one."
                    : "This staff member does not have a linked login account yet.";
                var result = new AdminPasswordRecoveryResult(AdminPasswordRecoveryResult.NotEligible, message);
                await RecordAuditAsync(tenantId, staffId, false, "not_eligible", ct);
                return result;
            }

            var user = await database.Users.AsNoTracking()
                .SingleOrDefaultAsync(x => x.Id == staff.UserId.Value, ct);
            if (user is null)
            {
                var result = new AdminPasswordRecoveryResult(AdminPasswordRecoveryResult.NotEligible,
                    "The linked login account could not be found. Re-check this staff member's record.");
                await RecordAuditAsync(tenantId, staffId, false, "not_eligible", ct);
                return result;
            }

            if (!user.IsActive || user.PasswordHash is null)
            {
                var result = new AdminPasswordRecoveryResult(AdminPasswordRecoveryResult.NotEligible,
                    "This staff member's login is not active or has no credential yet.");
                await RecordAuditAsync(tenantId, staffId, false, "not_eligible", ct);
                return result;
            }

            var registeredEmail = (user.Email ?? string.Empty).Trim().ToLowerInvariant();
            if (!AuthInput.EmailIsValid(registeredEmail))
            {
                var result = new AdminPasswordRecoveryResult(AdminPasswordRecoveryResult.NotEligible,
                    "This staff member has no registered email address on their account.");
                await RecordAuditAsync(tenantId, staffId, false, "not_eligible", ct);
                return result;
            }

            return null;
        }
    }

    private async Task RecordAuditAsync(Guid tenantId, Guid staffId, bool sent, string outcome, CancellationToken cancellationToken)
    {
        // Audit carries the outcome only — never codes, tokens, emails, or passwords.
        var json = sent
            ? "{\"instructionsSent\":true,\"outcome\":\"sent\"}"
            : $"{{\"instructionsSent\":false,\"outcome\":\"{outcome}\"}}";
        await database.AuditLogs.AddAsync(new AuditLog(
            tenantId,
            currentUser.UserId,
            "staff.password.recovery.requested",
            nameof(StaffMember),
            staffId,
            newValuesJson: json));
        await database.SaveChangesAsync(cancellationToken);
    }

    private static string OutcomeName(OneTimeCodeIssueOutcome outcome) => outcome switch
    {
        OneTimeCodeIssueOutcome.Sent => "sent",
        OneTimeCodeIssueOutcome.CooldownOrRateLimited => "cooldown",
        OneTimeCodeIssueOutcome.NotEligible => "not_eligible",
        _ => "unavailable",
    };

    private static string? WarningFor(string? staffEmail, string registeredEmail)
    {
        // The staff record's HR email may not match the registered account email.
        // Sending still goes to the registered email; the administrator is told,
        // so the HR data can be reconciled. Blank staff email is common for
        // non-teaching staff and is not a warning.
        var record = staffEmail?.Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(record) || string.Equals(record, registeredEmail, StringComparison.OrdinalIgnoreCase))
            return null;
        return "The email on the staff record differs from the registered account email; instructions were sent to the registered account email.";
    }
}
