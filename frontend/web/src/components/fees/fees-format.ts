/**
 * Shared formatting and palette helpers for the fees dashboard.
 *
 * Keeps the naira formatting consistent with the rest of the fees
 * workspace (Intl, en-NG, NGN), preserving stored kobo to two decimals.
 */
export function formatCurrencyShared(value: number) {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatPercentShared(value: number) {
  if (!Number.isFinite(value)) value = 0;
  return `${new Intl.NumberFormat("en-GB", {
    maximumFractionDigits: 1,
  }).format(value)}%`;
}

/**
 * Distinct, colour-blind-friendly categorical palette for fee-type
 * charts. The donut and grouped-bar charts index into this by fee-item
 * order so the same fee item keeps a stable colour across both charts.
 */
export const FEE_TYPE_PALETTE = [
  "#0f766e",
  "#2563eb",
  "#d97706",
  "#7c3aed",
  "#dc2626",
  "#0891b2",
  "#65a30d",
  "#be185d",
  "#4f46e5",
  "#0e7490",
];

export function feeTypeColor(index: number) {
  return FEE_TYPE_PALETTE[index % FEE_TYPE_PALETTE.length];
}

export const SERIES_COLORS = {
  billed: "#475569",
  collected: "#0f766e",
  outstanding: "#dc2626",
};
