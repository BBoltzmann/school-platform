"use client";

import { DonutChart } from "./charts/donut-chart";
import {
  GroupedBarChart,
  GroupedBarLegend,
} from "./charts/grouped-bar-chart";
import {
  formatCurrencyShared,
  formatPercentShared,
  feeTypeColor,
} from "./fees-format";
import type { FeeItemCollection } from "@/types/fees";
import { WalletCards } from "lucide-react";

const headingId = "collections-by-fee-type";

type FeeCollectionsPanelProps = {
  collections: FeeItemCollection[];
  breakdownAvailable: boolean;
  totalBilled: number;
  totalCollected: number;
  totalOutstanding: number;
  unallocatedAmount: number;
};

/**
 * Finance dashboard panel: collections by fee type (donut), where the
 * outstanding balances are concentrated (grouped bars) and a readable
 * per-fee-type table with exact naira amounts.
 */
export function FeeCollectionsPanel({
  collections,
  breakdownAvailable,
  totalBilled,
  totalCollected,
  totalOutstanding,
  unallocatedAmount,
}: FeeCollectionsPanelProps) {
  const totalCollectedSum = collections.reduce(
    (sum, item) => sum + item.totalCollected,
    0
  );
  const totalCashReceived = totalCollectedSum + unallocatedAmount;

  const totalBilledSum = collections.reduce(
    (sum, item) => sum + item.totalBilled,
    0
  );

  const totalOutstandingSum = collections.reduce(
    (sum, item) => sum + item.totalOutstanding,
    0
  );
  const accountLevelReconciliation = totalOutstanding - totalOutstandingSum;

  const donutSlices = [
    ...collections
      .filter(item => item.totalCollected > 0)
      .map(item => ({
        label: item.feeItemName,
        value: item.totalCollected,
      })),
    ...(unallocatedAmount > 0
      ? [{ label: "Unallocated", value: unallocatedAmount }]
      : []),
  ];

  const chartGroups = collections.map(item => ({
    label: item.feeItemName,
    billed: item.totalBilled,
    collected: item.totalCollected,
    outstanding: item.totalOutstanding,
  }));

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-xl border bg-card p-5 shadow-sm"
    >
      <div className="mb-5 flex items-start gap-3">
        <WalletCards className="h-5 w-5 text-muted-foreground" />

        <div>
          <h2 id={headingId} className="font-semibold">
            Collections by Fee Type
          </h2>

          <p className="mt-1 text-xs text-muted-foreground">
            Fee-type collections are allocated payments; unallocated cash is shown separately.
          </p>
        </div>
      </div>

      {!breakdownAvailable ? (
        <div role="status" className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Fee-type breakdown unavailable. The overview totals remain available; refresh after the finance API is updated to see collections by fee type.
        </div>
      ) : collections.length === 0 && unallocatedAmount <= 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          No fee charges yet. Collections by fee type appear once student
          charges exist.
        </div>
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Collections donut */}
            <div
              role="figure"
              aria-label="Collections by fee type breakdown"
              className="flex flex-col items-center gap-4 rounded-lg border border-muted p-4"
            >
              <div className="w-full text-center text-sm font-medium">
                Collections by Fee Type
              </div>

              <DonutChart
                title="Collections by fee type"
                description={`Donut chart of collected amounts for ${collections.length} fee type${collections.length === 1 ? "" : "s"}.`}
                slices={donutSlices}
                centerLabel="Collected"
                centerValue={formatCurrencyShared(
                  totalCollected > 0
                    ? totalCollected
                    : totalCollectedSum
                )}
              />

              <ul className="w-full space-y-1.5" aria-label="Fee type collection shares">
                {collections.map((item, index) => {
                  const share =
                    totalCashReceived > 0
                      ? (item.totalCollected / totalCashReceived) * 100
                      : 0;

                  return (
                    <li
                      key={item.feeItemId}
                      className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1 text-xs"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span
                          aria-hidden="true"
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{
                            backgroundColor: feeTypeColor(index),
                          }}
                        />
                        <span className="truncate font-medium">
                          {item.feeItemName}
                        </span>
                      </span>

                      <span className="whitespace-nowrap text-right tabular-nums">
                        {formatCurrencyShared(item.totalCollected)}
                        <span className="ml-1.5 text-muted-foreground">
                          {formatPercentShared(share)}
                        </span>
                      </span>
                    </li>
                  );
                })}
                {unallocatedAmount > 0 && (
                  <li className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1 text-xs">
                    <span className="font-medium">Unallocated cash</span>
                    <span className="whitespace-nowrap text-right tabular-nums">
                      {formatCurrencyShared(unallocatedAmount)}
                      <span className="ml-1.5 text-muted-foreground">
                        {formatPercentShared((unallocatedAmount / totalCashReceived) * 100)}
                      </span>
                    </span>
                  </li>
                )}
              </ul>
            </div>

            {/* Outstanding concentration grouped bars */}
            <div
              role="figure"
              aria-label="Outstanding balance by fee type"
              className="flex flex-col gap-3 rounded-lg border border-muted p-4"
            >
              <div className="text-center text-sm font-medium">
                Outstanding by Fee Type
              </div>

              {chartGroups.length > 0 ? (
                <GroupedBarChart
                  title="Outstanding balance by fee type"
                  description="Grouped bars compare billed amounts, payments allocated to billed fees, and fee-level balances before student-level discounts and adjustments. Unallocated cash is reported separately above; account-level balance effects are reconciled in the table."
                  groups={chartGroups}
                />
              ) : (
                <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                  No fees are billed in this term; the cash received is unallocated.
                </p>
              )}

              <GroupedBarLegend
                description="Legend: Billed, Allocated collected, Outstanding"
              />
            </div>
          </div>

          {/* Readable table with exact amounts */}
          <div className="mt-5 overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">
                Collections and outstanding balances by fee type, in
                naira.
              </caption>

              <thead className="border-b bg-muted/40 text-left">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Fee type
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Billed
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Allocated collected
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Outstanding
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Collection rate
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y">
                {collections.map(item => (
                  <tr key={item.feeItemId}>
                    <td className="px-4 py-3">
                      <span className="font-medium">
                        {item.feeItemName}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatCurrencyShared(item.totalBilled)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatCurrencyShared(item.totalCollected)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-red-600">
                      {formatCurrencyShared(item.totalOutstanding)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatPercentShared(
                        item.totalBilled > 0
                          ? (item.totalCollected / item.totalBilled) * 100
                          : 0
                      )}
                    </td>
                  </tr>
                ))}

                {Math.abs(accountLevelReconciliation) > 0.0001 && (
                  <tr className="bg-muted/20">
                    <td className="px-4 py-3 text-muted-foreground" colSpan={3}>
                      Account-level discounts, adjustments and credits (not attributed to a fee type)
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatCurrencyShared(accountLevelReconciliation)}
                    </td>
                    <td className="px-4 py-3 text-right text-muted-foreground">—</td>
                  </tr>
                )}
                <tr className="border-t-2 bg-muted/30 font-semibold">
                  <td className="px-4 py-3">Total</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatCurrencyShared(
                      totalBilled > 0 ? totalBilled : totalBilledSum
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatCurrencyShared(totalCollectedSum)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatCurrencyShared(
                      totalOutstanding > 0
                        ? totalOutstanding
                        : totalOutstandingSum
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatPercentShared(
                      (totalBilled > 0 ? totalBilled : totalBilledSum) > 0
                        ? ((totalCollected > 0
                            ? totalCollected
                            : totalCollectedSum) /
                            (totalBilled > 0
                              ? totalBilled
                              : totalBilledSum)) *
                            100
                        : 0
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
