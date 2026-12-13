using SchoolPlatform.Domain.Common;

namespace SchoolPlatform.Domain.Identity;

public static class PasswordResetPurposes
{
    public const string ResetLink = "reset-link";
    public const string OneTimeCode = "one-time-code";

    public static bool IsKnown(string? purpose) => purpose is ResetLink or OneTimeCode;
}

public sealed class PasswordResetToken : Entity
{
    private PasswordResetToken() { }

    public PasswordResetToken(Guid userId, Guid tenantId, string tokenHash, DateTime expiresAtUtc,
        string purpose = PasswordResetPurposes.ResetLink, DateTime? createdAtUtc = null)
    {
        if (!PasswordResetPurposes.IsKnown(purpose)) throw new ArgumentException("Unknown password reset purpose.", nameof(purpose));
        UserId = userId;
        TenantId = tenantId;
        TokenHash = tokenHash;
        ExpiresAtUtc = expiresAtUtc;
        Purpose = purpose;
        CreatedAtUtc = createdAtUtc ?? DateTime.UtcNow;
    }

    public Guid UserId { get; private set; }
    public Guid TenantId { get; private set; }
    public string Purpose { get; private set; } = PasswordResetPurposes.ResetLink;
    public string TokenHash { get; private set; } = string.Empty;
    public DateTime ExpiresAtUtc { get; private set; }
    public DateTime? UsedAtUtc { get; private set; }
    public int Attempts { get; private set; }

    public void IncrementAttempts(DateTime now)
    {
        Attempts++;
        UpdatedAtUtc = now;
    }

    public void MarkUsed(DateTime now)
    {
        UsedAtUtc ??= now;
        UpdatedAtUtc = now;
    }
}
