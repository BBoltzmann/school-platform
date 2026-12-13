using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Domain.Audit;
using SchoolPlatform.Domain.Identity;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Infrastructure.Authentication;

/// <summary>
/// Authenticated self-service password change shared by every staff role. The
/// change path reuses PasswordChangeOperations so password hashing, recovery-token
/// revocation and security-stamp rotation are identical to the reset paths.
/// </summary>
public sealed class AuthenticatedPasswordChangeService(
    SchoolPlatformDbContext database,
    IPasswordHasher<User> passwordHasher,
    ICurrentUserContext currentUser,
    ITenantContext tenantContext,
    TimeProvider clock) : IAuthenticatedPasswordChangeService
{
    public async Task<AuthenticatedPasswordChangeResult> ChangeAsync(
        AuthenticatedPasswordChangeRequest request,
        CancellationToken cancellationToken = default)
    {
        var user = await database.Users.SingleOrDefaultAsync(
            x => x.Id == currentUser.UserId, cancellationToken);
        if (user is null)
            return new(AuthenticatedPasswordChangeResult.Unavailable,
                "The authentication service is unavailable. Please try again later.");

        if (!user.IsActive || string.IsNullOrWhiteSpace(user.PasswordHash))
            return new(AuthenticatedPasswordChangeResult.Unavailable,
                "This account is not active or has no credential. Use the staff reset page instead.");

        if (string.IsNullOrWhiteSpace(request.CurrentPassword))
            return new(AuthenticatedPasswordChangeResult.IncorrectCurrentPassword,
                "Enter your current password to continue.");

        // Verify against the stored hash before anything else happens. A
        // failure here is the same shape as a wrong login: no detail is leaked.
        var verification = passwordHasher.VerifyHashedPassword(
            user, user.PasswordHash!, request.CurrentPassword);
        if (verification != PasswordVerificationResult.Success)
            return new(AuthenticatedPasswordChangeResult.IncorrectCurrentPassword,
                "The current password is incorrect.");

        if (!PasswordPolicy.IsValid(request.NewPassword))
            return new(AuthenticatedPasswordChangeResult.InvalidNewPassword,
                PasswordPolicy.Description);

        if (!string.Equals(request.NewPassword, request.ConfirmPassword, StringComparison.Ordinal))
            return new(AuthenticatedPasswordChangeResult.Mismatch,
                "The new password and confirmation do not match.");

        if (string.Equals(request.CurrentPassword, request.NewPassword, StringComparison.Ordinal))
            return new(AuthenticatedPasswordChangeResult.SameAsCurrent,
                "Choose a password different from the current one.");

        // The existing shared transition: consume outstanding recovery tokens and
        // rotate SecurityStamp (which revokes active sessions).
        await PasswordChangeOperations.ChangeAsync(
            database, passwordHasher, user, request.NewPassword,
            clock.GetUtcNow().UtcDateTime, cancellationToken);

        await database.AuditLogs.AddAsync(new AuditLog(
            tenantContext.TenantId,
            currentUser.UserId,
            "auth.password.changed",
            nameof(User),
            currentUser.UserId,
            newValuesJson: "{\"sessionRevoked\":true}"), cancellationToken);
        await database.SaveChangesAsync(cancellationToken);

        return new(AuthenticatedPasswordChangeResult.Changed,
            "Your password has been changed. You have been returned to the sign-in screen.");
    }
}
