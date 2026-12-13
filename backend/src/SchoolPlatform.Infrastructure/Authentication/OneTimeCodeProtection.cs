using System.Security.Cryptography;
using System.Text;
using SchoolPlatform.Application.Authentication;
using SchoolPlatform.Domain.Identity;

namespace SchoolPlatform.Infrastructure.Authentication;

// Keyed storage for 6-digit staff one-time codes. A raw code is what travels in
// the emailed message; the database stores only the HMAC-SHA256 of the code
// (keyed by a deployment-only secret, purpose-tagged), and never the raw value.
// The raw code is never logged, returned, or stored.
public sealed class OneTimeCodeProtection : IOneTimeCodeProtection
{
    public const int MaxAttempts = 5;
    public const int CodeDigits = 6;
    public const int ExpiryMinutes = 10;
    public const int ResendCooldownSeconds = 60;
    public const int MaxSendsPerHour = 10;
    private const int MinKeyLength = 32;

    private readonly byte[]? key;

    public OneTimeCodeProtection() : this(Environment.GetEnvironmentVariable) { }

    public OneTimeCodeProtection(Func<string, string?> readEnvironment)
    {
        var configured = readEnvironment("ONE_TIME_CODE_HMAC_KEY");
        if (string.IsNullOrWhiteSpace(configured) || configured.Length < MinKeyLength || configured.Length > 1024)
        {
            key = null;
            return;
        }
        key = Encoding.UTF8.GetBytes(configured);
    }

    public bool IsConfigured => key is not null;

    public string Protect(string code)
    {
        if (key is null) throw new InvalidOperationException("One-time code protection is unavailable.");
        using var hmac = new HMACSHA256(key);
        // The purpose tag is part of the HMAC input so a reset-link token can
        // never hash identically to a staff one-time code, and vice versa.
        return Convert.ToHexString(hmac.ComputeHash(Encoding.UTF8.GetBytes($"{PasswordResetPurposes.OneTimeCode}\0{code}")));
    }

    public bool Verify(string submitted, string storedHash)
    {
        if (key is null || string.IsNullOrWhiteSpace(storedHash)) return false;
        var submittedHash = Protect(submitted);
        var submittedBytes = Convert.FromHexString(submittedHash);
        var storedBytes = Convert.FromHexString(storedHash);
        return submittedBytes.Length == storedBytes.Length
            && CryptographicOperations.FixedTimeEquals(submittedBytes, storedBytes);
    }
}
