using SchoolPlatform.Api.Security;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Platform;
using SchoolPlatform.Domain.Identity;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Api.Endpoints;

public static class AuthenticationRecoveryEndpoints
{
    public const string RecoveryMessage = "If an account exists, a password reset link has been sent.";
    public const string OneTimeCodeMessage = "If an account exists, a one-time code has been sent.";
    public const string SignupMessage = "If these details are eligible, your school has been created. Sign in with your school slug and password. If you cannot sign in, contact support or your school administrator.";

    public static void MapAuthenticationRecoveryEndpoints(this WebApplication app)
    {
        var group = app.MapGroup("/api/auth").RequireRateLimiting("auth");
        // TEMPORARY: retain the email/token endpoints below for later re-enablement in the UI.
        group.MapPost("/direct-password-reset", async (DirectPasswordResetRequest request,
            ITemporaryPasswordResetAccess access, IPasswordRecoveryService recovery,
            AuthAccountLimiter limiter, CancellationToken cancellationToken) =>
        {
            if (!access.Enabled) return Results.NotFound();
            if (!limiter.TryAcquire("recovery", request.Email, request.TenantSlug))
                return Results.Json(new { error = "Too many attempts. Please try again later." }, statusCode: 429);
            var slug = await recovery.DirectResetAsync(request, cancellationToken);
            return slug is null
                ? Results.BadRequest(new { error = "Unable to change password. Check the recovery details and password requirements." })
                : Results.Ok(new { tenantSlug = slug });
        }).RequireRateLimiting("direct-password-reset");
        // School-scoped staff flow: the one-time code is emailed to the staff member's
        // own mailbox and entered in the staff reset form. It is not an operator credential.
        group.MapGet("/one-time-code/health", (IOneTimeCodeProtection protection) => protection.IsConfigured
            ? Results.Ok(new { available = true })
            : Results.Json(new { available = false }, statusCode: StatusCodes.Status503ServiceUnavailable));
        group.MapPost("/one-time-code/request", async (ForgotPasswordRequest request, IPasswordRecoveryService recovery,
            CancellationToken cancellationToken) =>
        {
            // Validate shape only; delivery is best-effort and never leaks account existence.
            // The limiter is intentionally absent here: the durable, database-backed
            // resend cooldown and hourly cap in the service are the strict,
            // cross-replica, cross-restart controls for this endpoint.
            if (AuthInput.EmailIsValid(request.Email) && AuthInput.SlugIsValid(request.TenantSlug?.Trim().ToLowerInvariant()))
            {
                try
                {
                    await recovery.RequestOneTimeCodeAsync(request, cancellationToken);
                }
                catch
                {
                    // Sanitized: provider details, codes, and passwords are never logged or surfaced.
                }
            }
            return Results.Ok(new { message = OneTimeCodeMessage });
        });
        group.MapPost("/one-time-code/reset", async (OneTimeCodeResetRequest request, IPasswordRecoveryService recovery,
            CancellationToken cancellationToken) =>
        {
            if (!PasswordPolicy.IsValid(request.NewPassword))
                return Results.BadRequest(new { error = PasswordPolicy.Description });
            var slug = await recovery.ResetWithOneTimeCodeAsync(request, cancellationToken);
            return slug is null
                ? Results.BadRequest(new { error = "This one-time code is invalid or expired. Request a new code." })
                : Results.Ok(new { tenantSlug = slug });
        });
        group.MapPost("/forgot-password", async (ForgotPasswordRequest request, SchoolPlatformDbContext database,
            AuthAccountLimiter limiter, TimeProvider clock, CancellationToken cancellationToken) =>
        {
            if (!limiter.TryAcquire("recovery", request.Email, request.TenantSlug))
                return Results.Json(new { error = "Too many attempts. Please try again later." }, statusCode: 429);
            // Validate shape only; no account lookup on the request path.
            if (AuthInput.EmailIsValid(request.Email) && AuthInput.SlugIsValid(request.TenantSlug?.Trim().ToLowerInvariant()))
            {
                database.PasswordRecoveryJobs.Add(new PasswordRecoveryJob(request.Email.Trim().ToLowerInvariant(),
                    request.TenantSlug!.Trim().ToLowerInvariant(), clock.GetUtcNow().UtcDateTime));
                await database.SaveChangesAsync(cancellationToken);
            }
            return Results.Ok(new { message = RecoveryMessage });
        });
        group.MapPost("/reset-password", async (ResetPasswordRequest request, IPasswordRecoveryService recovery,
            CancellationToken cancellationToken) =>
        {
            if (!PasswordPolicy.IsValid(request.NewPassword))
                return Results.BadRequest(new { error = PasswordPolicy.Description });
            var slug = await recovery.ResetAsync(request, cancellationToken);
            return slug is null
                ? Results.BadRequest(new { error = "This reset link is invalid or expired. Request a new link." })
                : Results.Ok(new { tenantSlug = slug });
        });
        group.MapGet("/setup", async (string? token, IPasswordRecoveryService recovery, CancellationToken cancellationToken) =>
        {
            var context = await recovery.GetSetupInvitationAsync(token ?? string.Empty, cancellationToken);
            return context is null ? Results.Json(new { error = "This administrator setup link is invalid." }, statusCode: 400) : Results.Ok(context);
        });
        group.MapPost("/setup", async (ResetPasswordRequest request, IPasswordRecoveryService recovery, CancellationToken cancellationToken) =>
        {
            if (!PasswordPolicy.IsValid(request.NewPassword)) return Results.BadRequest(new { error = PasswordPolicy.Description });
            var slug = await recovery.ResetAsync(request, cancellationToken);
            return slug is null ? Results.BadRequest(new { error = "This administrator setup link is invalid, expired, or already used." }) : Results.Ok(new { tenantSlug = slug });
        });
        group.MapPost("/signup", async (CreateSchoolRequest request, ISchoolSignupService signup,
            CancellationToken cancellationToken) =>
        {
            var outcome = await signup.CreateAsync(request, cancellationToken);
            return outcome switch
            {
                SchoolSignupOutcome.Disabled => Results.NotFound(),
                SchoolSignupOutcome.Invalid => Results.BadRequest(new { error = "Check the school details and password requirements." }),
                SchoolSignupOutcome.SlugUnavailable => Results.Conflict(new { error = "This school slug is unavailable. Choose a different slug." }),
                _ => Results.Ok(new { message = SignupMessage }),
            };
        });
    }
}
