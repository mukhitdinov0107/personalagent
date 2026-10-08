"use client";

import { useId } from "react";
import { cx } from "@/components/ui/utils";
import type { GradePicture } from "@/lib/health";
import { pct } from "./data";

/**
 * The grade on one 100-unit track (docs/DESIGN.md §5.4): points earned in --fg-2, points lost
 * hatched in --fg-4, listed work still to come as the track, weight not listed yet as an empty
 * dashed box (dashed means "not real yet"), and the target as a 2px --fg tick. Neutral: the
 * health word carries the color. It fills its container unless given a width.
 */
export function GradeBar({ g, className }: { g: GradePicture; className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const earned = clamp(g.earned);
  const graded = clamp(g.gradedWeight);
  const listed = clamp(g.listedWeight);
  const label = [
    `${pct(earned)} earned`,
    graded > earned ? `${pct(graded - earned)} lost` : null,
    `${pct(listed - graded)} still to come`,
    listed < 100 ? `${pct(100 - listed)} not listed yet` : null,
    g.target !== null ? `target ${pct(g.target)}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <div role="img" aria-label={`Grade: ${label}`} className={cx("relative h-2.5", className)}>
      <div className="absolute inset-x-0 top-0.5 h-1.5 overflow-hidden rounded-xs">
        <svg aria-hidden className="block size-full">
          <defs>
            <pattern id={`${id}-hatch`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="1.5" height="4" className="fill-fg-4" />
            </pattern>
          </defs>
          <rect x="0" width={`${listed}%`} height="100%" className="fill-line-strong" />
          {listed < 100 && (
            <svg x={`${listed}%`} width={`${100 - listed}%`} height="100%" className="overflow-visible">
              <rect
                x="0.5"
                y="0.5"
                fill="none"
                strokeWidth="1"
                className="stroke-edge"
                strokeDasharray="2 2"
                style={{ width: "calc(100% - 1px)", height: "calc(100% - 1px)" }}
              />
            </svg>
          )}
          {earned > 0 && <rect x="0" width={`${earned}%`} height="100%" className="fill-fg-2" />}
          {graded > earned && <rect x={`${earned}%`} width={`${graded - earned}%`} height="100%" fill={`url(#${id}-hatch)`} />}
        </svg>
      </div>
      {g.target !== null && (
        <span aria-hidden className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-xs bg-fg" style={{ left: `${clamp(g.target)}%` }} />
      )}
    </div>
  );
}

const clamp = (n: number) => Math.max(0, Math.min(100, n));

