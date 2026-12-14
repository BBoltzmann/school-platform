using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Application.Profile;
using SchoolPlatform.Domain.Audit;
using SchoolPlatform.Domain.Identity;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Infrastructure.Profile;

/// <summary>
/// Self-service personal profile. Shared by every staff role and always
/// targets the authenticated user. Only personal first/last name is mutable
/// here; tenant-mandatory configuration is deliberately out of scope.
/// </summary>
public sealed class SelfProfileService(
    SchoolPlatformDbContext database,
    ICurrentUserContext currentUser,
    ITenantContext tenantContext) : ISelfProfileService
{
    public async Task<SelfProfileView?> GetAsync(CancellationToken cancellationToken = default)
    {
        var user = await database.Users.SingleOrDefaultAsync(
            x => x.Id == currentUser.UserId, cancellationToken);
        if (user is null)
            return null;

        return new SelfProfileView(
            user.Id.ToString(),
            user.Email,
            user.FirstName,
            user.LastName,
            currentUser.Roles.ToArray());
    }

    public async Task<SelfProfileResult> UpdateAsync(
        SelfProfileRequest request,
        CancellationToken cancellationToken = default)
    {
        var user = await database.Users.SingleOrDefaultAsync(
            x => x.Id == currentUser.UserId, cancellationToken);
        if (user is null)
            return new(SelfProfileResult.NotFound,
                "This account could not be found.");

        if (string.IsNullOrWhiteSpace(request.FirstName) || string.IsNullOrWhiteSpace(request.LastName))
            return new(SelfProfileResult.Invalid,
                "Enter both a first name and a last name.");

        try
        {
            user.UpdatePersonalDetails(request.FirstName, request.LastName);
        }
        catch (ArgumentException)
        {
            // The name rules live on the aggregate; the shape of the error is
            // deliberately not leaked beyond "invalid".
            return new(SelfProfileResult.Invalid,
                "Enter a valid first and last name (100 characters or fewer).");
        }

        await database.AuditLogs.AddAsync(new AuditLog(
            tenantContext.TenantId,
            currentUser.UserId,
            "auth.profile.updated",
            nameof(User),
            currentUser.UserId,
            newValuesJson: "{\"personalDetailsUpdated\":true}"), cancellationToken);
        await database.SaveChangesAsync(cancellationToken);

        return new(SelfProfileResult.Updated,
            "Your profile has been updated.");
    }
}
