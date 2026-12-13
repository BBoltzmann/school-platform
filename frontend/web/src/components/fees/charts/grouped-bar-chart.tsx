"use client";

import { SERIES_COLORS } from "../fees-format";

export type GroupedBarGroup = {
  label: string;
  billed: number;
  collected: number;
  outstanding: number;
};

const HEIGHT = 168;
const GROUP_WIDTH = 108;
const BAR_WIDTH = 20;
const BAR_GAP = 5;
const BASELINE = HEIGHT - 8;

/**
 * Accessible SVG grouped-bar chart.
 *
 * One group per fee type, three series per group: Billed, Collected
 * and Outstanding. The baseline is a real line and each bar carries a
 * <title> so the exact value is reachable without interacting with the
 * chart. The adjacent data table carries the same numbers as text.
 */
export function GroupedBarChart({
  title,
  description,
  groups,
}: {
  title: string;
  description: string;
  groups: GroupedBarGroup[];
}) {
  if (groups.length === 0) {
    return null;
  }

  const maxValue = Math.max(
    1,
    ...groups.flatMap(g => [g.billed, g.collected, g.outstanding])
  );

  const chartWidth = groups.length * GROUP_WIDTH;

  return (
    <figure className="flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${chartWidth} ${HEIGHT}`}
        role="img"
        aria-label={`${title}. ${description}`}
        className="w-full"
      >
        <title>{title}</title>
        <desc>{description}</desc>

        <line
          x1={0}
          y1={BASELINE}
          x2={chartWidth}
          y2={BASELINE}
          stroke="#94a3b8"
          strokeWidth={1.5}
        />

        {groups.map((group, groupIndex) => {
          const centerX = groupIndex * GROUP_WIDTH + GROUP_WIDTH / 2;
          const series = [
            { value: group.billed, color: SERIES_COLORS.billed, key: "billed", label: "Billed" },
            { value: group.collected, color: SERIES_COLORS.collected, key: "collected", label: "Collected" },
            { value: group.outstanding, color: SERIES_COLORS.outstanding, key: "outstanding", label: "Outstanding" },
          ];

          return (
            <g key={group.label}>
              {series.map((bar, barIndex) => {
                const barHeight = Math.max(
                  2,
                  (bar.value / maxValue) * (BASELINE - 10)
                );
                const x =
                  centerX - ((3 * BAR_WIDTH + 2 * BAR_GAP) / 2) + barIndex * (BAR_WIDTH + BAR_GAP);

                return (
                  <rect
                    key={bar.key}
                    x={x}
                    y={BASELINE - barHeight}
                    width={BAR_WIDTH}
                    height={barHeight}
                    fill={bar.color}
                    rx={2}
                  >
                    <title>{`${group.label} · ${bar.label}: ${bar.value.toLocaleString()}`}</title>
                  </rect>
                );
              })}

              <text
                x={centerX}
                y={BASELINE + 7}
                textAnchor="middle"
                fontSize={9}
                fill="#64748b"
              >
                {group.label.length > 14
                  ? `${group.label.slice(0, 13)}…`
                  : group.label}
              </text>
            </g>
          );
        })}
      </svg>

      <figcaption className="sr-only">
        {title}: {description}
      </figcaption>
    </figure>
  );
}

/**
 * Series legend shared by the grouped-bar chart. Rendered as a
 * native <ul> below the SVG so the legend is readable as text.
 */
export function GroupedBarLegend({
  description,
}: {
  description: string;
}) {
  const entries = [
    { label: "Billed", color: SERIES_COLORS.billed },
    { label: "Collected", color: SERIES_COLORS.collected },
    { label: "Outstanding", color: SERIES_COLORS.outstanding },
  ];

  return (
    <ul className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
      <span className="sr-only">{description}</span>
      {entries.map(entry => (
        <li key={entry.label} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-sm"
            style={{ backgroundColor: entry.color }}
          />
          {entry.label}
        </li>
      ))}
    </ul>
  );
}
