using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using SchoolPlatform.Domain.Fees;
using SchoolPlatform.Domain.Tenancy;

namespace SchoolPlatform.Infrastructure.Persistence.Configurations.Fees;

public sealed class SchoolCashEntryConfiguration : IEntityTypeConfiguration<SchoolCashEntry>
{
    public void Configure(EntityTypeBuilder<SchoolCashEntry> builder)
    {
        builder.ToTable("school_cash_entries", table =>
        {
            table.HasCheckConstraint("CK_school_cash_amount", "\"Amount\" > 0");
            table.HasCheckConstraint("CK_school_cash_direction", "\"Direction\" IN ('Income', 'Expense')");
        });
        builder.Property(x => x.Direction).HasMaxLength(8).IsRequired();
        builder.Property(x => x.Category).HasMaxLength(80).IsRequired();
        builder.Property(x => x.Description).HasMaxLength(250).IsRequired();
        builder.Property(x => x.Reference).HasMaxLength(150);
        builder.Property(x => x.Amount).HasPrecision(18, 2);
        builder.Property(x => x.VoidedAtUtc).IsConcurrencyToken();
        builder.HasIndex(x => new { x.TenantId, x.RequestId }).IsUnique();
        builder.HasIndex(x => new { x.TenantId, x.Date });
        builder.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
    }
}
