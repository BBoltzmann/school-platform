using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace SchoolPlatform.Infrastructure.Persistence.Migrations;

[DbContext(typeof(SchoolPlatformDbContext))]
[Migration("20261217070000_AddSchoolCashEntries")]
public sealed class AddSchoolCashEntries : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable("school_cash_entries", table => new
        {
            Id = table.Column<Guid>(type: "uuid", nullable: false),
            TenantId = table.Column<Guid>(type: "uuid", nullable: false),
            RequestId = table.Column<Guid>(type: "uuid", nullable: false),
            Date = table.Column<DateOnly>(type: "date", nullable: false),
            Direction = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false),
            Category = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
            Description = table.Column<string>(type: "character varying(250)", maxLength: 250, nullable: false),
            Amount = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false),
            Reference = table.Column<string>(type: "character varying(150)", maxLength: 150, nullable: true),
            VoidedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
            CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
            UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
        }, constraints: table =>
        {
            table.PrimaryKey("PK_school_cash_entries", x => x.Id);
            table.ForeignKey("FK_school_cash_entries_tenants_TenantId", x => x.TenantId, "tenants", "Id", onDelete: ReferentialAction.Restrict);
            table.CheckConstraint("CK_school_cash_amount", "\"Amount\" > 0");
            table.CheckConstraint("CK_school_cash_direction", "\"Direction\" IN ('Income', 'Expense')");
        });
        migrationBuilder.CreateIndex("IX_school_cash_entries_TenantId_RequestId", "school_cash_entries", new[] { "TenantId", "RequestId" }, unique: true);
        migrationBuilder.CreateIndex("IX_school_cash_entries_TenantId_Date", "school_cash_entries", new[] { "TenantId", "Date" });
    }

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.DropTable("school_cash_entries");
}
