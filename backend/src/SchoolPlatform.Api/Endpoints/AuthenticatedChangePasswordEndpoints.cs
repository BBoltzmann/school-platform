using SchoolPlatform.Api.Security;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Common.Security;

namespace SchoolPlatform.Api.Endpoints;

/// <summary>
/// Self-service authenticated password change shared by every staff role. There
/// is deliberately no staff/user identifier in the request: the endpoint always
/// targets the currently authenticated user, so it can never change another
/// account's password or cross school boundaries.
/// </summary>
public static class AuthenticatedChangePasswordEndpoints
{
    public static void MapAuthenticatedChangePasswordEndpoints(this WebApplication app)
    {
        app.MapPost("/api/auth/change-password", async (
            AuthenticatedPasswordChangeRequest request,
            IAuthenticatedPasswordChangeService service,
            ICurrentUserContext currentUser,
            ITenantContext tenantContext,
            AuthAccountLimiter limiter,
            CancellationToken cancellationToken) =>
        {
            // Strict account-scoped quota: repeated wrong-password guesses are
            // the same risk profile as login attempts.
            if (!limiter.TryAcquire("change-password", currentUser.Email, tenantContext.TenantSlug))
                return Results.Json(new { error = "Too many attempts. Please try again later." },
                    statusCode: StatusCodes.Status429TooManyRequests);

            var result = await service.ChangeAsync(request, cancellationToken);
            return result.Status switch
            {
                AuthenticatedPasswordChangeResult.Changed => Results.Ok(result),
                AuthenticatedPasswordChangeResult.IncorrectCurrentPassword =>
                    Results.Json(result, statusCode: StatusCodes.Status400BadRequest),
                AuthenticatedPasswordChangeResult.InvalidNewPassword =>
                    Results.Json(result, statusCode: StatusCodes.Status400BadRequest),
                AuthenticatedPasswordChangeResult.Mismatch =>
                    Results.Json(result, statusCode: StatusCodes.Status400BadRequest),
                AuthenticatedPasswordChangeResult.SameAsCurrent =>
                    Results.Json(result, statusCode: StatusCodes.Status400BadRequest),
                _ => Results.Json(result, statusCode: StatusCodes.Status503ServiceUnavailable),
            };
        }).RequireAuthorization();
    }
}
