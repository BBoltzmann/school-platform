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
    ITemporaryPasswordResetAccess temporaryAccess) : IPasswordRecoveryService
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
            && x.UsedAtUtc == null && x.CreatedAtUtc > now.AddMinutes(-1), cancellationToken)) return;

        var rawToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var reset = new PasswordResetToken(identity.User.Id, identity.TenantId, Hash(rawToken), now.AddMinutes(30));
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
                x => x.TokenHash == hash && x.UsedAtUtc == null && x.ExpiresAtUtc > now, cancellationToken);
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
        catch (Exception exception) when (exception is PostgresException { SqlState: "40001" or "40P01" }
            || exception.InnerException is PostgresException { SqlState: "40001" or "40P01" })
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
            where reset.TokenHash == hash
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
        catch (Exception exception) when (exception is PostgresException { SqlState: "40001" or "40P01" }
            || exception.InnerException is PostgresException { SqlState: "40001" or "40P01" })
        {
            await transaction.RollbackAsync(cancellationToken);
            return null;
        }
    }

    // School-scoped one-time-code recovery used by the staff portal. The code is
    // emailed to the staff member's own mailbox and entered in the staff reset form.
    // It is never a deployment-wide operator credential.
    public async Task RequestOneTimeCodeAsync(ForgotPasswordRequest request, CancellationToken cancellationToken = default)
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
        if (identity is null) return;

        var now = clock.GetUtcNow().UtcDateTime;
        // Bound mail volume for a known user without affecting the public response.
        if (await database.PasswordResetTokens.AnyAsync(x => x.UserId == identity.User.Id
            && x.UsedAtUtc == null && x.CreatedAtUtc > now.AddMinutes(-1), cancellationToken)) return;

        var rawCode = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var reset = new PasswordResetToken(identity.User.Id, identity.TenantId, Hash(rawCode), now.AddMinutes(30));
        database.PasswordResetTokens.Add(reset);
        await database.SaveChangesAsync(cancellationToken);
        try
        {
            await emailSender.SendOneTimeCodeAsync(identity.User.Email, rawCode, identity.SchoolName, cancellationToken);
        }
        catch
        {
            // A failed delivery must not leave a usable code or block the next attempt.
            await database.PasswordResetTokens.Where(x => x.Id == reset.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.UsedAtUtc, now), CancellationToken.None);
            throw;
        }
    }

    public async Task<string?> ResetWithOneTimeCodeAsync(OneTimeCodeResetRequest request, CancellationToken cancellationToken = default)
    {
        var code = request.Code?.Trim().ToUpperInvariant();
        if (!PasswordPolicy.IsValid(request.NewPassword)
            || code is not { Length: 64 }
            || !code.All(char.IsAsciiHexDigit)
            || !AuthInput.EmailIsValid(request.Email)
            || !AuthInput.SlugIsValid(request.TenantSlug?.Trim().ToLowerInvariant())) return null;
        var email = request.Email.Trim().ToLowerInvariant();
        var slug = request.TenantSlug!.Trim().ToLowerInvariant();
        var hash = Hash(code);
        var now = clock.GetUtcNow().UtcDateTime;
        await using var transaction = await database.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
        try
        {
            var token = await database.PasswordResetTokens.AsNoTracking().SingleOrDefaultAsync(
                x => x.TokenHash == hash && x.UsedAtUtc == null && x.ExpiresAtUtc > now, cancellationToken);
            if (token is null) return null;
            var user = await database.Users.SingleOrDefaultAsync(x => x.Id == token.UserId && x.IsActive && x.Email == email, cancellationToken);
            var slugMatch = await (from tenant in database.Tenants
                join membership in database.TenantMemberships on tenant.Id equals membership.TenantId
                where tenant.Id == token.TenantId && tenant.Slug == slug && tenant.IsActive
                    && membership.IsActive && membership.UserId == token.UserId
                select tenant.Slug).SingleOrDefaultAsync(cancellationToken);
            if (user is null || slugMatch is null) return null;

            await ChangePasswordAsync(user, request.NewPassword, now, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return slugMatch;
        }
        catch (Exception exception) when (exception is PostgresException { SqlState: "40001" or "40P01" }
            || exception.InnerException is PostgresException { SqlState: "40001" or "40P01" })
        {
            await transaction.RollbackAsync(cancellationToken);
            return null;
        }
    }

    private async Task ChangePasswordAsync(User user, string password, DateTime now, CancellationToken cancellationToken)
    {
        // Shared by email/token and temporary recovery: consume outstanding tokens,
        // use the existing domain method to rotate SecurityStamp, and save atomically.
        await PasswordChangeOperations.ChangeAsync(
            database, passwordHasher, user, password, now, cancellationToken);
    }

    private static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
}
