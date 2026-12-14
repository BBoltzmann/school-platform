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
  netPayable: number;
  settledCharges: number;
  unallocatedCashApplied: number;
  totalDiscounts: number;
  debitAdjustments: number;
  creditAdjustments: number;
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
  netPayable,
  settledCharges,
  unallocatedCashApplied,
  totalDiscounts,
  debitAdjustments,
  creditAdjustments,
}: FeeCollectionsPanelProps) {
  const totalCollectedSum = collections.reduce(
    (sum, item) => sum + item.totalCollected,
    0
  );
  const totalCashReceived = totalCollected;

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

  const accountReconciliationSlices = [
    { label: "Allocated payments settling net charges", value: settledCharges, color: "#15803d" },
    { label: "Positive outstanding receivables", value: totalOutstanding, color: "#dc2626" },
    { label: "Unallocated cash applied to own account", value: unallocatedCashApplied, color: "#d97706" },
  ].filter(slice => slice.value > 0);
  const chartSlicesTotal = accountReconciliationSlices.reduce((sum, slice) => sum + slice.value, 0);
  const chartReconciles = Math.abs(chartSlicesTotal - netPayable) < 0.01;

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
            Fee-type collections are payments allocated to charges. Unallocated cash is shown separately and is not counted as settled fees. Fee-type outstanding is before student-level discounts, adjustments and credits; the overall outstanding total is the sum of positive student-account balances after those effects.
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
                centerLabel="Cash received"
                centerValue={formatCurrencyShared(totalCashReceived)}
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

          <section className="mt-5 rounded-lg border border-muted p-4" aria-labelledby="net-payable-chart-title">
            <div className="mb-4">
              <h3 id="net-payable-chart-title" className="text-center text-sm font-semibold">Net Payable Reconciliation</h3>
              <p className="mt-1 text-center text-xs text-muted-foreground">Mutually exclusive account-level components. Gross billed {formatCurrencyShared(totalBilled)} · discounts {formatCurrencyShared(totalDiscounts)} · debit adjustments {formatCurrencyShared(debitAdjustments)} · credit adjustments {formatCurrencyShared(creditAdjustments)}.</p>
            </div>
            {!chartReconciles ? (
              <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-center text-sm text-amber-900">Reconciliation chart unavailable: net payable does not equal its disclosed components ({formatCurrencyShared(netPayable)} versus {formatCurrencyShared(chartSlicesTotal)}). No chart values were adjusted.</p>
            ) : (
              <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <DonutChart title="Net payable reconciliation" description={`Net payable of ${formatCurrencyShared(netPayable)} is reconciled from allocated payments settling charges, positive outstanding receivables, and unallocated cash applied to the same student's own account. Student credits are excluded from settled charges and do not offset other students' debts.`} slices={accountReconciliationSlices} centerLabel="Net payable" centerValue={formatCurrencyShared(netPayable)} />
                <ul className="space-y-2" aria-label="Net payable reconciliation legend">
                  {accountReconciliationSlices.map(slice => <li key={slice.label} className="flex items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2 text-sm"><span className="flex items-center gap-2"><span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: slice.color }} />{slice.label}</span><span className="whitespace-nowrap text-right tabular-nums">{formatCurrencyShared(slice.value)} <span className="text-muted-foreground">{formatPercentShared(netPayable > 0 ? slice.value / netPayable * 100 : 0)}</span></span></li>)}
                  <li className="border-t pt-2 text-xs text-muted-foreground">Cash received {formatCurrencyShared(totalCashReceived)} · unallocated balance/credit {formatCurrencyShared(unallocatedAmount)} (not counted as settled charges).</li>
                </ul>
              </div>
            )}
          </section>

          {/* Readable table with exact amounts */}
          <div className="mt-5 overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">
                Fee-type collections and pre-adjustment outstanding by fee type, in naira. The overall student-account outstanding total is shown after discounts, adjustments and account credits.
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
                    Pre-adjustment outstanding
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
                      Reconciliation: net change from fee-level balances to positive student-account receivables (account credits cannot offset another student’s debt)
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
                    {formatCurrencyShared(totalBilled)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatCurrencyShared(totalCollectedSum)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatCurrencyShared(totalOutstanding)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatPercentShared(
                      totalBilled > 0
                        ? (totalCollectedSum / totalBilled) * 100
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
