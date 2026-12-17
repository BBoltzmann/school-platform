using SchoolPlatform.Application.Dashboard;
using SchoolPlatform.Infrastructure.Dashboard;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using SchoolPlatform.Api.Services;
using SchoolPlatform.Application.Email;
using System.Text;
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using SchoolPlatform.Api.Security;
using SchoolPlatform.Application.Academics;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Application.Profile;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Application.Platform;
using SchoolPlatform.Application.Fees;
using SchoolPlatform.Domain.Identity;
using SchoolPlatform.Infrastructure.Academics;
using SchoolPlatform.Infrastructure.Authentication;
using SchoolPlatform.Infrastructure.Persistence;
using SchoolPlatform.Infrastructure.Platform;
using SchoolPlatform.Infrastructure.Fees;

using Microsoft.Extensions.Logging;
using System.Net.Http;

var builder = WebApplication.CreateBuilder(args);

var connectionString =
    builder.Configuration.GetConnectionString("DefaultConnection")
    ?? throw new InvalidOperationException(
        "Connection string 'DefaultConnection' was not found.");

builder.Services.AddDbContext<SchoolPlatformDbContext>(options =>
    options.UseNpgsql(connectionString));

builder.Services.Configure<JwtOptions>(
    builder.Configuration.GetSection(JwtOptions.SectionName));

var jwtOptions =
    builder.Configuration
        .GetSection(JwtOptions.SectionName)
        .Get<JwtOptions>()
    ?? throw new InvalidOperationException(
        "JWT configuration was not found.");

if (string.IsNullOrWhiteSpace(jwtOptions.Key))
{
    throw new InvalidOperationException(
        "JWT signing key was not configured.");
}

builder.Services.AddScoped<
    ISchoolBootstrapService,
    SchoolBootstrapService>();

builder.Services.AddScoped<
    IAuthenticationService,
    AuthenticationService>();
builder.Services.AddScoped<IPlatformAuthenticationService, PlatformAuthenticationService>();
builder.Services.AddScoped<IPlatformAdminService, PlatformAdminService>();
builder.Services.AddScoped<IFinanceEnhancementsService, FinanceEnhancementsService>();
builder.Services.AddHttpClient<IWebsiteImportService, WebsiteImportService>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(10);
    client.DefaultRequestHeaders.UserAgent.ParseAdd("SchoolPlatformWebsiteReview/1.0");
    client.MaxResponseContentBufferSize = 1_000_000;
}).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
{
    AllowAutoRedirect = false
});

builder.Services.AddScoped<
    IPasswordHasher<User>,
    PasswordHasher<User>>();

builder.Services.AddScoped<
    IAcademicSetupService,
    AcademicSetupService>();

builder.Services.AddScoped<
    IClassSubjectService,
    ClassSubjectService>();
builder.Services.AddScoped<IParallelSubjectGroupService, ParallelSubjectGroupService>();
builder.Services.AddScoped<SchoolPlatform.Infrastructure.Assessments.AssessmentReadinessService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Teacher.ITeacherPortalService,
    SchoolPlatform.Infrastructure.Teacher.TeacherPortalService>();
builder.Services.AddScoped<
    SchoolPlatform.Application.Teacher.ITeacherInvitationService,
    SchoolPlatform.Infrastructure.Teacher.TeacherInvitationService>();
builder.Services.AddScoped<
    SchoolPlatform.Application.Staff.IAdminPasswordRecoveryService,
    SchoolPlatform.Infrastructure.Staff.AdminPasswordRecoveryService>();
builder.Services.AddScoped<
    SchoolPlatform.Application.Authentication.IAuthenticatedPasswordChangeService,
    SchoolPlatform.Infrastructure.Authentication.AuthenticatedPasswordChangeService>();


builder.Services.AddScoped<
    SchoolPlatform.Application.Students.IStudentService,
    SchoolPlatform.Infrastructure.Students.StudentService>();


builder.Services.AddScoped<
    SchoolPlatform.Application.Students.IGuardianService,
    SchoolPlatform.Infrastructure.Students.GuardianService>();

builder.Services
    .AddAuthentication(
        JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.Events = new JwtBearerEvents
        {
            OnTokenValidated = async context =>
            {
                var id = context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier);
                if (!Guid.TryParse(id, out var userId)) { context.Fail("Invalid session."); return; }
                var database = context.HttpContext.RequestServices.GetRequiredService<SchoolPlatformDbContext>();
                var user = await database.Users.AsNoTracking().SingleOrDefaultAsync(x => x.Id == userId,
                    context.HttpContext.RequestAborted);
                if (user is null || !user.IsActive || (user.SecurityStamp is not null
                    && user.SecurityStamp != context.Principal?.FindFirstValue("security_stamp")))
                {
                    context.Fail("Session expired. Sign in again.");
                    return;
                }

                var ct = context.HttpContext.RequestAborted;
                var principal = context.Principal!;
                if (principal.HasClaim("platform_role", PlatformRoles.SuperAdmin))
                {
                    if (!await database.PlatformRoleAssignments.AnyAsync(x => x.UserId == userId &&
                        x.Role == PlatformRoles.SuperAdmin && x.IsActive, ct))
                        context.Fail("Platform access is no longer active.");
                    return;
                }

                if (!Guid.TryParse(principal.FindFirstValue("tenant_id"), out var tenantId) ||
                    !Guid.TryParse(principal.FindFirstValue("membership_id"), out var membershipId) ||
                    !await database.TenantMemberships.AsNoTracking().AnyAsync(x => x.Id == membershipId &&
                        x.TenantId == tenantId && x.UserId == userId && x.IsActive && x.Tenant.IsActive, ct))
                {
                    context.Fail("School membership is no longer active.");
                    return;
                }

                var roles = from assignment in database.MembershipRoles
                    join role in database.Roles on assignment.RoleId equals role.Id
                    where assignment.MembershipId == membershipId && assignment.TenantId == tenantId &&
                        role.TenantId == tenantId && role.IsActive
                    select role;
                var activeRoles = (await roles.Select(x => x.Name).Distinct().ToListAsync(ct)).ToHashSet(StringComparer.OrdinalIgnoreCase);
                var activePermissions = (await (from role in roles
                    join grant in database.RolePermissions on role.Id equals grant.RoleId
                    join permission in database.Permissions on grant.PermissionId equals permission.Id
                    where grant.TenantId == tenantId
                    select permission.Code).Distinct().ToListAsync(ct)).ToHashSet(StringComparer.OrdinalIgnoreCase);
                // Never upgrade an existing bearer token; intersect issued claims with current grants.
                foreach (var identity in principal.Identities)
                    foreach (var claim in identity.Claims.Where(c =>
                        (c.Type == ClaimTypes.Role && !activeRoles.Contains(c.Value)) ||
                        (c.Type == "permission" && !activePermissions.Contains(c.Value))).ToArray())
                        identity.RemoveClaim(claim);
            }
        };
        options.TokenValidationParameters =
            new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidIssuer = jwtOptions.Issuer,

                ValidateAudience = true,
                ValidAudience = jwtOptions.Audience,

                ValidateIssuerSigningKey = true,
                IssuerSigningKey =
                    new SymmetricSecurityKey(
                        Encoding.UTF8.GetBytes(jwtOptions.Key)),

                ValidateLifetime = true,

                ClockSkew = TimeSpan.FromMinutes(1)
            };
    });

builder.Services.AddAuthorization();

builder.Services.AddHttpContextAccessor();

builder.Services.AddScoped<CurrentRequestContext>();

builder.Services.AddScoped<ICurrentUserContext>(
    serviceProvider =>
        serviceProvider.GetRequiredService<CurrentRequestContext>());

builder.Services.AddScoped<ITenantContext>(
    serviceProvider =>
        serviceProvider.GetRequiredService<CurrentRequestContext>());

builder.Services.AddScoped<
    SchoolPlatform.Application.Admissions.IAdmissionService,
    SchoolPlatform.Infrastructure.Admissions.AdmissionService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Admissions.IAdmissionDocumentService,
    SchoolPlatform.Infrastructure.Admissions.AdmissionDocumentService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Staff.IStaffService,
    SchoolPlatform.Infrastructure.Staff.StaffService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Staff.IStaffAvailabilityService,
    SchoolPlatform.Infrastructure.Staff.StaffAvailabilityService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Staff.ITeachingAssignmentService,
    SchoolPlatform.Infrastructure.Staff.TeachingAssignmentService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Timetabling.ITimetablePlanningService,
    SchoolPlatform.Infrastructure.Timetabling.TimetablePlanningService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Timetabling.ITimetableReadinessService,
    SchoolPlatform.Infrastructure.Timetabling.TimetableReadinessService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Timetabling.ITimetableGenerationService,
    SchoolPlatform.Infrastructure.Timetabling.TimetableGenerationService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Assessments.IAssessmentService,
    SchoolPlatform.Infrastructure.Assessments.AssessmentService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Inventory.IInventoryService,
    SchoolPlatform.Infrastructure.Inventory.InventoryService>();

builder.Services.AddScoped<
    SchoolPlatform.Application.Fees.IFeesService,
    SchoolPlatform.Infrastructure.Fees.FeesService>();

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<IDashboardService, DashboardService>();
builder.Services.AddSingleton<AuthAccountLimiter>();
builder.Services.AddSingleton<ITemporaryPasswordResetAccess, TemporaryPasswordResetAccess>();
builder.Services.AddSingleton<IOneTimeCodeProtection, OneTimeCodeProtection>();
builder.Services.AddHttpClient();
builder.Services.AddSingleton<IEmailSender>(serviceProvider =>
{
    // Provider selection: 'gmail' (also 'google') selects the Gmail sender;
    // 'https' (also 'resend') selects the HTTPS sender; anything else resolves
    // to the SMTP sender, which fails closed on missing configuration.
    var environment = serviceProvider.GetRequiredService<IWebHostEnvironment>();
    var factory = serviceProvider.GetRequiredService<ILoggerFactory>();
    var provider = Environment.GetEnvironmentVariable("EMAIL_PROVIDER");
    if (string.Equals(provider, "gmail", StringComparison.OrdinalIgnoreCase)
        || string.Equals(provider, "google", StringComparison.OrdinalIgnoreCase))
    {
        return new GmailEmailSender(environment, factory.CreateLogger<GmailEmailSender>(), serviceProvider.GetRequiredService<IHttpClientFactory>());
    }
    if (string.Equals(provider, "https", StringComparison.OrdinalIgnoreCase)
        || string.Equals(provider, "resend", StringComparison.OrdinalIgnoreCase))
    {
        return new HttpsEmailSender(environment, factory.CreateLogger<HttpsEmailSender>(), serviceProvider.GetRequiredService<IHttpClientFactory>());
    }
    return new SmtpEmailSender(environment, factory.CreateLogger<SmtpEmailSender>());
});
builder.Services.AddScoped<ISelfProfileService, SchoolPlatform.Infrastructure.Profile.SelfProfileService>();
builder.Services.AddScoped<IPasswordRecoveryService, PasswordRecoveryService>();
builder.Services.AddScoped<IOperatorPasswordResetService, OperatorPasswordResetService>();
builder.Services.AddScoped<ISchoolSignupService, SchoolSignupService>();
builder.Services.AddHostedService<PasswordRecoveryWorker>();
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    // Temporary shared-code guessing must also be limited across different accounts.
    options.AddFixedWindowLimiter("direct-password-reset", limiter =>
    {
        limiter.PermitLimit = 10;
        limiter.Window = TimeSpan.FromMinutes(1);
        limiter.QueueLimit = 0;
    });
    // Instance-wide ceiling also protects requests through Vercel's shared egress IP.
    // Account quotas below do not trust caller-supplied forwarding headers.
    options.AddFixedWindowLimiter("auth", limiter =>
    {
        limiter.PermitLimit = 120;
        limiter.Window = TimeSpan.FromMinutes(1);
        limiter.QueueLimit = 0;
    });
});

var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseHttpsRedirection();
}

app.UseRouting();
app.UseRateLimiter();
app.Use(async (context, next) =>
{
    if (context.Request.Path.StartsWithSegments("/api/auth"))
        context.Response.Headers.CacheControl = "no-store";
    await next();
});
app.UseAuthentication();
app.Use(async (context, next) =>
{
    var isPlatformToken = context.User.Identity?.IsAuthenticated == true
        && context.User.HasClaim("platform_role", PlatformRoles.SuperAdmin);
    if (isPlatformToken && !context.Request.Path.StartsWithSegments("/api/platform-admin"))
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        return;
    }
    await next();
});
app.UseAuthorization();

app.MapGet("/", () => Results.Ok(new
{
    service = "SchoolPlatform.Api",
    status = "running"
}));

app.MapGet(
    "/health",
    async (
        SchoolPlatformDbContext database,
        CancellationToken cancellationToken) =>
    {
        var databaseAvailable =
            await database.Database.CanConnectAsync(
                cancellationToken);

        return databaseAvailable
            ? Results.Ok(new
            {
                status = "healthy",
                revision = Environment.GetEnvironmentVariable("RAILWAY_GIT_COMMIT_SHA"),
                database = "connected"
            })
            : Results.Problem(
                title: "Database unavailable",
                statusCode:
                    StatusCodes.Status503ServiceUnavailable);
    });

app.MapPost(
    "/api/auth/login",
    async (
        LoginRequest request,
        IAuthenticationService authenticationService,
        AuthAccountLimiter limiter,
        CancellationToken cancellationToken) =>
    {
        if (!limiter.TryAcquire("login", request.Email, request.TenantSlug))
            return Results.Json(new { error = "Too many attempts. Please try again later." }, statusCode: 429);
        if (!AuthInput.EmailIsValid(request.Email) || !AuthInput.SlugIsValid(request.TenantSlug?.Trim().ToLowerInvariant())
            || string.IsNullOrEmpty(request.Password) || request.Password.Length > 128)
            return Results.Unauthorized();
        var result =
            await authenticationService.LoginAsync(
                request,
                cancellationToken);

        return result is null
            ? Results.Unauthorized()
            : Results.Ok(result);
    }).RequireRateLimiting("auth");

app.MapGet(
        "/api/auth/me",
        (HttpContext context) =>
        {
            var claims = context.User.Claims
                .Select(x => new
                {
                    x.Type,
                    x.Value
                });

            return Results.Ok(claims);
        })
    .RequireAuthorization();

app.MapGet(
        "/api/tenant/context",
        (
            ICurrentUserContext currentUser,
            ITenantContext tenant,
            SchoolPlatformDbContext database) =>
        {
            var tenantName = database.Tenants
                .Where(x => x.Id == tenant.TenantId && x.IsActive)
                .Select(x => x.Name)
                .SingleOrDefault() ?? tenant.TenantSlug;
            var tenantProfile = database.TenantProfiles
                .Where(x => x.TenantId == tenant.TenantId)
                .Select(x => new
                {
                    x.Motto,
                    x.Address,
                    x.ContactPhone,
                    x.ContactEmail,
                    x.LogoDataUrl,
                    x.IconDataUrl,
                    x.PrimaryColor,
                    x.SecondaryColor,
                    x.AccentColor
                })
                .SingleOrDefault();
            return Results.Ok(new
            {
                currentUser.IsAuthenticated,
                currentUser.UserId,
                currentUser.Email,

                tenant.TenantId,
                tenant.TenantSlug,
                tenantName,
                tenantBranding = new
                {
                    motto = tenantProfile?.Motto,
                    address = tenantProfile?.Address,
                    contactPhone = tenantProfile?.ContactPhone,
                    contactEmail = tenantProfile?.ContactEmail,
                    logoDataUrl = tenantProfile?.LogoDataUrl,
                    iconDataUrl = tenantProfile?.IconDataUrl,
                    primaryColor = tenantProfile?.PrimaryColor ?? "#F5D900",
                    secondaryColor = tenantProfile?.SecondaryColor ?? "#0B0B0B",
                    accentColor = tenantProfile?.AccentColor ?? "#FFF8C9"
                },

                currentUser.MembershipId,
                currentUser.Roles,
                currentUser.Permissions
            });
        })
    .RequireAuthorization();

app.MapGet(
        "/api/academics/setup",
        async (
            IAcademicSetupService academicSetupService,
            ICurrentUserContext currentUser,
            CancellationToken cancellationToken) =>
        {
            if (!currentUser.HasPermission(
                    "academics.configure"))
            {
                return Results.Forbid();
            }

            var result =
                await academicSetupService.GetSetupAsync(
                    cancellationToken);

            return Results.Ok(result);
        })
    .RequireAuthorization();

app.MapPost(
        "/api/academics/campuses",
        async (
            CreateCampusRequest request,
            IAcademicSetupService academicSetupService,
            ICurrentUserContext currentUser,
            CancellationToken cancellationToken) =>
        {
            if (!currentUser.HasPermission("academics.configure"))
                return Results.Forbid();

            try
            {
                var result = await academicSetupService.CreateCampusAsync(request, cancellationToken);
                return Results.Created($"/api/academics/campuses/{result.Id}", result);
            }
            catch (InvalidOperationException exception)
            {
                return Results.BadRequest(new { error = exception.Message });
            }
        })
    .RequireAuthorization();

app.MapPost(
        "/api/academics/sessions",
        async (
            CreateAcademicSessionRequest request,
            IAcademicSetupService academicSetupService,
            ICurrentUserContext currentUser,
            CancellationToken cancellationToken) =>
        {
            if (!currentUser.HasPermission(
                    "academics.configure"))
            {
                return Results.Forbid();
            }

            try
            {
                var result =
                    await academicSetupService.CreateSessionAsync(
                        request,
                        cancellationToken);

                return Results.Created(
                    $"/api/academics/sessions/{result.Id}",
                    result);
            }
            catch (InvalidOperationException exception)
            {
                return Results.BadRequest(new
                {
                    error = exception.Message
                });
            }
        })
    .RequireAuthorization();

app.MapPost(
        "/api/academics/terms",
        async (
            CreateAcademicTermRequest request,
            IAcademicSetupService academicSetupService,
            ICurrentUserContext currentUser,
            CancellationToken cancellationToken) =>
        {
            if (!currentUser.HasPermission(
                    "academics.configure"))
            {
                return Results.Forbid();
            }

            try
            {
                var result =
                    await academicSetupService.CreateTermAsync(
                        request,
                        cancellationToken);

                return Results.Created(
                    $"/api/academics/terms/{result.Id}",
                    result);
            }
            catch (ArgumentException exception)
            {
                return Results.BadRequest(new { error = exception.Message });
            }
            catch (InvalidOperationException exception)
            {
                return Results.BadRequest(new
                {
                    error = exception.Message
                });
            }
        })
    .RequireAuthorization();

// School-wide report timetable. Teachers can read, only school admins edit.
app.MapGet(
        "/api/academics/terms/{termId:guid}/schedule",
        async (
            Guid termId,
            SchoolPlatformDbContext database,
            ITenantContext tenantContext,
            ICurrentUserContext currentUser,
            CancellationToken cancellationToken) =>
        {
            if (!currentUser.HasPermission("academics.configure") &&
                !currentUser.HasPermission("students.read") &&
                !currentUser.HasPermission("teacher.students.read"))
                return Results.Forbid();

            var term = await database.AcademicTerms.AsNoTracking()
                .Where(x => x.TenantId == tenantContext.TenantId && x.Id == termId && x.IsActive)
                .Select(x => new
                {
                    x.Id, x.Name, x.StartDate, x.EndDate,
                    x.FirstHalfWeight, x.SecondHalfWeight, x.FinalExamWeight,
                    x.FirstHalfDueDate, x.MidtermBreakStartDate, x.ResumeDate,
                    x.MidtermReportDueDate, x.SecondHalfDueDate,
                    x.FinalExamDueDate, x.FinalReportDueDate
                })
                .SingleOrDefaultAsync(cancellationToken);
            return term is null ? Results.NotFound() : Results.Ok(term);
        })
    .RequireAuthorization();

app.MapPut(
        "/api/academics/terms/{termId:guid}/schedule",
        async (
            Guid termId,
            UpdateTermAssessmentScheduleRequest request,
            IAcademicSetupService academicSetupService,
            ICurrentUserContext currentUser,
            CancellationToken cancellationToken) =>
        {
            if (!currentUser.HasPermission("academics.configure"))
                return Results.Forbid();
            try
            {
                await academicSetupService.UpdateTermAssessmentScheduleAsync(
                    termId, request, cancellationToken);
                return Results.NoContent();
            }
            catch (ArgumentException exception)
            {
                return Results.BadRequest(new { error = exception.Message });
            }
            catch (InvalidOperationException exception)
            {
                return Results.BadRequest(new { error = exception.Message });
            }
        })
    .RequireAuthorization();

app.MapPost(
        "/api/academics/levels",
        async (
            CreateAcademicLevelRequest request,
            IAcademicSetupService academicSetupService,
            ICurrentUserContext currentUser,
            CancellationToken cancellationToken) =>
        {
            if (!currentUser.HasPermission(
                    "academics.configure"))
            {
                return Results.Forbid();
            }

            try
            {
                var result =
                    await academicSetupService.CreateLevelAsync(
                        request,
                        cancellationToken);

                return Results.Created(
                    $"/api/academics/levels/{result.Id}",
                    result);
            }
            catch (DbUpdateException)
            {
                return Results.BadRequest(new
                {
                    error =
                        "Academic level already exists or is invalid."
                });
            }
            catch (InvalidOperationException exception)
            {
                return Results.BadRequest(new
                {
                    error = exception.Message
                });
            }
        })
    .RequireAuthorization();

app.MapPost(
        "/api/academics/classes",
        async (
            CreateClassGroupRequest request,
            IAcademicSetupService academicSetupService,
            ICurrentUserContext currentUser,
            CancellationToken cancellationToken) =>
        {
            if (!currentUser.HasPermission(
                    "academics.configure"))
            {
                return Results.Forbid();
            }

            try
            {
                var result =
                    await academicSetupService.CreateClassAsync(
                        request,
                        cancellationToken);

                return Results.Created(
                    $"/api/academics/classes/{result.Id}",
                    result);
            }
            catch (DbUpdateException)
            {
                return Results.BadRequest(new
                {
                    error =
                        "Class already exists or is invalid."
                });
            }
            catch (InvalidOperationException exception)
            {
                return Results.BadRequest(new
                {
                    error = exception.Message
                });
            }
        })
    .RequireAuthorization();

app.MapPost(
        "/api/academics/subjects",
        async (
            CreateSubjectRequest request,
            IAcademicSetupService academicSetupService,
            ICurrentUserContext currentUser,
            CancellationToken cancellationToken) =>
        {
            if (!currentUser.HasPermission(
                    "academics.configure"))
            {
                return Results.Forbid();
            }

            try
            {
                var result =
                    await academicSetupService.CreateSubjectAsync(
                        request,
                        cancellationToken);

                return Results.Created(
                    $"/api/academics/subjects/{result.Id}",
                    result);
            }
            catch (DbUpdateException)
            {
                return Results.BadRequest(new
                {
                    error =
                        "Subject already exists or is invalid."
                });
            }
            catch (InvalidOperationException exception)
            {
                return Results.BadRequest(new
                {
                    error = exception.Message
                });
            }
        })
    .RequireAuthorization();

if (app.Environment.IsDevelopment())
{
    app.MapPost(
        "/api/platform/bootstrap-school",
        async (
            BootstrapSchoolRequest request,
            ISchoolBootstrapService bootstrapService,
            CancellationToken cancellationToken) =>
        {
            try
            {
                var result =
                    await bootstrapService.BootstrapAsync(
                        request,
                        cancellationToken);

                return Results.Created(
                    $"/api/platform/tenants/{result.TenantId}",
                    result);
            }
            catch (InvalidOperationException exception)
            {
                return Results.Conflict(new
                {
                    error = exception.Message
                });
            }
        });

    app.MapPost(
        "/api/platform/set-initial-password",
        async (
            InitialPasswordRequest request,
            IAuthenticationService authenticationService,
            AuthAccountLimiter limiter,
            CancellationToken cancellationToken) =>
        {
            // Dev-only tooling: bounded per-account quota and never a
            // password setter. It cannot overwrite an existing credential.
            if (!limiter.TryAcquire("set-initial-password", request.Email, null))
                return Results.Json(new { error = "Too many attempts. Please try again later." },
                    statusCode: StatusCodes.Status429TooManyRequests);
            var success =
                await authenticationService.SetInitialPasswordAsync(
                    request.Email,
                    request.Password,
                    cancellationToken);

            return success
                ? Results.NoContent()
                : Results.BadRequest(new
                {
                    error =
                        "Unable to set initial password."
                });
        });
}

SchoolPlatform.Api.Endpoints.AcademicManagementEndpoints.MapAcademicManagementEndpoints(app);
SchoolPlatform.Api.Endpoints.ClassSubjectEndpoints.MapClassSubjectEndpoints(app);
SchoolPlatform.Api.Endpoints.StudentSubjectOfferingEndpoints.MapStudentSubjectOfferingEndpoints(app);
SchoolPlatform.Api.Endpoints.ParallelSubjectGroupEndpoints.MapParallelSubjectGroupEndpoints(app);
SchoolPlatform.Api.Endpoints.AssessmentReadinessEndpoints.MapAssessmentReadinessEndpoints(app);
SchoolPlatform.Api.Endpoints.TeacherPortalEndpoints.MapTeacherPortalEndpoints(app);

SchoolPlatform.Api.Endpoints.StudentEndpoints.MapStudentEndpoints(app);
SchoolPlatform.Api.Endpoints.DashboardEndpoints.MapDashboardEndpoints(app);

SchoolPlatform.Api.Endpoints.GuardianEndpoints.MapGuardianEndpoints(app);

SchoolPlatform.Api.Endpoints.AdmissionEndpoints.MapAdmissionEndpoints(app);

SchoolPlatform.Api.Endpoints.AdmissionDocumentEndpoints.MapAdmissionDocumentEndpoints(app);

SchoolPlatform.Api.Endpoints.StaffEndpoints.MapStaffEndpoints(app);
SchoolPlatform.Api.Endpoints.StaffPasswordRecoveryEndpoints.MapStaffPasswordRecoveryEndpoints(app);

SchoolPlatform.Api.Endpoints.StaffAvailabilityEndpoints.MapStaffAvailabilityEndpoints(app);

SchoolPlatform.Api.Endpoints.TeachingAssignmentEndpoints.MapTeachingAssignmentEndpoints(app);

SchoolPlatform.Api.Endpoints.TimetablePlanningEndpoints.MapTimetablePlanningEndpoints(app);

SchoolPlatform.Api.Endpoints.TimetableReadinessEndpoints.MapTimetableReadinessEndpoints(app);

SchoolPlatform.Api.Endpoints.TimetableGenerationEndpoints.MapTimetableGenerationEndpoints(app);

SchoolPlatform.Api.Endpoints.TimetableTermEndpoints.MapTimetableTermEndpoints(app);

SchoolPlatform.Api.Endpoints.AssessmentEndpoints.MapAssessmentEndpoints(app);

SchoolPlatform.Api.Endpoints.AssessmentSetupEndpoints.MapAssessmentSetupEndpoints(app);
SchoolPlatform.Api.Endpoints.StudentReportPreviewEndpoints.MapStudentReportPreviewEndpoints(app);
SchoolPlatform.Api.Endpoints.StudentReportCorrectionsEndpoints.MapStudentReportCorrectionsEndpoints(app);

SchoolPlatform.Api.Endpoints.InventoryEndpoints.MapInventoryEndpoints(app);

SchoolPlatform.Api.Endpoints.FeesEndpoints.MapFeesEndpoints(app);
SchoolPlatform.Api.Endpoints.StudentBillEndpoints.Map(app);
SchoolPlatform.Api.Endpoints.StudentBillingLifecycleEndpoints.Map(app);
SchoolPlatform.Api.Endpoints.ClassTuitionEndpoints.MapClassTuitionEndpoints(app);
SchoolPlatform.Api.Endpoints.SchoolCashEndpoints.MapSchoolCashEndpoints(app);

SchoolPlatform.Api.Endpoints.SelfProfileEndpoints.MapSelfProfileEndpoints(app);
SchoolPlatform.Api.Endpoints.AuthenticatedChangePasswordEndpoints.MapAuthenticatedChangePasswordEndpoints(app);
SchoolPlatform.Api.Endpoints.AuthenticationRecoveryEndpoints.MapAuthenticationRecoveryEndpoints(app);
SchoolPlatform.Api.Endpoints.PlatformAdminEndpoints.MapPlatformAdminEndpoints(app);

app.Run();

public sealed record InitialPasswordRequest(
    string Email,
    string Password);

public partial class Program
{
}
