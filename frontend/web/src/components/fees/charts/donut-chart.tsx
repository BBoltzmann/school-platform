"use client";

import { feeTypeColor } from "../fees-format";

export type DonutSlice = {
  label: string;
  value: number;
  color?: string;
};

const SIZE = 168;
const RADIUS = 62;
const STROKE = 22;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * Accessible SVG donut chart.
 *
 * The slices are role="img" with a native <title> and a sr-only
 * summary so screen readers announce the state of the chart, not just
 * the bare ring. The center shows the exact formatted total so the
 * headline figure is readable without inspecting the legend.
 */
export function DonutChart({
  title,
  description,
  slices,
  centerLabel,
  centerValue,
}: {
  title: string;
  description: string;
  slices: DonutSlice[];
  centerLabel: string;
  centerValue: string;
}) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const safeTotal = total > 0 ? total : 1;

  let offset = 0;
  const arcs = slices.map((slice, index) => {
    const fraction = safeTotal > 0 ? slice.value / safeTotal : 0;
    const length = fraction * CIRCUMFERENCE;
    const start = offset;
    offset += length;
    return { ...slice, color: slice.color ?? feeTypeColor(index), start, length };
  });

  return (
    <figure className="flex flex-col items-center gap-2">
      <div className="relative">
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          role="img"
          aria-label={`${title}. ${description}`}
          className="h-44 w-44"
        >
          <title>{title}</title>
          <desc>{description}</desc>

          <g transform={`translate(${SIZE / 2}, ${SIZE / 2})`}>
            <circle
              r={RADIUS}
              fill="none"
              stroke="#e2e8f0"
              strokeWidth={STROKE}
            />

            {total > 0 ? (
              arcs.map(arc => (
                <circle
                  key={arc.label}
                  r={RADIUS}
                  fill="none"
                  stroke={arc.color}
                  strokeWidth={STROKE}
                  strokeDasharray={`${arc.length} ${CIRCUMFERENCE - arc.length}`}
                  strokeDashoffset={-arc.start}
                  transform="rotate(-90)"
                  opacity={arc.length > 0 ? 1 : 0}
                >
                  <title>{`${arc.label}: ₦${arc.value.toLocaleString()} (${Math.round((arc.value / safeTotal) * 100)}%)`}</title>
                </circle>
              ))
            ) : null}
          </g>
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
            {centerLabel}
          </div>
          <div className="text-lg font-bold leading-tight">
            {centerValue}
          </div>
        </div>
      </div>

      <figcaption className="sr-only">
        {title}: {description}
      </figcaption>
    </figure>
  );
}
