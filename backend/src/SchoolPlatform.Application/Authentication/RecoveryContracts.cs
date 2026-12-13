namespace SchoolPlatform.Application.Authentication;

public sealed record ForgotPasswordRequest(string Email, string TenantSlug);
public sealed record ResetPasswordRequest(string Token, string NewPassword);
public sealed record SetupInvitationContext(string SchoolName, string SchoolSlug, string Email, DateTime ExpiresAtUtc, string Status);

// School-scoped one-time-code reset: the code is emailed to the staff member's
// own mailbox and entered in the staff reset form. It is never an operator-shared secret.
public sealed record OneTimeCodeResetRequest(string Email, string TenantSlug, string Code, string NewPassword);

public sealed record DirectPasswordResetRequest(string Email, string TenantSlug, string RecoveryCode, string NewPassword);

/// <summary>
/// Outcome of issuing a staff one-time code. Returned to the administrator-initiated
/// recovery flow so it can act on the result; only the enum is ever returned — never
/// codes, tokens, or other secrets.
/// </summary>
public enum OneTimeCodeIssueOutcome
{
    Sent,
    CooldownOrRateLimited,
    NotEligible,
    Unavailable
}

public interface ITemporaryPasswordResetAccess
{
    bool Enabled { get; }
    bool Verify(string? submitted);
}

public interface IPasswordRecoveryService
{
    Task<string?> DirectResetAsync(DirectPasswordResetRequest request, CancellationToken cancellationToken = default);
    Task RequestAsync(ForgotPasswordRequest request, CancellationToken cancellationToken = default);
    Task<string?> ResetAsync(ResetPasswordRequest request, CancellationToken cancellationToken = default);
    Task<SetupInvitationContext?> GetSetupInvitationAsync(string token, CancellationToken cancellationToken = default);
    Task RequestOneTimeCodeAsync(ForgotPasswordRequest request, CancellationToken cancellationToken = default);
    Task<OneTimeCodeIssueOutcome> RequestStaffOneTimeCodeAsync(ForgotPasswordRequest request, CancellationToken cancellationToken = default);
    Task<string?> ResetWithOneTimeCodeAsync(OneTimeCodeResetRequest request, CancellationToken cancellationToken = default);
}

public static class PasswordPolicy
{
    public const string Description = "Use 12–128 characters, including a letter and a number.";
    public static bool IsValid(string? password) => password is { Length: >= 12 and <= 128 }
        && password.Any(char.IsAsciiLetter) && password.Any(char.IsAsciiDigit);
}
