using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Application.Staff;

namespace SchoolPlatform.Api.Endpoints;

public static class StaffPasswordRecoveryEndpoints
{
    public static void MapStaffPasswordRecoveryEndpoints(WebApplication app)
    {
        app.MapPost("/api/staff/{staffId:guid}/password-recovery", async (Guid staffId, IAdminPasswordRecoveryService service, ICurrentUserContext currentUser, CancellationToken cancellationToken) =>
        {
            if (!currentUser.HasPermission("staff.update")) return Results.Forbid();
            try
            {
                var result = await service.SendRecoveryInstructionsAsync(staffId, cancellationToken);
                return result.Status switch
                {
                    AdminPasswordRecoveryResult.Sent => Results.Ok(result),
                    AdminPasswordRecoveryResult.CooldownOrRateLimited => Results.Json(result, statusCode: StatusCodes.Status429TooManyRequests),
                    AdminPasswordRecoveryResult.Unavailable => Results.Json(result, statusCode: StatusCodes.Status502BadGateway),
                    _ => Results.Json(result, statusCode: StatusCodes.Status400BadRequest),
                };
            }
            catch (InvalidOperationException ex)
            {
                if (ex.Message.Contains("not found", StringComparison.OrdinalIgnoreCase))
                    return Results.NotFound(new AdminPasswordRecoveryResult("not_found", ex.Message));
                return Results.BadRequest(new AdminPasswordRecoveryResult(AdminPasswordRecoveryResult.NotEligible, ex.Message));
            }
        }).RequireAuthorization();
    }
}
