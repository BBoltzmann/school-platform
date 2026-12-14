using System.Data;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Npgsql;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Email;
using SchoolPlatform.Domain.Identity;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Infrastructure.Authentication;

public sealed class PasswordRecoveryService(
    SchoolPlatformDbContext database,
    IPasswordHasher<User> passwordHasher,
    IEmailSender emailSender,
    IConfiguration configuration,
    TimeProvider clock,
    ITemporaryPasswordResetAccess temporaryAccess,
    IOneTimeCodeProtection oneTimeCodeProtection) : IPasswordRecoveryService
{
    public async Task RequestAsync(ForgotPasswordRequest request, CancellationToken cancellationToken = default)
    {
        var email = request.Email.Trim().ToLowerInvariant();
        var slug = request.TenantSlug.Trim().ToLowerInvariant();
        var identity = await (
            from user in database.Users
            join membership in database.TenantMemberships on user.Id equals membership.UserId
            join tenant in database.Tenants on membership.TenantId equals tenant.Id
            where user.Email == email && user.IsActive && membership.IsActive
                && tenant.Slug == slug && tenant.IsActive && user.PasswordHash != null
            select new { User = user, TenantId = tenant.Id }
        ).SingleOrDefaultAsync(cancellationToken);
        if (identity is null) return;

        // Trusted configuration only: never construct links from request Host/Origin headers.
        if (!Uri.TryCreate(configuration["PASSWORD_RESET_BASE_URL"], UriKind.Absolute, out var baseUrl)
            || (baseUrl.Scheme != "https" && !(baseUrl.Scheme == "http" && baseUrl.IsLoopback))
            || baseUrl.AbsolutePath != "/" || !string.IsNullOrEmpty(baseUrl.Query)
            || !string.IsNullOrEmpty(baseUrl.Fragment) || !string.IsNullOrEmpty(baseUrl.UserInfo))
            throw new InvalidOperationException("Password recovery URL configuration is missing or invalid.");

        var now = clock.GetUtcNow().UtcDateTime;
        // Bound mail volume for a known user without affecting the public response.
        if (await database.PasswordResetTokens.AnyAsync(x => x.UserId == identity.User.Id
            && x.Purpose == PasswordResetPurposes.ResetLink && x.UsedAtUtc == null && x.CreatedAtUtc > now.AddMinutes(-1), cancellationToken)) return;

        var rawToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var reset = new PasswordResetToken(identity.User.Id, identity.TenantId, Hash(rawToken), now.AddMinutes(30), createdAtUtc: now);
        database.PasswordResetTokens.Add(reset);
        await database.SaveChangesAsync(cancellationToken);
        try
        {
            await emailSender.SendPasswordResetAsync(identity.User.Email,
                new Uri(baseUrl, $"reset-password?token={rawToken}"), cancellationToken);
        }
        catch
        {
            // A failed delivery must not leave a usable token or block the next attempt.
            await database.PasswordResetTokens.Where(x => x.Id == reset.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.UsedAtUtc, now), CancellationToken.None);
            throw;
        }
    }

    public async Task<string?> ResetAsync(ResetPasswordRequest request, CancellationToken cancellationToken = default)
    {
        if (!PasswordPolicy.IsValid(request.NewPassword) || request.Token is not { Length: 64 }
            || !request.Token.All(char.IsAsciiHexDigit)) return null;
        var hash = Hash(request.Token);
        var now = clock.GetUtcNow().UtcDateTime;
        await using var transaction = await database.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
        try
        {
            var token = await database.PasswordResetTokens.AsNoTracking().SingleOrDefaultAsync(
                x => x.TokenHash == hash && x.Purpose == PasswordResetPurposes.ResetLink && x.UsedAtUtc == null && x.ExpiresAtUtc > now, cancellationToken);
            if (token is null) return null;
            var user = await database.Users.SingleOrDefaultAsync(x => x.Id == token.UserId && x.IsActive, cancellationToken);
            var slug = await (from tenant in database.Tenants
                join membership in database.TenantMemberships on tenant.Id equals membership.TenantId
                where tenant.Id == token.TenantId && tenant.IsActive && membership.IsActive && membership.UserId == token.UserId
                select tenant.Slug).SingleOrDefaultAsync(cancellationToken);
            if (user is null || slug is null) return null;

            await ChangePasswordAsync(user, request.NewPassword, now, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return slug;
        }
        catch (Exception exception) when (IsSerializableAbort(exception))
        {
            await transaction.RollbackAsync(cancellationToken);
            return null;
        }
    }

    public async Task<SetupInvitationContext?> GetSetupInvitationAsync(string token, CancellationToken cancellationToken = default)
    {
        if (token is not { Length: 64 } || !token.All(char.IsAsciiHexDigit)) return null;
        var now = clock.GetUtcNow().UtcDateTime;
        var hash = Hash(token);
        var invitation = await (from reset in database.PasswordResetTokens.AsNoTracking()
            join user in database.Users.AsNoTracking() on reset.UserId equals user.Id
            join tenant in database.Tenants.AsNoTracking() on reset.TenantId equals tenant.Id
            where reset.TokenHash == hash && reset.Purpose == PasswordResetPurposes.ResetLink
            select new { reset, user, tenant }).SingleOrDefaultAsync(cancellationToken);
        if (invitation is null) return null;
        var status = invitation.reset.UsedAtUtc is not null
            ? "used"
            : invitation.reset.ExpiresAtUtc <= now || !invitation.user.IsActive || !invitation.tenant.IsActive
                ? "expired"
                : "valid";
        return new(invitation.tenant.Name, invitation.tenant.Slug, invitation.user.Email, invitation.reset.ExpiresAtUtc, status);
    }

    // TEMPORARY: the recovery code is a privileged, deployment-wide credential.
    // No account lookup or mutation is allowed until the server-side code is verified.
    public async Task<string?> DirectResetAsync(DirectPasswordResetRequest request, CancellationToken cancellationToken = default)
    {
        if (!temporaryAccess.Verify(request.RecoveryCode) || !PasswordPolicy.IsValid(request.NewPassword)
            || !AuthInput.EmailIsValid(request.Email)
            || !AuthInput.SlugIsValid(request.TenantSlug?.Trim().ToLowerInvariant())) return null;
        var email = request.Email.Trim().ToLowerInvariant();
        var slug = request.TenantSlug!.Trim().ToLowerInvariant();
        await using var transaction = await database.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
        try
        {
            var user = await (from candidate in database.Users
                join membership in database.TenantMemberships on candidate.Id equals membership.UserId
                join tenant in database.Tenants on membership.TenantId equals tenant.Id
                where candidate.Email == email && candidate.IsActive && membership.IsActive
                    && tenant.Slug == slug && tenant.IsActive
                select candidate).SingleOrDefaultAsync(cancellationToken);
            if (user is null) return null;
            await ChangePasswordAsync(user, request.NewPassword, clock.GetUtcNow().UtcDateTime, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return slug;
        }
        catch (Exception exception) when (IsSerializableAbort(exception))
        {
            await transaction.RollbackAsync(cancellationToken);
            return null;
        }
    }

    // School-scoped one-time-code recovery used by the staff portal. The code is
    // a short, cryptographically generated numeric value emailed to the staff
    // member's own mailbox and entered in the staff reset form. Only the keyed
    // hash is stored, scoped to that school and this reset purpose. It is never
    // an operator credential, and it is never logged, returned, or stored raw.
    public async Task RequestOneTimeCodeAsync(ForgotPasswordRequest request, CancellationToken cancellationToken = default)
    {
        // Public entrypoint: the outcome is deliberately collapsed so callers cannot
        // distinguish "not eligible" from "sent" (enumeration-safe). Delivery failure
        // is likewise unexpected from the caller's perspective and is recorded as not sent.
        await IssueOneTimeCodeAsync(request, cancellationToken);
    }

    public async Task<OneTimeCodeIssueOutcome> RequestStaffOneTimeCodeAsync(ForgotPasswordRequest request, CancellationToken cancellationToken = default)
    {
        // Administrator-initiated issuance: the caller already owns the tenant scope
        // and this staff member's status, so the outcome is returned to let the
        // administrator act on it (e.g. retry after a short wait). Only the outcome
        // enum is returned — never codes, tokens, or other secrets.
        return await IssueOneTimeCodeAsync(request, cancellationToken);
    }

    private async Task<OneTimeCodeIssueOutcome> IssueOneTimeCodeAsync(ForgotPasswordRequest request, CancellationToken cancellationToken)
    {
        var email = request.Email.Trim().ToLowerInvariant();
        var slug = request.TenantSlug.Trim().ToLowerInvariant();
        var identity = await (
            from user in database.Users
            join membership in database.TenantMemberships on user.Id equals membership.UserId
            join tenant in database.Tenants on membership.TenantId equals tenant.Id
            where user.Email == email && user.IsActive && membership.IsActive
                && tenant.Slug == slug && tenant.IsActive && user.PasswordHash != null
            select new { User = user, TenantId = tenant.Id, SchoolName = tenant.Name }
        ).SingleOrDefaultAsync(cancellationToken);
        if (identity is null) return OneTimeCodeIssueOutcome.NotEligible;

        // Fail closed: without keyed storage no code is issued and nothing is sent.
        if (!oneTimeCodeProtection.IsConfigured) return OneTimeCodeIssueOutcome.Unavailable;

        var now = clock.GetUtcNow().UtcDateTime;

        // Persistent, cross-replica, cross-restart resend limits: one live code at
        // most per 60-second resend cooldown and at most 10 issued codes per school per hour.
        // The response is unchanged regardless of which limit fired.
        if (await database.PasswordResetTokens.AnyAsync(x => x.UserId == identity.User.Id
                && x.Purpose == PasswordResetPurposes.OneTimeCode && x.UsedAtUtc == null
                && x.CreatedAtUtc > now.AddSeconds(-OneTimeCodeProtection.ResendCooldownSeconds), cancellationToken))
            return OneTimeCodeIssueOutcome.CooldownOrRateLimited;
        if (await database.PasswordResetTokens.CountAsync(x => x.UserId == identity.User.Id
                && x.Purpose == PasswordResetPurposes.OneTimeCode && x.CreatedAtUtc > now.AddHours(-1), cancellationToken)
            >= OneTimeCodeProtection.MaxSendsPerHour)
            return OneTimeCodeIssueOutcome.CooldownOrRateLimited;

        var rawCode = RandomNumberGenerator.GetInt32(100_000, 1_000_000).ToString("D6");
        var hash = oneTimeCodeProtection.Protect(rawCode);
        var reset = new PasswordResetToken(identity.User.Id, identity.TenantId, hash,
            now.AddMinutes(OneTimeCodeProtection.ExpiryMinutes), PasswordResetPurposes.OneTimeCode, now);

        // At most one live staff code: retire every other pending one so an older
        // emailed code cannot be used after a fresh request.
        await database.PasswordResetTokens
            .Where(x => x.UserId == identity.User.Id && x.Purpose == PasswordResetPurposes.OneTimeCode && x.UsedAtUtc == null)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.UsedAtUtc, now).SetProperty(x => x.UpdatedAtUtc, now), cancellationToken);

        database.PasswordResetTokens.Add(reset);
        await database.SaveChangesAsync(cancellationToken);
        try
        {
            await emailSender.SendOneTimeCodeAsync(identity.User.Email, rawCode, identity.SchoolName, cancellationToken);
            return OneTimeCodeIssueOutcome.Sent;
        }
        catch
        {
            // A failed delivery must not leave a usable code or block the next attempt.
            await database.PasswordResetTokens.Where(x => x.Id == reset.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.UsedAtUtc, now).SetProperty(x => x.UpdatedAtUtc, now), CancellationToken.None);
            return OneTimeCodeIssueOutcome.Unavailable;
        }
    }

    public async Task<string?> ResetWithOneTimeCodeAsync(OneTimeCodeResetRequest request, CancellationToken cancellationToken = default)
    {
        var code = request.Code?.Trim();
        if (!PasswordPolicy.IsValid(request.NewPassword)
            || code is not { Length: OneTimeCodeProtection.CodeDigits }
            || !code.All(char.IsAsciiDigit)
            || !AuthInput.EmailIsValid(request.Email)
            || !AuthInput.SlugIsValid(request.TenantSlug?.Trim().ToLowerInvariant())) return null;
        if (!oneTimeCodeProtection.IsConfigured) return null;

        var email = request.Email.Trim().ToLowerInvariant();
        var slug = request.TenantSlug!.Trim().ToLowerInvariant();
        var now = clock.GetUtcNow().UtcDateTime;

        // Bounded retry on serializable aborts so concurrent submissions cannot
        // bypass the attempt limit: each retry re-reads the token, so wrong-code
        // attempts accumulate across racing requests instead of being lost.
        // A single request is allowed several attempts because a racing
        // request can win the transaction between this request's read and write;
        // the limit itself remains the hard stop.
        for (var attempt = 0; attempt < 10; attempt++)
        {
            await using var transaction = await database.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
            try
            {
                var identity = await (
                    from user in database.Users
                    join membership in database.TenantMemberships on user.Id equals membership.UserId
                    join tenant in database.Tenants on membership.TenantId equals tenant.Id
                    where user.Email == email && user.IsActive && membership.IsActive
                        && tenant.Slug == slug && tenant.IsActive
                    select new { User = user, TenantId = tenant.Id, Slug = tenant.Slug }
                ).SingleOrDefaultAsync(cancellationToken);
                if (identity is null) return null;

                // The single live staff one-time code (earliest creation is always
                // retired when a newer one is issued; this is a belt-and-braces read).
                var userId = identity.User.Id;
                var token = await database.PasswordResetTokens
                    .Where(x => x.UserId == userId && x.Purpose == PasswordResetPurposes.OneTimeCode && x.UsedAtUtc == null)
                    .OrderByDescending(x => x.CreatedAtUtc)
                    .FirstOrDefaultAsync(cancellationToken);
                if (token is null) return null;
                if (token.ExpiresAtUtc <= now) return null; // expired: dead, no attempts consumed

                if (!oneTimeCodeProtection.Verify(code, token.TokenHash))
                {
                    // A wrong code burns a verification attempt, and the attempts are
                    // persisted inside this transaction (across replicas and restarts).
                    token.IncrementAttempts(now);
                    if (token.Attempts >= OneTimeCodeProtection.MaxAttempts) token.MarkUsed(now);
                    await database.SaveChangesAsync(cancellationToken);
                    await transaction.CommitAsync(cancellationToken);
                    return null;
                }

                token.MarkUsed(now);
                await ChangePasswordAsync(identity.User, request.NewPassword, now, cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                return identity.Slug;
            }
            catch (Exception exception) when (IsSerializableAbort(exception))
            {
                await transaction.RollbackAsync(cancellationToken);
                // Rollback restores PostgreSQL, not EF identity resolution. Discard
                // aborted token/user mutations before reading the next snapshot.
                database.ChangeTracker.Clear();
                if (attempt == 9) return null;
            }
        }

        return null;
    }

    private async Task ChangePasswordAsync(User user, string password, DateTime now, CancellationToken cancellationToken)
    {
        // Shared by email/token and temporary recovery: consume outstanding tokens,
        // use the existing domain method to rotate SecurityStamp, and save atomically.
        await PasswordChangeOperations.ChangeAsync(
            database, passwordHasher, user, password, now, cancellationToken);
    }

    private static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    /// <summary>
    /// Walks the full inner-exception chain and matches a serialization
    /// failure anywhere along it. The relational layer wraps the Npgsql
    /// exception in EF's relational exception types, so a single-level
    /// pattern would miss it.
    /// </summary>
    private static bool IsSerializableAbort(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is PostgresException { SqlState: "40001" or "40P01" })
                return true;
        }
        return false;
    }
}
