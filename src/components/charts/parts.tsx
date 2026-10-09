"use client";

// Internals shared by the charts: sizing, pointer and keyboard state, the tooltip and the hidden table.

import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Icon } from "@/components/ui/glyphs";
import { cx, focusRing } from "@/components/ui/utils";
import { CHART_HEIGHT, TICK_COUNT, type ChartSize } from "./scale";

/** Space above the plot (half a caption, so the top tick label never clips) and below it for x labels. */
export const PAD_TOP = 8;
export const X_AXIS = 22;
/** Gap between the plot and its y labels. */
export const LABEL_GAP = 8;

export const ChartSizeContext = createContext<ChartSize | null>(null);

/** Charts inside a ChartFrame take its size unless they set their own. */
export function useChartSize(size?: ChartSize) {
  const framed = useContext(ChartSizeContext);
  const resolved = size ?? framed ?? "compact";
  return { height: CHART_HEIGHT[resolved], tickCount: TICK_COUNT[resolved] };
}

/** The element's width in whole CSS pixels, kept current with a ResizeObserver. 0 until measured. */
export function useWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.floor(el.getBoundingClientRect().width));
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

let measureCtx: CanvasRenderingContext2D | null = null;

/** Rendered width of an 11px caption (text-caption: weight 500, +0.01em tracking). */
export function captionWidth(text: string): number {
  if (!measureCtx && typeof document !== "undefined") {
    measureCtx = document.createElement("canvas").getContext("2d");
    if (measureCtx) measureCtx.font = `500 11px ${getComputedStyle(document.body).fontFamily}`;
  }
  const glyphs = measureCtx ? measureCtx.measureText(text).width : text.length * 6.2;
  return Math.ceil(glyphs + text.length * 0.11);
}

/** Centers a label of `width` on `x` without letting it leave [0, max]. */
export const clampLabel = (x: number, width: number, max: number) => Math.min(Math.max(x, width / 2), max - width / 2);

/** Rounds a coordinate onto the pixel grid so 1px strokes stay crisp. */
export const crisp = (v: number) => Math.round(v) + 0.5;

/**
 * The highlighted point. Mouse hover, touch taps and ←/→ (Home, End, Esc) all drive it. A tap keeps
 * the tooltip after the finger lifts, until the next tap outside the chart.
 */
export function useActiveIndex(ref: RefObject<HTMLElement | null>, count: number, indexAt: (x: number) => number | null) {
  const [active, setActive] = useState<number | null>(null);
  const current = active !== null && active < count ? active : null;
  const showing = current !== null;

  useEffect(() => {
    if (!showing) return;
    const dismiss = (e: globalThis.PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setActive(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [showing, ref]);

  const track = (e: PointerEvent<HTMLElement>) => setActive(indexAt(e.clientX - e.currentTarget.getBoundingClientRect().left));

  const handlers = {
    onPointerMove: track,
    onPointerDown: track,
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse") setActive(null);
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      if (current === null && count > 0 && e.currentTarget.matches(":focus-visible")) setActive(count - 1);
    },
    onBlur: () => setActive(null),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (count === 0) return;
      const moves: Record<string, number | null> = {
        ArrowRight: Math.min(count - 1, (current ?? -1) + 1),
        ArrowLeft: Math.max(0, (current ?? count) - 1),
        Home: 0,
        End: count - 1,
        Escape: null,
      };
      if (!(e.key in moves) || (e.key === "Escape" && current === null)) return;
      e.preventDefault();
      e.stopPropagation();
      setActive(moves[e.key]);
    },
  };
  return { active: current, handlers };
}

/** Floats beside (x, y) on the raised plane, flipping left near the right edge and clamped inside the chart. */
export function ChartTooltip({ x, y, width, height, children }: { x: number; y: number; width: number; height: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const right = x + 12;
    const left = right + w <= width ? right : x - 12 - w;
    el.style.left = `${Math.max(0, Math.min(left, width - w))}px`;
    el.style.top = `${Math.max(0, Math.min(y - h / 2, height - h))}px`;
  });
  return (
    <div
      ref={ref}
      aria-hidden
      className="pointer-events-none absolute z-80 flex flex-col gap-0.5 whitespace-nowrap rounded-md bg-raised px-2 py-1.5 shadow-pop"
      style={{ left: x, top: y }}
    >
      {children}
    </div>
  );
}

/** A value with its unit in --fg-3, joined by a non-breaking space. */
export function ValueText({ text, unit }: { text: string; unit?: string }) {
  return (
    <>
      {text}
      {unit && <span className="font-normal text-fg-3">{` ${unit}`}</span>}
    </>
  );
}

/** "+0.4 kg vs Sep 12" with an arrow; colored only when the direction has a meaning. */
export function Delta({ delta, text, vs, goodDirection }: { delta: number; text: string; vs: string; goodDirection?: "up" | "down" }) {
  if (delta === 0) return <span className="text-meta text-fg-3">{`No change since ${vs}`}</span>;
  const up = delta > 0;
  const tone = !goodDirection ? "text-fg-2" : up === (goodDirection === "up") ? "text-good" : "text-bad";
  return (
    <span className="flex items-center gap-1 text-meta tabular">
      <span className={cx("flex items-center gap-0.5", tone)}>
        <Icon icon={up ? ArrowUpRight : ArrowDownRight} size={12} />
        {`${up ? "+" : "−"}${text}`}
      </span>
      <span className="text-fg-3">{`vs ${vs}`}</span>
    </span>
  );
}

/** The same data as a visually hidden table, for screen readers. */
export function SrTable({ caption, columns, rows }: { caption: string; columns: string[]; rows: string[][] }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c} scope="col">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([head, ...cells], i) => (
          <tr key={i}>
            <th scope="row">{head}</th>
            {cells.map((c, j) => (
              <td key={j}>{c}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The focusable plot surface every chart shares: keyboard and pointer target, live readout and hidden table. */
export function ChartSurface({
  surfaceRef,
  label,
  height,
  handlers,
  announcement,
  table,
  tooltip,
  className,
  children,
}: {
  surfaceRef: RefObject<HTMLDivElement | null>;
  label: string;
  height: number;
  handlers: ReturnType<typeof useActiveIndex>["handlers"];
  announcement: string;
  table: ReactNode;
  tooltip: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cx("relative", className)} style={{ height }}>
      <div
        ref={surfaceRef}
        tabIndex={0}
        role="group"
        aria-roledescription="chart"
        aria-label={label}
        className={cx("absolute inset-0 touch-pan-y rounded-sm select-none", focusRing)}
        {...handlers}
      >
        {children}
      </div>
      {tooltip}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {table}
    </div>
  );
}
