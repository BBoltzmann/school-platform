namespace SchoolPlatform.Application.Authentication;

// Keyed storage for short staff one-time codes. The raw code is emailed to the
// staff member's own mailbox and entered in the staff reset form; only the
// keyed hash is stored. The key is read exclusively from the environment.
public interface IOneTimeCodeProtection
{
    bool IsConfigured { get; }
    string Protect(string code);
    bool Verify(string submitted, string storedHash);
}
