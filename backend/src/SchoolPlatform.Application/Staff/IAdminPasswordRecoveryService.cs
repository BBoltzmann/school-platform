namespace SchoolPlatform.Application.Staff;

/// <summary>
/// Administrator-initiated password recovery for a staff member. The result
/// deliberately never carries a password, code, token, or other secret; it can
/// only report what happened so the administrator can act on it.
/// </summary>
public sealed record AdminPasswordRecoveryResult(
    string Status,
    string Message,
    string? Warning = null)
{
    public const string Sent = "sent";
    public const string CooldownOrRateLimited = "cooldown";
    public const string NotEligible = "not_eligible";
    public const string Unavailable = "unavailable";
}

public interface IAdminPasswordRecoveryService
{
    /// <summary>
    /// Sends staff recovery instructions (a one-time code by email) for a staff
    /// member in the administrator's school. Tenant-scoped: a staff member from
    /// another school cannot be found and never acts as an oracle.
    /// </summary>
    Task<AdminPasswordRecoveryResult> SendRecoveryInstructionsAsync(
        Guid staffId,
        CancellationToken cancellationToken = default);
}
