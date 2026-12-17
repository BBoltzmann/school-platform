using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace SchoolPlatform.Infrastructure.Persistence.Migrations;

[DbContext(typeof(SchoolPlatformDbContext))]
[Migration("20261217100000_AddStudentSubjectOfferingChanges")]
public sealed class AddStudentSubjectOfferingChanges : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable("student_subject_offering_changes", table => new
        {
            Id = table.Column<Guid>(type: "uuid", nullable: false),
            TenantId = table.Column<Guid>(type: "uuid", nullable: false),
            EnrollmentId = table.Column<Guid>(type: "uuid", nullable: false),
            ClassGroupId = table.Column<Guid>(type: "uuid", nullable: false),
            AcademicTermId = table.Column<Guid>(type: "uuid", nullable: false),
            SubjectId = table.Column<Guid>(type: "uuid", nullable: false),
            Selection = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false),
            ActorId = table.Column<Guid>(type: "uuid", nullable: false),
            Reason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
            CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
            UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
        }, constraints: table =>
        {
            table.PrimaryKey("PK_student_subject_offering_changes", x => x.Id);
            table.ForeignKey("FK_offering_change_enrollment", x => x.EnrollmentId, "student_enrollments", "Id", onDelete: ReferentialAction.Restrict);
            table.ForeignKey("FK_offering_change_term", x => x.AcademicTermId, "academic_terms", "Id", onDelete: ReferentialAction.Restrict);
            table.ForeignKey("FK_offering_change_subject", x => x.SubjectId, "subjects", "Id", onDelete: ReferentialAction.Restrict);
        });
        migrationBuilder.CreateIndex("IX_student_offering_context", "student_subject_offering_changes", new[] { "TenantId", "EnrollmentId", "ClassGroupId", "AcademicTermId", "SubjectId", "CreatedAtUtc" });
        foreach (var column in new[] { "EnrollmentId", "AcademicTermId", "SubjectId" })
            migrationBuilder.CreateIndex($"IX_student_subject_offering_changes_{column}", "student_subject_offering_changes", column);
    }

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.DropTable("student_subject_offering_changes");
}
