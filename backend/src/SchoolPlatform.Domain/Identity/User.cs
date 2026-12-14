using SchoolPlatform.Domain.Common;

namespace SchoolPlatform.Domain.Identity;

public sealed class User : Entity
{
    private User()
    {
    }

    public User(
        string email,
        string firstName,
        string lastName)
    {
        if (string.IsNullOrWhiteSpace(email))
            throw new ArgumentException(
                "Email is required.",
                nameof(email));

        if (string.IsNullOrWhiteSpace(firstName))
            throw new ArgumentException(
                "First name is required.",
                nameof(firstName));

        if (string.IsNullOrWhiteSpace(lastName))
            throw new ArgumentException(
                "Last name is required.",
                nameof(lastName));

        Email = email.Trim().ToLowerInvariant();
        FirstName = firstName.Trim();
        LastName = lastName.Trim();
    }

    public string Email { get; private set; } = string.Empty;

    public string FirstName { get; private set; } = string.Empty;

    public string LastName { get; private set; } = string.Empty;

    public string? PasswordHash { get; private set; }

    public string? SecurityStamp { get; private set; }

    public bool IsActive { get; private set; } = true;

    public ICollection<TenantMembership> Memberships { get; private set; }
        = new List<TenantMembership>();

    /// <summary>
    /// Updates personal first/last name with the same rules as creation.
    /// This is the only personal identity the self-service profile endpoint
    /// changes; tenant-mandatory fields are not affected.
    /// </summary>
    public void UpdatePersonalDetails(string firstName, string lastName)
    {
        if (string.IsNullOrWhiteSpace(firstName))
            throw new ArgumentException("First name is required.", nameof(firstName));

        if (string.IsNullOrWhiteSpace(lastName))
            throw new ArgumentException("Last name is required.", nameof(lastName));

        if (firstName.Trim().Length > 100)
            throw new ArgumentException("First name cannot exceed 100 characters.", nameof(firstName));

        if (lastName.Trim().Length > 100)
            throw new ArgumentException("Last name cannot exceed 100 characters.", nameof(lastName));

        FirstName = firstName.Trim();
        LastName = lastName.Trim();
    }

    public void SetPasswordHash(string passwordHash)
    {
        if (string.IsNullOrWhiteSpace(passwordHash))
            throw new ArgumentException(
                "Password hash is required.",
                nameof(passwordHash));

        PasswordHash = passwordHash;
        SecurityStamp = Guid.NewGuid().ToString("N");
    }

    public void Deactivate()
    {
        IsActive = false;
    }
}
