using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using SchoolPlatform.Application.Email;

namespace SchoolPlatform.Api.Services;

/// <summary>
/// Gmail delivery over HTTPS (the gmail.send scope), for plans that block outbound
/// SMTP. Authenticates as a dedicated Gmail sender account via an OAuth2 refresh
/// token, then POSTs an RFC 2822 message — base64url-encoded in the raw field — to the
/// Gmail API. Mirrors the SMTP sender's fail-closed contract: configuration is read
/// from the environment only, the send is bounded by EMAIL_SEND_TIMEOUT_SECONDS
/// (1–25, default 20), and failures are logged sanitized — never credentials,
/// tokens, payloads, addresses, or bodies.
/// </summary>
public sealed class GmailEmailSender(IWebHostEnvironment environment, ILogger<GmailEmailSender> logger, IHttpClientFactory clientFactory) : IEmailSender
{
    private const string DefaultTokenEndpoint = "https://oauth2.googleapis.com/token";
    private const string DefaultSendEndpoint = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
    private const int DefaultTimeoutSeconds = 20;

    private sealed record GmailConfig(
        string ClientId,
        string ClientSecret,
        string RefreshToken,
        string From,
        string TokenEndpoint,
        string SendEndpoint);

    private GmailConfig ResolveConfig()
    {
        var provider = Environment.GetEnvironmentVariable("EMAIL_PROVIDER");
        var clientId = Environment.GetEnvironmentVariable("GMAIL_CLIENT_ID");
        var clientSecret = Environment.GetEnvironmentVariable("GMAIL_CLIENT_SECRET");
        var refreshToken = Environment.GetEnvironmentVariable("GMAIL_REFRESH_TOKEN");
        var from = Environment.GetEnvironmentVariable("SMTP_FROM");
        var tokenEndpoint = Environment.GetEnvironmentVariable("GMAIL_TOKEN_ENDPOINT");
        var sendEndpoint = Environment.GetEnvironmentVariable("GMAIL_API_ENDPOINT");

        var isGmailProvider = string.Equals(provider, "gmail", StringComparison.OrdinalIgnoreCase)
            || string.Equals(provider, "google", StringComparison.OrdinalIgnoreCase);

        if (!isGmailProvider)
        {
            logger.LogError("Gmail email is not selected. Set EMAIL_PROVIDER=gmail (or google).");
            throw new InvalidOperationException("Email provider is unavailable.");
        }
        if (string.IsNullOrWhiteSpace(clientId) || string.IsNullOrWhiteSpace(clientSecret)
            || string.IsNullOrWhiteSpace(refreshToken) || string.IsNullOrWhiteSpace(from))
        {
            logger.LogError("Gmail email is not configured. Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN and SMTP_FROM.");
            throw new InvalidOperationException("Email provider is unavailable.");
        }
        if (!IsEmailAddress(from.Trim()))
        {
            logger.LogError("Gmail sender address is invalid. Set SMTP_FROM to a valid email address.");
            throw new InvalidOperationException("Email provider is unavailable.");
        }

        var resolvedToken = string.IsNullOrWhiteSpace(tokenEndpoint) ? DefaultTokenEndpoint : tokenEndpoint!.Trim();
        var resolvedSend = string.IsNullOrWhiteSpace(sendEndpoint) ? DefaultSendEndpoint : sendEndpoint!.Trim();
        if (!TryRequireAbsoluteHttp(resolvedToken, out _) || !TryRequireAbsoluteHttp(resolvedSend, out _))
        {
            logger.LogError("Gmail endpoints are invalid. Set GMAIL_TOKEN_ENDPOINT and GMAIL_API_ENDPOINT (absolute URL; HTTPS, or HTTP on loopback for the isolated harness).");
            throw new InvalidOperationException("Email provider is unavailable.");
        }

        return new GmailConfig(clientId.Trim(), clientSecret.Trim(), refreshToken.Trim(), from.Trim(), resolvedToken, resolvedSend);
    }

    private static bool IsEmailAddress(string value)
    {
        var at = value.IndexOf('@');
        return at > 0
            && at < value.Length - 1
            && !value.Contains(' ')
            && !value.Contains('\r')
            && !value.Contains('\n');
    }

    // Absolute URL, HTTPS by default; HTTP is allowed on loopback for the isolated
    // harness and local development only. No userinfo, query or fragment.
    private static bool TryRequireAbsoluteHttp(string value, out Uri? uri)
    {
        uri = null;
        if (!Uri.TryCreate(value, UriKind.Absolute, out var candidate)
            || (candidate.Scheme != "https"
                && !(candidate.Scheme == "http" && IsLoopback(candidate.Host)))
            || !string.IsNullOrEmpty(candidate.UserInfo)
            || !string.IsNullOrEmpty(candidate.Query)
            || !string.IsNullOrEmpty(candidate.Fragment))
        {
            return false;
        }
        uri = candidate;
        return true;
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

    private async Task<string> GetAccessToken(GmailConfig config, HttpClient client, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, config.TokenEndpoint)
        {
            Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["grant_type"] = "refresh_token",
                ["client_id"] = config.ClientId,
                ["client_secret"] = config.ClientSecret,
                ["refresh_token"] = config.RefreshToken,
            }),
        };
        using var tokenResponse = await client.SendAsync(request, cancellationToken);
        if (!tokenResponse.IsSuccessStatusCode)
        {
            // Sanitized: the provider's status code only — never the body, credentials, or tokens.
            logger.LogWarning("Gmail token exchange failed: provider rejected the request with HTTP {StatusCode}.", (int)tokenResponse.StatusCode);
            throw new InvalidOperationException("Email provider is unavailable.");
        }
        var payload = await tokenResponse.Content.ReadAsStringAsync(cancellationToken);
        using var document = JsonDocument.Parse(payload);
        if (!document.RootElement.TryGetProperty("access_token", out var tokenElement) || tokenElement.GetString() is not { Length: > 0 } accessToken)
        {
            logger.LogWarning("Gmail token exchange failed: provider response had no access token.");
            throw new InvalidOperationException("Email provider is unavailable.");
        }
        return accessToken;
    }

    // Builds the RFC 2822 message. The subject is RFC 2047-encoded when non-ASCII;
    // URLs and codes in the body stay plain text. Only header-safe characters are
    // accepted in the subject — newlines are replaced with spaces.
    private static string BuildMessage(string from, string to, string subject, string body)
    {
        var safeSubject = subject.Replace("\r", " ").Replace("\n", " ").Trim();
        var encodedSubject = IsAsciiOnly(safeSubject) ? safeSubject : $"=?UTF-8?B?{Convert.ToBase64String(Encoding.UTF8.GetBytes(safeSubject))}?=";
        return "From: " + from + "\r\n"
            + "To: " + to + "\r\n"
            + "Subject: " + encodedSubject + "\r\n"
            + "MIME-Version: 1.0\r\n"
            + "Content-Type: text/plain; charset=UTF-8\r\n"
            + "Content-Transfer-Encoding: 8bit\r\n"
            + "\r\n"
            + body;
    }

    private static bool IsAsciiOnly(string value) => value.All(character => character < 128);

    private static string Base64UrlEncode(string text) =>
        Convert.ToBase64String(Encoding.UTF8.GetBytes(text)).Replace('+', '-').Replace('/', '_').TrimEnd('=');

    private async Task SendAsync(string toEmail, string subject, string body, CancellationToken cancellationToken)
    {
        var config = ResolveConfig();
        var timeoutSeconds = ReadTimeoutSeconds();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
        try
        {
            var client = clientFactory.CreateClient();
            var accessToken = await GetAccessToken(config, client, timeout.Token);
            var raw = Base64UrlEncode(BuildMessage(config.From, toEmail, subject, body));

            using var request = new HttpRequestMessage(HttpMethod.Post, config.SendEndpoint);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            request.Content = new StringContent(JsonSerializer.Serialize(new { raw }), Encoding.UTF8, "application/json");

            using var response = await client.SendAsync(request, timeout.Token);
            if (!response.IsSuccessStatusCode)
            {
                // Sanitized: the provider's status code only — no body, credentials,
                // recipients, codes, or bodies.
                logger.LogWarning("Gmail email delivery failed: provider rejected the message with HTTP {StatusCode} after {LimitSeconds}s.", (int)response.StatusCode, timeoutSeconds);
                throw new InvalidOperationException("Email provider rejected the message.");
            }
        }
        catch (Exception exception) when (exception is not InvalidOperationException)
        {
            // Sanitized: the exception category and the bound — never payloads,
            // credentials, tokens, recipients, codes, or bodies.
            logger.LogWarning("Gmail email delivery failed: {Category} after {LimitSeconds}s.", CategoryFor(exception), timeoutSeconds);
            throw;
        }
    }

    // Normalizes the provider failure to a safe category name. Never logs
    // payloads, credentials, tokens, recipients, codes, or bodies.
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
