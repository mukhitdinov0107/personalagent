"use client";

import { useState } from "react";
import { ChartFrame } from "@/components/charts/ChartFrame";
import { LineChart } from "@/components/charts/LineChart";
import { Button } from "@/components/ui/Button";
import { Segmented } from "@/components/ui/Segmented";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import type { BodyMetric } from "@/lib/types";
import { addDays, monthDay, shortDay } from "./fitness";

/*
 * Body (§5.10): the weight chart (raw weigh-ins as faint dots, a 7-day EMA line, a date axis, 240px)
 * with a 30 days, 90 days, All range (the window words Review uses), and the measurements list, now
 * shown and editable (rows open the weigh-in dialog, which also deletes). Tape measurements are
 * rare, so they ride a second line on the weigh-ins that have them instead of mostly-empty columns.
 */

type Range = "1m" | "3m" | "all";
const RANGE_DAYS: Record<Exclude<Range, "all">, number> = { "1m": 30, "3m": 91 };
const ROWS = 6;

export function WeightChart({
  metrics,
  today,
  onWeighIn,
  className,
}: {
  metrics: BodyMetric[];
  today: string;
  onWeighIn: () => void;
  className?: string;
}) {
  const [range, setRange] = useState<Range>("3m");
  const data = metrics.filter((m) => m.weight !== null).map((m) => ({ date: m.date, value: m.weight as number }));
  const domain: [string, string] | undefined = range === "all" ? undefined : [addDays(today, -RANGE_DAYS[range]), today];
  const inRange = domain ? data.filter((d) => d.date >= domain[0]) : data;
  return (
    <ChartFrame
      title="Weight"
      size="featured"
      footnote={inRange.length > 0 && "In kg. The line is the 7-day average."}
      className={className}
      actions={
        data.length > 0 && (
          <Segmented
            label="Weight range"
            size="sm"
            value={range}
            onChange={setRange}
            options={[
              { value: "1m", label: "30 days" },
              { value: "3m", label: "90 days" },
              { value: "all", label: "All" },
            ]}
          />
        )
      }
      empty={
        !inRange.length && {
          message: data.length ? "No weigh-ins in this range." : "No weigh-ins yet.",
          action: (
            <Button variant="ghost" size="sm" onClick={onWeighIn}>
              Weigh-in
            </Button>
          ),
        }
      }
    >
      <LineChart data={data} label="Weight" unit="kg" ema={7} xDomain={domain} />
    </ChartFrame>
  );
}

const num = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 1 });
const has = (v: number | null | undefined): v is number => v !== null && v !== undefined;

/** "Body fat 17.1%, waist 81, chest 98.5, arms 33.5 cm": the weigh-in's other measurements, or null. */
export function tapeLine(m: BodyMetric): string | null {
  const tape = [has(m.waist) && `waist ${num(m.waist)}`, has(m.chest) && `chest ${num(m.chest)}`, has(m.arms) && `arms ${num(m.arms)}`].filter(
    (x): x is string => Boolean(x),
  );
  const parts = [has(m.body_fat) ? `body fat ${num(m.body_fat)}%` : null, tape.length ? `${tape.join(", ")} cm` : null].filter(
    (x): x is string => Boolean(x),
  );
  if (!parts.length) return null;
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What a measurements row says to a screen reader. */
function describe(m: BodyMetric): string {
  const parts = [has(m.weight) && `${num(m.weight)} kg`, tapeLine(m)].filter(Boolean);
  return `${shortDay(m.date)}: ${parts.join(". ") || "no measurements"}. Edit`;
}

const COLS = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3";

export function Measurements({
  metrics,
  onEdit,
  onWeighIn,
  className,
}: {
  metrics: BodyMetric[];
  onEdit: (m: BodyMetric) => void;
  onWeighIn: () => void;
  className?: string;
}) {
  const [all, setAll] = useState(false);
  const sorted = [...metrics].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const shown = all ? sorted : sorted.slice(0, ROWS);
  return (
    <section aria-labelledby="measurements-title" className={cx("min-w-0", className)}>
      <SectionHeader
        id="measurements-title"
        title="Measurements"
        action={
          <Button variant="ghost" size="sm" onClick={onWeighIn} flush="end">
            Weigh-in
          </Button>
        }
      />
      {sorted.length === 0 ? (
        <EmptyState size="section" title="Weight, body fat and tape measurements show here." />
      ) : (
        <div className="text-ui">
          <div aria-hidden className={cx(COLS, "h-8 items-center border-b border-line px-2 text-meta font-medium text-fg-3")}>
            <span>Date</span>
            <span className="text-right">Weight, kg</span>
          </div>
          {shown.map((m) => {
            const tape = tapeLine(m);
            return (
              <button
                key={m.id}
                type="button"
                aria-label={describe(m)}
                onClick={() => onEdit(m)}
                className={cx(
                  COLS,
                  "min-h-9 w-full content-center border-b border-line px-2 py-2 text-left text-fg-2 tabular hover:bg-hover focus-ring-inset max-md:min-h-12",
                )}
              >
                <span className="truncate">{monthDay(m.date)}</span>
                <span className="text-right text-fg">{has(m.weight) ? num(m.weight) : <span className="text-fg-3">—</span>}</span>
                {tape && <span className="col-span-2 mt-0.5 text-meta text-fg-3">{tape}</span>}
              </button>
            );
          })}
          {sorted.length > ROWS && (
            <p className="mt-1 flex justify-end">
              <Button variant="ghost" size="sm" onClick={() => setAll((a) => !a)} flush="end">
                {all ? "Show fewer" : `Show all ${sorted.length}`}
              </Button>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
