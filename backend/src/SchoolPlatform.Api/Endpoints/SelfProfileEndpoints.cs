using SchoolPlatform.Application.Profile;

namespace SchoolPlatform.Api.Endpoints;

/// <summary>
/// Self-service personal profile for the currently authenticated user. There is
/// deliberately no staff/user identifier in the request: the endpoint always
/// targets the signed-in user, so it can never read or change another account.
/// Only personal data (first/last name) is exposed; school-mandatory
/// configuration such as roles, permissions and tenant settings is never
/// accepted or returned here.
/// </summary>
public static class SelfProfileEndpoints
{
    public static void MapSelfProfileEndpoints(this WebApplication app)
    {
        app.MapGet(
            "/api/profile/self",
            async (
                ISelfProfileService service,
                CancellationToken cancellationToken) =>
            {
                var view = await service.GetAsync(cancellationToken);
                if (view is null)
                {
                    return Results.Json(
                        new { status = "not_found", message = "Profile not found." },
                        statusCode: StatusCodes.Status404NotFound);
                }
                return Results.Ok(view);
            })
            .RequireAuthorization();

        app.MapPatch(
            "/api/profile/self",
            async (
                SelfProfileRequest request,
                ISelfProfileService service,
                CancellationToken cancellationToken) =>
            {
                var result = await service.UpdateAsync(request, cancellationToken);
                return result.Status switch
                {
                    SelfProfileResult.Updated => Results.Ok(result),
                    SelfProfileResult.Invalid => Results.Json(result, statusCode: StatusCodes.Status400BadRequest),
                    SelfProfileResult.NotFound => Results.Json(result, statusCode: StatusCodes.Status404NotFound),
                    _ => Results.Json(result, statusCode: StatusCodes.Status503ServiceUnavailable),
                };
            })
            .RequireAuthorization();
    }
}
