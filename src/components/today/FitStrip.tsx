"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { areaBar, areaFill, type Area } from "@/lib/area";
import { ariaKeyShortcuts, useIsMac } from "@/lib/keys";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx } from "@/components/ui/utils";
import type { Fit, Segment, Tick } from "./fit";

/*
 * FitStrip (docs/DESIGN.md §4.18): the Now task drawn to scale against the next commitment.
 * Figure and ground: the 8px track is the lightest layer, a --sunk channel with a hairline, so
 * the free time recedes and reads as space. Commitments are heavier: their area fill, a hairline
 * in their area bar color at half strength, and a 2px bar at their start. That holds for slate,
 * the synced-calendar default, whose fill matches --selected in dark. The proposed block stays
 * the most salient mark: dashed accent. The part past the free window is dashed --warn, a running
 * session solid accent (solid --warn past its plan). Commitments that overlap share the track in
 * two half-height lanes, so neither paints over the other.
 */

const SEGMENT: Record<Segment["kind"], string> = {
  proposed: "rounded-xs border border-dashed border-accent bg-accent-subtle",
  // Transparent, so the commitment it collides with shows through its warn outline.
  overrun: "rounded-r-xs border border-l-0 border-dashed border-warn",
  elapsed: "rounded-l-xs bg-accent",
  remaining: "rounded-r-xs border border-accent bg-accent-subtle",
  over: "rounded-r-xs bg-warn",
  commitment: "overflow-hidden rounded-xs inset-ring-1",
};

// The commitment's hairline, in its area bar color at half strength. Literal names for Tailwind.
const COMMITMENT_RING: Record<Area, string> = {
  sea: "inset-ring-area-sea-bar/50",
  copper: "inset-ring-area-copper-bar/50",
  violet: "inset-ring-area-violet-bar/50",
  rose: "inset-ring-area-rose-bar/50",
  moss: "inset-ring-area-moss-bar/50",
  slate: "inset-ring-area-slate-bar/50",
};

// Until the first measure (server render), tick text is estimated at 7px per character; the
// layout effect measures the real widths before the first paint.
const CHAR_PX = 7;
const GAP_PX = 8;
const NAME_GAP_PX = 6;
const MIN_SEGMENT_PX = 64;
/** The Now block's inner width at 1440: 704 − 2 × 32. */
const DEFAULT_WIDTH = 640;

type Placed = Tick & { left: number; width: number; showName: boolean };

/**
 * Which ticks fit at this width (§4.18): the next commitment's start first, then the left edge,
 * then where a waiting proposed block starts, then the later commitments' starts, then the
 * horizon, which only shows from 640px. Anything that would collide is dropped, and so is a tick
 * past the horizon: no label shows a time the axis does not reach. A tick's name (the commitment
 * that starts there, or the one running at the left edge) shows only when its segment is at least
 * 64px wide and the whole name fits before the next tick: never cut off, since the sentence above
 * already names it.
 */
export function placeTicks(
  fit: Pick<Fit, "ticks" | "span" | "segments">,
  width: number,
  textWidth: (text: string) => number = (text) => text.length * CHAR_PX,
): Placed[] {
  const x = (m: number) => (m / fit.span) * width;
  const placed: Placed[] = [];
  const free = (left: number, right: number) => placed.every((p) => right + GAP_PX <= p.left || left >= p.left + p.width + GAP_PX);
  const of = (role: Tick["role"]) => fit.ticks.filter((t) => t.role === role);
  const [next, ...later] = of("commitment");
  const order = [...(next ? [next] : []), ...of("origin"), ...of("start"), ...later, ...(width >= 640 ? of("horizon") : [])];
  for (const tick of order) {
    if (tick.at > fit.span) continue;
    const w = textWidth(tick.label);
    const left = tick.role === "origin" ? 0 : tick.role === "horizon" ? width - w : Math.min(x(tick.at), width - w);
    if (free(left, left + w)) placed.push({ ...tick, left, width: w, showName: false });
  }
  placed.sort((a, b) => a.left - b.left);
  for (const [i, p] of placed.entries()) {
    if (!p.name) continue;
    const segment = fit.segments.find((s) => s.kind === "commitment" && Math.abs(s.from - p.at) < 0.5);
    if (!segment || x(segment.to) - x(segment.from) < MIN_SEGMENT_PX) continue;
    const stop = (placed[i + 1]?.left ?? width + GAP_PX) - GAP_PX;
    p.showName = p.left + p.width + NAME_GAP_PX + textWidth(p.name) <= stop;
  }
  return placed;
}

export type FitStripProps = {
  fit: Fit;
  /** Opens the FitsPopover for the current window. Receives the strip as the anchor. */
  onOpen?: (anchor: HTMLElement) => void;
  /** Whether that popover is open, for aria-expanded. */
  expanded?: boolean;
  className?: string;
};

/** The to-scale fit strip with collision-checked tick labels. A click shows what fits now (W). */
export function FitStrip({ fit, onOpen, expanded, className }: FitStripProps) {
  const ref = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [measured, setMeasured] = useState<Readonly<Record<string, number>>>({});
  const mac = useIsMac();

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Every tick time and name, measured in the tick row's own type (12px tabular) before paint.
  const texts = [...new Set(fit.ticks.flatMap((t) => (t.name ? [t.label, t.name] : [t.label])))].join("\n");
  useLayoutEffect(() => {
    const measure = () => {
      const el = probe.current;
      if (!el) return;
      const next: Record<string, number> = {};
      for (const text of texts.split("\n")) {
        el.textContent = text;
        next[text] = el.getBoundingClientRect().width;
      }
      el.textContent = "";
      setMeasured(next);
    };
    measure();
    let live = true;
    document.fonts?.ready.then(() => live && measure());
    return () => {
      live = false;
    };
  }, [texts]);

  const pct = (m: number) => `${(Math.max(0, Math.min(m, fit.span)) / fit.span) * 100}%`;
  const ticks = placeTicks(fit, width ?? DEFAULT_WIDTH, (text) => measured[text] ?? text.length * CHAR_PX);
  // Overlapping commitments split the track: the first lane on its top half, the second below.
  const split = fit.segments.some((s) => s.kind === "commitment" && s.lane === 1);

  return (
    <div ref={ref} className={cx("relative", className)}>
      <div role="img" aria-label={fit.aria}>
        <div className="relative h-2 rounded-xs bg-sunk inset-ring-1 inset-ring-line">
          {fit.segments.map((s, i) => {
            const style: CSSProperties = { left: pct(s.from), width: `max(2px, ${pct(s.to - s.from)})` };
            return (
              <span
                key={i}
                style={style}
                className={cx(
                  "absolute",
                  s.kind === "commitment" && split ? (s.lane === 0 ? "top-0 h-1/2" : "bottom-0 h-1/2") : "inset-y-0",
                  SEGMENT[s.kind],
                  s.kind === "commitment" && areaFill(s.area),
                  s.kind === "commitment" && COMMITMENT_RING[s.area],
                  s.kind === "proposed" && s.cut && "rounded-r-none border-r-0",
                )}
              >
                {s.kind === "commitment" && <span className={cx("absolute inset-y-0 left-0 w-0.5", areaBar(s.area))} />}
              </span>
            );
          })}
        </div>
        <div className="relative mt-1 h-4 text-meta text-fg-3 tabular">
          <span ref={probe} aria-hidden className="invisible absolute top-0 left-0 whitespace-nowrap" />
          {ticks.map((t) => (
            <span key={`${t.role}:${t.at}`} className="absolute top-0 flex gap-1.5 whitespace-nowrap" style={{ left: t.left }}>
              <time>{t.label}</time>
              {t.showName && <span>{t.name}</span>}
            </span>
          ))}
        </div>
      </div>
      {onOpen && (
        <Tooltip label="What fits now" kbd="w">
          <button
            type="button"
            aria-label="What fits now"
            aria-haspopup="dialog"
            aria-expanded={expanded ?? false}
            aria-keyshortcuts={ariaKeyShortcuts("w", mac)}
            onClick={(e) => onOpen(ref.current ?? e.currentTarget)}
            className="absolute -inset-1 cursor-pointer rounded-sm focus-ring"
          />
        </Tooltip>
      )}
    </div>
  );
}
