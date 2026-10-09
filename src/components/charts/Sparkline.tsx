"use client";

import { useRef } from "react";
import { cx } from "@/components/ui/utils";
import type { LinePoint } from "./LineChart";
import { useWidth } from "./parts";
import { linear, toDay } from "./scale";

/**
 * A 24px trend line for metric rows (project overview). Decorative: the row prints the value, so the
 * line is hidden from assistive tech and has no axes or tooltip.
 */
export function Sparkline({ data, className }: { data: LinePoint[]; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref);
  const height = 24;
  const points = data.map((p) => ({ day: toDay(p.date), value: p.value })).sort((a, b) => a.day - b.day);
  const values = points.map((p) => p.value);
  const x = linear([points[0]?.day ?? 0, points[points.length - 1]?.day ?? 0], [1.5, width - 1.5]);
  const y = linear([Math.min(...values), Math.max(...values)], [height - 2, 2]);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  return (
    <div ref={ref} aria-hidden className={cx("h-6 min-w-0", className)}>
      {width > 0 && points.length > 1 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block">
          <path d={path} fill="none" stroke="var(--chart-ink)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      )}
    </div>
  );
}
