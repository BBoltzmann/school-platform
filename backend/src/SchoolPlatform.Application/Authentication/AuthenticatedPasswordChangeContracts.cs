namespace SchoolPlatform.Application.Authentication;

public sealed record AuthenticatedPasswordChangeRequest(
    string CurrentPassword,
    string NewPassword,
    string ConfirmPassword);

/// <summary>
/// Outcome of an authenticated self-service password change. The result never
/// carries passwords or credentials — only a status and a safe message.
/// </summary>
public sealed record AuthenticatedPasswordChangeResult(string Status, string Message)
{
    public const string Changed = "changed";
    public const string InvalidNewPassword = "invalid_new_password";
    public const string Mismatch = "mismatch";
    public const string SameAsCurrent = "same_as_current";
    public const string IncorrectCurrentPassword = "incorrect_current_password";
    public const string Unavailable = "unavailable";
}

public interface IAuthenticatedPasswordChangeService
{
    /// <summary>
    /// Changes the password for the currently authenticated user, after
    /// verifying the current password. Sessions are revoked by security-stamp
    /// rotation and outstanding recovery tokens are consumed. The result never
    /// carries the current or new password.
    /// </summary>
    Task<AuthenticatedPasswordChangeResult> ChangeAsync(
        AuthenticatedPasswordChangeRequest request,
        CancellationToken cancellationToken = default);
}
