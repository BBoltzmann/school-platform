using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
namespace SchoolPlatform.Infrastructure.Persistence.Migrations;
[DbContext(typeof(SchoolPlatformDbContext))]
[Migration("20261214070000_AddParallelChoiceDraft")]
public sealed class AddParallelChoiceDraft : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.AddColumn<bool>(
        name: "IsDraft", table: "parallel_subject_groups", type: "boolean", nullable: false, defaultValue: false);
    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.DropColumn("IsDraft", "parallel_subject_groups");
}
