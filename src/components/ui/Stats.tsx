"use client";

import { Fragment, useRef, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { percentChange } from "@/lib/format";
import { Icon } from "./glyphs";
import { cx, hoverFill } from "./utils";

const MINUS = "−";
const NBSP = " ";

export type StatItem = { value: ReactNode; label: string };

/** An inline sentence of facts (§4.16): "Last 7 days  0 done, 11 added, 1 workout". */
export function StatLine({ label, items, className }: { label?: string; items: StatItem[]; className?: string }) {
  return (
    <p className={cx("text-ui text-fg-3", className)}>
      {label && <span className="mr-2">{label}</span>}
      {items.map((item, i) => (
        <Fragment key={i}>
          {i > 0 && ", "}
          <span className="font-medium text-fg tabular">{item.value}</span> {item.label}
        </Fragment>
      ))}
    </p>
  );
}

export type Kpi = {
  label: string;
  /** null renders as "—". Zero renders in --fg-3. */
  value: number | null;
  /** Shown after a non-breaking space in --fg-3 ("h", "kg"). */
  unit?: string;
  format?: (value: number) => string;
  /** The previous period's value. Omit for no delta line; 0 reads "New". */
  previous?: number | null;
  /** "absolute" reads "+4", "percent" reads "+12%". */
  deltaStyle?: "absolute" | "percent";
  /** Which way is good (done up, deferrals down). Without it the delta stays neutral. */
  goodDirection?: "up" | "down";
  /** This cell's comparison words, in place of the strip's compareLabel ("vs Oct 2"). Kept on phones. */
  compare?: string;
  /** One quiet line under the value, truncated (Best performer's title). */
  detail?: ReactNode;
};

export type KpiStripProps = {
  items: Kpi[];
  /**
   * Comparison words after the delta ("vs previous"). Hidden below 768px, where the section header
   * already names the period; an empty string drops it everywhere.
   */
  compareLabel?: string;
  /** With onSelect, cells become radios that pick the chart's metric. */
  selected?: number;
  onSelect?: (index: number) => void;
  /** Names the radio group when cells are selectable. */
  label?: string;
  className?: string;
};

const defaultFormat = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });

function Delta({ kpi, compareLabel }: { kpi: Kpi; compareLabel: string }) {
  const { value, previous, goodDirection, deltaStyle = "absolute", format = defaultFormat } = kpi;
  if (previous === undefined || previous === null || value === null) return null;
  if (previous === 0 && value !== 0) return <span className="mt-1 block text-meta text-fg-3">New</span>;
  const diff = value - previous;
  const amount = deltaStyle === "percent" ? percentChange(diff / previous) : format(Math.abs(diff));
  const tone = !goodDirection ? "text-fg-3" : diff > 0 === (goodDirection === "up") ? "text-good" : "text-bad";
  // The comparison wraps whole, never mid-phrase; in the two-column phone grid it takes its own line.
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-1 text-meta">
      {diff === 0 ? (
        <span className="text-fg-3">No change</span>
      ) : (
        <span className={cx("inline-flex items-center gap-0.5 tabular", tone)}>
          <Icon icon={diff > 0 ? ArrowUpRight : ArrowDownRight} size={12} />
          {diff > 0 ? "+" : MINUS}
          {amount}
        </span>
      )}
      {kpi.compare ? (
        <span className="text-fg-3 max-md:basis-full">{kpi.compare}</span>
      ) : (
        compareLabel && <span className="text-fg-3 max-md:hidden">{compareLabel}</span>
      )}
    </span>
  );
}

/** One cell: label, value, delta. Inside a <dl> the parts are dt and dd; inside a radio, spans. */
function Cell({ kpi, compareLabel, term }: { kpi: Kpi; compareLabel: string; term: boolean }) {
  const { label, value, unit, detail, format = defaultFormat } = kpi;
  const Term = term ? "dt" : "span";
  const Detail = term ? "dd" : "span";
  return (
    <>
      <Term className="block text-ui text-fg-3">{label}</Term>
      <Detail className="block">
        <span className="mt-1 block whitespace-nowrap">
          <span className={cx("text-stat tabular", value ? "text-fg" : "text-fg-3")}>
            {value === null ? "—" : format(value)}
          </span>
          {unit && value !== null && (
            <span className="text-ui text-fg-3">
              {NBSP}
              {unit}
            </span>
          )}
        </span>
        {detail && <span className="mt-0.5 block truncate text-meta text-fg-2">{detail}</span>}
        <Delta kpi={kpi} compareLabel={compareLabel} />
      </Detail>
    </>
  );
}

// Every cell draws its own left rule; the strip hides the rule and padding of whichever cell
// starts a line, so wrapped rows stay clean.
const CELL = "min-w-0 border-l border-line px-6 max-md:border-l-0 max-md:px-0";

/**
 * A row of headline numbers (§4.16), split by hairlines, no boxes. Deltas carry an arrow, a sign
 * and a meaning color. Below 768px it becomes two columns.
 */
export function KpiStrip({ items, compareLabel = "vs previous", selected, onSelect, label, className }: KpiStripProps) {
  const radios = useRef<Array<HTMLButtonElement | null>>([]);
  if (onSelect) {
    // Radio cells fill on hover and selection, which the clipping trick would cut, so they keep
    // first-child rules and do not wrap in practice (three or four chart metrics).
    return (
      <div
        role="radiogroup"
        aria-label={label}
        className={cx("flex flex-wrap gap-y-4 max-md:grid max-md:grid-cols-2", className)}
      >
        {items.map((kpi, i) => (
          <div key={kpi.label} className={cx(CELL, "first:border-l-0 first:pl-0")}>
            <button
              ref={(el) => {
                radios.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={i === selected}
              tabIndex={i === (selected ?? 0) ? 0 : -1}
              onClick={() => onSelect(i)}
              onKeyDown={(e) => {
                const step =
                  e.key === "ArrowRight" || e.key === "ArrowDown"
                    ? 1
                    : e.key === "ArrowLeft" || e.key === "ArrowUp"
                      ? -1
                      : 0;
                if (!step) return;
                e.preventDefault();
                const next = (i + step + items.length) % items.length;
                onSelect(next);
                radios.current[next]?.focus();
              }}
              className={cx(
                // The fill reaches 12px past the text, 8px on phones so it stays inside the 16px gutter.
                "-mx-3 -my-2 block rounded-lg px-3 py-2 text-left max-md:-mx-2 max-md:px-2",
                "transition-colors duration-150 hover:duration-0 focus-ring-inset",
                i === selected ? "bg-selected" : hoverFill,
              )}
            >
              <Cell kpi={kpi} compareLabel={compareLabel} term={false} />
            </button>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={cx("overflow-hidden", className)}>
      <dl className="-ml-[25px] flex flex-wrap gap-y-4 max-md:ml-0 max-md:grid max-md:grid-cols-2 max-md:gap-x-6">
        {items.map((kpi) => (
          <div key={kpi.label} className={CELL}>
            <Cell kpi={kpi} compareLabel={compareLabel} term />
          </div>
        ))}
      </dl>
    </div>
  );
}
