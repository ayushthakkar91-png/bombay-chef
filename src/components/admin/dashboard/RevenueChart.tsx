"use client";

import { useState } from "react";

type Day = { label: string; value: number };

/**
 * Values arrive as pence and are formatted here, inside the client bundle.
 *
 * This deliberately does not take a `format` prop. A Server Component
 * cannot hand a function across the client boundary — React cannot
 * serialize it — and doing so fails the whole page at request time with a
 * bare "A server error occurred", which is a long way from the cause.
 */
const gbp = (pence: number) => `£${Math.round(pence / 100).toLocaleString("en-GB")}`;

/**
 * Revenue over time, with a readout.
 *
 * The previous chart put the figure in a `title` attribute, so reading one
 * day meant hovering and waiting for the browser tooltip. Here the whole
 * row is a hover target and the value is written above the chart, where it
 * can be read at a glance. The dashed rule is the daily average, which is
 * the thing a manager actually compares a day against.
 */
export function RevenueChart({
  data,
  height = 220,
}: {
  data: Day[];
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-1 px-5 py-14 text-center" style={{ minHeight: height }}>
        <p className="text-sm font-medium text-text">No revenue yet</p>
        <p className="max-w-xs text-xs text-body">Paid orders appear here the day they are placed.</p>
      </div>
    );
  }

  const max = Math.max(1, ...data.map((d) => d.value));
  const total = data.reduce((s, d) => s + d.value, 0);
  const avg = total / data.length;
  const shown = hover === null ? data[data.length - 1] : data[hover];
  const isLatest = hover === null;

  return (
    <div className="px-5 pb-5 pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div>
          <p className="text-2xl font-semibold tabular-nums leading-none text-text">{gbp(shown.value)}</p>
          <p className="mt-1 text-xs text-body">
            {shown.label}
            {isLatest && <span className="text-body/60"> · latest</span>}
          </p>
        </div>
        <p className="text-xs text-body/70">
          Daily average <span className="font-medium tabular-nums text-body">{gbp(Math.round(avg))}</span>
        </p>
      </div>

      <div
        className="relative mt-4"
        style={{ height }}
        onMouseLeave={() => setHover(null)}
      >
        {/* Daily average. A day is read against this line, not against zero. */}
        <div
          className="pointer-events-none absolute inset-x-0 border-t border-dashed border-body/25"
          style={{ bottom: `${Math.min(100, (avg / max) * 100)}%` }}
          aria-hidden
        />
        <div className="flex h-full items-end gap-px">
          {data.map((d, i) => {
            const active = hover === i;
            return (
              <div
                key={`${d.label}-${i}`}
                className="group relative flex h-full min-w-[5px] flex-1 cursor-default items-end"
                onMouseEnter={() => setHover(i)}
              >
                <div
                  className="w-full origin-bottom rounded-t-[3px] bg-brass/55 transition-colors duration-150 group-hover:bg-brass motion-safe:animate-[grow-up_600ms_cubic-bezier(0.16,1,0.3,1)_both]"
                  style={{
                    height: `${Math.max(2, (d.value / max) * 100)}%`,
                    animationDelay: `${Math.min(i * 14, 420)}ms`,
                    backgroundColor: active ? "var(--brass)" : undefined,
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-2 flex justify-between text-[11px] text-body/70">
        <span>{data[0].label}</span>
        <span>{data[data.length - 1].label}</span>
      </div>
    </div>
  );
}
