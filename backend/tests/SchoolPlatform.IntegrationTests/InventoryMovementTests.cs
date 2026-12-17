using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SchoolPlatform.Application.Common.Security;
using SchoolPlatform.Application.Inventory;
using SchoolPlatform.Domain.Inventory;
using SchoolPlatform.Infrastructure.Inventory;
using SchoolPlatform.Infrastructure.Persistence;

namespace SchoolPlatform.IntegrationTests;

public sealed class InventoryMovementTests
{
    [PostgresTimetableFact]
    public async Task ConcurrentIssuesCannotOversellAndInvalidDirectionsLeaveNoLedgerEntry()
    {
        using var factory = new AuthenticationFactory();
        await factory.InitializeAsync();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>();
        var tenant = await db.Tenants.SingleAsync();
        var context = new Tenant(tenant.Id);
        var category = new InventoryCategory(tenant.Id, "Synthetic supplies", null);
        var item = new InventoryItem(tenant.Id, category.Id, "Workbook", "each", null, false);
        var variant = new InventoryItemVariant(tenant.Id, item.Id, "Standard", null, 2m, null, null);
        var location = new InventoryLocation(tenant.Id, "Store", null);
        var other = new InventoryLocation(tenant.Id, "Office", null);
        db.AddRange(category, item, variant, location, other);
        await db.SaveChangesAsync();
        var service = new InventoryService(db, context);
        CreateStockMovementRequest Movement(string type, decimal quantity, Guid? from, Guid? to) =>
            new(variant.Id, type, quantity, from, to, null, null, null, null, null, null, null);
        await service.CreateMovementAsync(Movement("StockIn", 10m, null, location.Id));
        await Assert.ThrowsAsync<InvalidOperationException>(() => service.CreateMovementAsync(Movement("Issue", 2m, location.Id, other.Id)));
        await Assert.ThrowsAsync<InvalidOperationException>(() => service.CreateMovementAsync(Movement("StockIn", .0005m, null, location.Id)));

        async Task<bool> Issue()
        {
            using var concurrentScope = factory.Services.CreateScope();
            var stock = new InventoryService(concurrentScope.ServiceProvider.GetRequiredService<SchoolPlatformDbContext>(), context);
            try { await stock.CreateMovementAsync(Movement("Issue", 7m, location.Id, null)); return true; }
            catch (InvalidOperationException) { return false; }
        }
        Assert.Single((await Task.WhenAll(Issue(), Issue())).Where(x => x));
        Assert.Equal(2, await db.InventoryTransactions.CountAsync(x => x.InventoryItemVariantId == variant.Id));
        Assert.Equal(3m, await db.InventoryStockBalances.AsNoTracking().Where(x => x.InventoryItemVariantId == variant.Id).Select(x => x.Quantity).SingleAsync());
    }

    private sealed record Tenant(Guid TenantId) : ITenantContext
    {
        public string TenantSlug => "antioch-college";
    }
}
