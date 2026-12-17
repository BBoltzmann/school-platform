using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using SchoolPlatform.Application.Email;

namespace SchoolPlatform.Api.Services;

/// <summary>
/// HTTPS delivery for plans that block outbound SMTP (e.g. Railway's
/// Free/Trial/Hobby plans). Mirrors the SMTP sender's fail-closed contract:
/// configuration is read from the environment only, the send is bounded by
/// EMAIL_SEND_TIMEOUT_SECONDS (1–25, default 20), and failures are logged
/// sanitized — never credentials, payloads, addresses, or bodies.
/// </summary>
public sealed class HttpsEmailSender(IWebHostEnvironment environment, ILogger<HttpsEmailSender> logger, IHttpClientFactory clientFactory) : IEmailSender
{
    private const string DefaultEndpoint = "https://api.resend.com/emails";
    private const int DefaultTimeoutSeconds = 20;

    private sealed record HttpsConfig(string Endpoint, string ApiKey, string From);

    private HttpsConfig ResolveConfig()
    {
        var provider = Environment.GetEnvironmentVariable("EMAIL_PROVIDER");
        var endpoint = Environment.GetEnvironmentVariable("EMAIL_HTTPS_ENDPOINT");
        var apiKey = Environment.GetEnvironmentVariable("EMAIL_API_KEY");
        var from = Environment.GetEnvironmentVariable("SMTP_FROM");
        var isHttpsProvider = string.Equals(provider, "https", StringComparison.OrdinalIgnoreCase)
            || string.Equals(provider, "resend", StringComparison.OrdinalIgnoreCase);

        if (!isHttpsProvider)
        {
            logger.LogError("HTTPS email is not selected. Set EMAIL_PROVIDER=https (or resend).");
            throw new InvalidOperationException("Email provider is unavailable.");
        }
        if (string.IsNullOrWhiteSpace(apiKey) || string.IsNullOrWhiteSpace(from))
        {
            logger.LogError("HTTPS email is not configured. Set EMAIL_API_KEY and SMTP_FROM.");
            throw new InvalidOperationException("Email provider is unavailable.");
        }

        var resolvedEndpoint = string.IsNullOrWhiteSpace(endpoint) ? DefaultEndpoint : endpoint!.Trim();
        if (!Uri.TryCreate(resolvedEndpoint, UriKind.Absolute, out var endpointUri)
            || (endpointUri.Scheme != "https"
                // Loopback HTTP is allowed for the isolated harness and local development only.
                && !(endpointUri.Scheme == "http" && IsLoopback(endpointUri.Host)))
            || !string.IsNullOrEmpty(endpointUri.UserInfo)
            || !string.IsNullOrEmpty(endpointUri.Query)
            || !string.IsNullOrEmpty(endpointUri.Fragment))
        {
            logger.LogError("HTTPS email endpoint is invalid. Set EMAIL_HTTPS_ENDPOINT (HTTPS absolute URL; HTTP only on loopback).");
            throw new InvalidOperationException("Email provider is unavailable.");
        }

        return new HttpsConfig(endpointUri.ToString(), apiKey!, from!);
    }

    private static bool IsLoopback(string host) => host is "localhost" or "127.0.0.1" or "::1" or "[::1]";

    // Bounded wait on the provider — same bound as the SMTP sender, so the
    // backend can never outwait the frontend BFF's own bound (30s).
    private static int ReadTimeoutSeconds()
    {
        if (int.TryParse(Environment.GetEnvironmentVariable("EMAIL_SEND_TIMEOUT_SECONDS"), out var configured))
            return Math.Clamp(configured, 1, 25);
        return DefaultTimeoutSeconds;
    }

    private async Task SendAsync(string toEmail, string subject, string body, CancellationToken cancellationToken)
    {
        var config = ResolveConfig();
        var timeoutSeconds = ReadTimeoutSeconds();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
        try
        {
            var client = clientFactory.CreateClient();
            using var request = new HttpRequestMessage(HttpMethod.Post, config.Endpoint);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", config.ApiKey);
            request.Content = new StringContent(JsonSerializer.Serialize(new
            {
                from = config.From,
                to = new[] { toEmail },
                subject,
                text = body,
            }), Encoding.UTF8, "application/json");

            using var response = await client.SendAsync(request, timeout.Token);
            if (!response.IsSuccessStatusCode)
            {
                // Sanitized: the provider's status code only — no body, credentials,
                // recipients, codes, or bodies.
                logger.LogWarning("HTTPS email delivery failed: provider rejected the message with HTTP {StatusCode} after {LimitSeconds}s.", (int)response.StatusCode, timeoutSeconds);
                throw new InvalidOperationException("Email provider rejected the message.");
            }
        }
        catch (Exception exception) when (exception is not InvalidOperationException)
        {
            logger.LogWarning("HTTPS email delivery failed: {Category} after {LimitSeconds}s.", CategoryFor(exception), timeoutSeconds);
            throw;
        }
    }

    // Normalizes the provider failure to a safe category name. Never logs
    // payloads, credentials, recipients, codes, or bodies.
    private static string CategoryFor(Exception exception) => exception switch
    {
        TaskCanceledException => "timeout",
        TimeoutException => "timeout",
        HttpRequestException => "network",
        _ => "unknown",
    };

    public async Task SendPasswordResetAsync(string email, Uri resetUrl, CancellationToken cancellationToken = default)
    {
        await SendAsync(email,
            "Reset your School Platform password",
            $"A password reset was requested for your School Platform account.\n\n{resetUrl.AbsoluteUri}\n\nThis link expires in 30 minutes and can be used once. If you did not request this, ignore this email.",
            cancellationToken);
    }

    public async Task SendOneTimeCodeAsync(string email, string code, string schoolName, CancellationToken cancellationToken = default)
    {
        await SendAsync(email,
            $"Your {schoolName} one-time reset code",
            $"A one-time reset code was requested for your {schoolName} account.\n\nYour one-time code is: {code}\n\nEnter this code in the staff reset form for your school. It expires in 10 minutes and can be used once. If you did not request this, ignore this email.",
            cancellationToken);
    }
}
