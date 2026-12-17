using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using SchoolPlatform.Domain.Academics;
using SchoolPlatform.Domain.Students;

namespace SchoolPlatform.Infrastructure.Persistence.Configurations;

public sealed class StudentSubjectOfferingChangeConfiguration : IEntityTypeConfiguration<StudentSubjectOfferingChange>
{
    public void Configure(EntityTypeBuilder<StudentSubjectOfferingChange> builder)
    {
        builder.ToTable("student_subject_offering_changes");
        builder.Property(x => x.Selection).HasMaxLength(8).IsRequired();
        builder.Property(x => x.Reason).HasMaxLength(500).IsRequired();
        builder.HasIndex(x => new { x.TenantId, x.EnrollmentId, x.ClassGroupId, x.AcademicTermId, x.SubjectId, x.CreatedAtUtc })
            .HasDatabaseName("IX_student_offering_context");
        builder.HasOne<StudentEnrollment>().WithMany().HasForeignKey(x => x.EnrollmentId).HasConstraintName("FK_offering_change_enrollment").OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<AcademicTerm>().WithMany().HasForeignKey(x => x.AcademicTermId).HasConstraintName("FK_offering_change_term").OnDelete(DeleteBehavior.Restrict);
        builder.HasOne<Subject>().WithMany().HasForeignKey(x => x.SubjectId).HasConstraintName("FK_offering_change_subject").OnDelete(DeleteBehavior.Restrict);
    }
}
