using SchoolPlatform.Domain.Common;

namespace SchoolPlatform.Domain.Fees;

public sealed class SchoolCashEntry : TenantEntity
{
    private SchoolCashEntry() { }

    public SchoolCashEntry(Guid tenantId, Guid requestId, DateOnly date, string direction,
        string category, string description, decimal amount, string? reference)
    {
        TenantId = tenantId;
        RequestId = requestId;
        Date = date;
        Direction = direction;
        Category = category;
        Description = description;
        Amount = amount;
        Reference = reference;
    }

    public Guid RequestId { get; private set; }
    public DateOnly Date { get; private set; }
    public string Direction { get; private set; } = "";
    public string Category { get; private set; } = "";
    public string Description { get; private set; } = "";
    public decimal Amount { get; private set; }
    public string? Reference { get; private set; }
    public DateTime? VoidedAtUtc { get; private set; }
    public void Void() => VoidedAtUtc = DateTime.UtcNow;
}
