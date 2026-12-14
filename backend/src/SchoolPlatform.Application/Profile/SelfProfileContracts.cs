namespace SchoolPlatform.Application.Profile;

/// <summary>
/// Self-service personal profile update. There is deliberately no staff/user
/// identifier in the request: the endpoint always targets the currently
/// authenticated user, so it can never change another account.
/// </summary>
public sealed record SelfProfileRequest(string FirstName, string LastName);

/// <summary>
/// Read-only personal profile view for the currently authenticated user.
/// Only personal data is exposed — roles and permissions come from the caller's
/// own session context and no other tenant-mandatory configuration is shown.
/// </summary>
public sealed record SelfProfileView(
    string UserId,
    string Email,
    string FirstName,
    string LastName,
    IReadOnlyCollection<string> Roles);

/// <summary>
/// Outcome of a self-service personal profile update. The result never carries
/// credentials — only a status and a safe message.
/// </summary>
public sealed record SelfProfileResult(string Status, string Message)
{
    public const string Updated = "updated";
    public const string Invalid = "invalid";
    public const string NotFound = "not_found";
    public const string Unavailable = "unavailable";
}

public interface ISelfProfileService
{
    /// <summary>
    /// Returns the personal profile of the currently authenticated user, or
    /// null when the account cannot be resolved.
    /// </summary>
    Task<SelfProfileView?> GetAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Updates the personal first/last name of the currently authenticated user.
    /// Tenant-mandatory configuration (roles, permissions, school settings) is
    /// never accepted here.
    /// </summary>
    Task<SelfProfileResult> UpdateAsync(
        SelfProfileRequest request,
        CancellationToken cancellationToken = default);
}
