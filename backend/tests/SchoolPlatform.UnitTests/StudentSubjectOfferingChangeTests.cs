using SchoolPlatform.Domain.Academics;

namespace SchoolPlatform.UnitTests;

public sealed class StudentSubjectOfferingChangeTests
{
    [Fact]
    public void RevisionTimestampSortsAfterPreviousWithPostgresPrecisionEvenIfClockIsBehind()
    {
        var change = new StudentSubjectOfferingChange(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(),
            Guid.NewGuid(), "Include", Guid.NewGuid(), "Fictional test");
        var future = DateTime.UtcNow.AddDays(2);
        change.EnsureCreatedAfter(future);
        Assert.True(change.CreatedAtUtc >= future.AddTicks(10));
    }

    [Fact]
    public void RevisionTimestampDoesNotMoveBackwardsWhenPreviousIsEarlier()
    {
        var change = new StudentSubjectOfferingChange(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(),
            Guid.NewGuid(), "Include", Guid.NewGuid(), "Fictional test");
        var created = change.CreatedAtUtc;
        change.EnsureCreatedAfter(created.AddDays(-1));
        Assert.Equal(created, change.CreatedAtUtc);
    }
}
