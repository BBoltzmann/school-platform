import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const root = new URL("../src/", import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), "utf8");

test("overview page renders the collections panel with the top-outstanding grid", () => {
  const page = read("components/fees/fees-overview.tsx");
  assert.match(page, /FeeCollectionsPanel/);
  assert.match(page, /collectionsByFeeItem/);
  // the existing OutstandingTable + RecentPayments grid is retained below it
  assert.match(page, /OutstandingTable/);
  assert.match(page, /RecentPayments/);
});

test("missing collections breakdown is unavailable, not presented as zero", () => {
  const overview = read("components/fees/fees-overview.tsx");
  const panel = read("components/fees/fees-collections-panel.tsx");
  assert.match(overview, /Array\.isArray\(overview\.collectionsByFeeItem\)/);
  assert.match(panel, /!breakdownAvailable/);
  assert.match(panel, /Fee-type breakdown unavailable/);
});

test("collections panel carries accessible charts and an exact-amounts table", () => {
  const panel = read("components/fees/fees-collections-panel.tsx");
  // accessible section heading tied to its aria-labelledby
  assert.match(panel, /aria-labelledby=\{headingId\}/);
  assert.match(panel, /id=\{headingId\}/);
  // table columns with exact naira amounts
  assert.match(panel, /Fee type/);
  assert.match(panel, /Billed/);
  assert.match(panel, /Collected/);
  assert.match(panel, /Outstanding/);
  assert.match(panel, /Collection rate/);
  assert.match(panel, /Pre-adjustment outstanding/);
  assert.match(panel, /overall outstanding total is the sum of positive student-account balances/);
  assert.match(panel, /totalCollectedSum \/ totalBilled/);
  assert.match(panel, /formatCurrencyShared\(totalOutstanding\)/);
  assert.match(panel, /formatCurrencyShared\(totalCollectedSum\)/);
  assert.match(panel, /<caption className="sr-only"/);
  // naira formatting is shared with the rest of the workspace
  assert.match(panel, /formatCurrencyShared/);
  // both charts are wired into the panel
  assert.match(panel, /<DonutChart/);
  assert.match(panel, /<GroupedBarChart/);
});

test("donut chart is an SVG with an accessible name and a readable legend", () => {
  const chart = read("components/fees/charts/donut-chart.tsx");
  assert.match(chart, /<svg/);
  assert.match(chart, /role="img"/);
  assert.match(chart, /aria-label/);
  assert.match(chart, /strokeDasharray/);
});

test("grouped bar chart is an accessible SVG with a baseline and per-bar titles", () => {
  const chart = read("components/fees/charts/grouped-bar-chart.tsx");
  assert.match(chart, /<svg/);
  assert.match(chart, /role="img"/);
  assert.match(chart, /aria-label/);
  assert.match(chart, /<line/);
  assert.match(chart, /stroke="#94a3b8"/);
  assert.match(chart, /<title>/);
  assert.match(chart, /<rect/);
  assert.match(chart, /<text/);
});

test("naira formatting helper matches the workspace conventions", () => {
  const format = read("components/fees/fees-format.ts");
  assert.match(format, /currency: "NGN"/);
  assert.match(format, /minimumFractionDigits: 2/);
  assert.match(format, /maximumFractionDigits: 2/);
  assert.match(format, /FEE_TYPE_PALETTE/);
});
