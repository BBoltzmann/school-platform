using Microsoft.EntityFrameworkCore;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.Infrastructure.Fees;

public static class StudentLedgerLock
{
    // Call inside a read-committed transaction before reading account balances.
    public static async Task AcquireAsync(SchoolPlatformDbContext db, Guid tenantId, Guid studentId, CancellationToken ct)
    {
        if (db.Database.IsNpgsql())
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM students WHERE \"Id\" = {studentId} AND \"TenantId\" = {tenantId} FOR UPDATE", ct);
    }
}
