using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using SchoolPlatform.Infrastructure.Persistence;

#nullable disable

namespace SchoolPlatform.Infrastructure.Persistence.Migrations
{
    [DbContext(typeof(SchoolPlatformDbContext))]
    [Migration("20261213100000_AddPurposeAndAttemptsToPasswordResetTokens")]
    public sealed class AddPurposeAndAttemptsToPasswordResetTokens : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(name: "Purpose", table: "password_reset_tokens",
                type: "character varying(64)", maxLength: 64, nullable: false, defaultValue: "reset-link");

            migrationBuilder.AddColumn<int>(name: "Attempts", table: "password_reset_tokens",
                type: "integer", nullable: false, defaultValue: 0);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "Attempts", table: "password_reset_tokens");
            migrationBuilder.DropColumn(name: "Purpose", table: "password_reset_tokens");
        }
    }
}
