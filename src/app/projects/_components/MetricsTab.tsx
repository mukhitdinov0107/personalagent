"use client";

import { useState } from "react";
import { ChevronDown, Ellipsis, PenLine, Trash } from "lucide-react";
import { ChartFrame } from "@/components/charts/ChartFrame";
import { LineChart } from "@/components/charts/LineChart";
import { EntityForm, type Field } from "@/components/EntityForm";
import { Button, IconButton } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { KpiStrip } from "@/components/ui/Stats";
import { cx, focusRing } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import { formatDay, monthDay } from "@/lib/format";
import type { Metric, Project } from "@/lib/types";
import { ROW_ACTIONS } from "./layout";
import { LogReading } from "./LogReading";
import { fmtMetric, metricAxis, metricDirection, metricLabel, seriesOf } from "./project";
import { removeReading, todayIso } from "./workspace";

export const RANGES = ["4w", "12w", "6m", "1y", "all"] as const;
export type Range = (typeof RANGES)[number];
const RANGE_LABEL: Record<Range, string> = {
  "4w": "4 weeks",
  "12w": "12 weeks",
  "6m": "6 months",
  "1y": "1 year",
  all: "All time",
};
const RANGE_DAYS: Record<Range, number | null> = { "4w": 28, "12w": 84, "6m": 182, "1y": 365, all: null };

const shift = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const readingFields: Field[] = [
  { name: "value", label: "Value", type: "number", required: true, half: true },
  { name: "date", label: "Date", type: "date", required: true, half: true },
  { name: "note", label: "Note" },
];

/**
 * Metrics (§5.6): a range and Log reading, a KpiStrip whose selected cell drives one 240px line,
 * then that metric's readings with their notes, each editable.
 */
export function MetricsTab({
  project: p,
  readings,
  error,
  onRetry,
  metric,
  onMetric,
  range,
  onRange,
  logging,
  onLogging,
}: {
  project: Project;
  readings: Metric[] | null;
  error: string | null;
  onRetry: () => void;
  metric: string | null;
  onMetric: (name: string) => void;
  range: Range;
  onRange: (r: Range) => void;
  /** Log reading's popover, opened from the palette or the phone ⋯ as well as its button. */
  logging?: boolean;
  onLogging?: (open: boolean) => void;
}) {
  const now = useNow(60_000);
  const [editing, setEditing] = useState<Metric | null>(null);
  const series = readings ? seriesOf(readings) : [];
  const names = [...series].sort((a, b) => b.readings.length - a.readings.length).map((s) => s.name);
  const latest = Object.fromEntries(series.map((s) => [s.name, s.readings.at(-1)!.value]));
  const index = Math.max(
    0,
    series.findIndex((s) => s.name === metric),
  );
  const selected = series[index] ?? null;

  const end = todayIso();
  const days = RANGE_DAYS[range];
  const first = selected?.readings[0]?.date ?? end;
  const start = days ? shift(end, -days) : first < end ? first : shift(end, -28);
  const inRange = selected ? selected.readings.filter((r) => r.date >= start && r.date <= end) : [];

  const toolbar = (
    <div className="mb-6 flex items-center justify-between gap-3">
      <Menu
        label="Range"
        trigger={
          <Button size="sm" aria-label={`Range: ${RANGE_LABEL[range]}`}>
            {RANGE_LABEL[range]}
            <Icon icon={ChevronDown} size={12} className="-mr-0.5 text-fg-3" />
          </Button>
        }
      >
        {RANGES.map((r) => (
          <MenuItem key={r} checked={r === range} onSelect={() => onRange(r)}>
            {RANGE_LABEL[r]}
          </MenuItem>
        ))}
      </Menu>
      <LogReading
        projectId={p.id}
        names={names}
        latest={latest}
        defaultName={selected?.name}
        open={logging}
        onOpenChange={onLogging}
        trigger={
          <Button variant="primary" size="sm">
            Log reading
          </Button>
        }
      />
    </div>
  );

  if (error && !readings) return <ErrorRow message="Couldn't load metrics." detail={error} onRetry={onRetry} />;
  if (!readings)
    return (
      <div aria-hidden>
        <Skeleton className="mb-6 h-7 w-24" />
        <Skeleton className="h-16 w-2/3" />
        <Skeleton className="mt-8 h-60 w-full" />
      </div>
    );
  if (!selected)
    return (
      <>
        {toolbar}
        <EmptyState size="section" title="No readings yet. Log the number this project is judged by, such as users or revenue." />
      </>
    );

  return (
    <>
      {toolbar}
      <KpiStrip
        label="Metric"
        selected={index}
        onSelect={(i) => onMetric(series[i].name)}
        items={series.map((s) => {
          const latest = s.readings.at(-1)!;
          const before = s.readings.length > 1 ? s.readings.at(-2)! : null;
          const previous = before?.value ?? null;
          return {
            // Which reading it is compared with, kept on phones too: "vs Oct 2".
            compare: before ? `vs ${monthDay(before.date)}` : undefined,
            label: metricLabel(s.name),
            value: latest.value,
            format: (v: number) => fmtMetric(s.name, v),
            previous,
            deltaStyle: "percent" as const,
            goodDirection: metricDirection(s.name),
          };
        })}
      />

      <ChartFrame
        size="featured"
        className="mt-8"
        empty={
          inRange.length < 2
            ? {
                message: inRange.length ? "One reading in this range. Log another to see a trend." : "No readings in this range.",
              }
            : null
        }
      >
        <LineChart
          data={inRange.map((r) => ({ date: r.date, value: r.value }))}
          label={metricLabel(selected.name)}
          format={(v) => fmtMetric(selected.name, v)}
          tickFormat={metricAxis(selected.name, inRange.map((r) => r.value))}
          xDomain={[start, end]}
          // A trend line fits its data (310 to 380 reads as a climb, not a flat line near the top).
          zero={false}
          goodDirection={metricDirection(selected.name)}
        />
      </ChartFrame>

      <section aria-labelledby="readings" className="mt-10">
        {/* The selected KPI cell names the metric. */}
        <SectionHeader id="readings" title="Readings" count={selected.readings.length} />
        <table className="w-full table-fixed border-collapse text-ui">
          <thead>
            <tr className="h-8 border-b border-line text-left text-meta font-medium text-fg-3">
              <th scope="col" className="w-36 font-medium max-md:w-28">
                Date
              </th>
              <th scope="col" className="w-28 pr-6 text-right font-medium max-md:w-20 max-md:pr-3">
                Value
              </th>
              <th scope="col" className="font-medium">
                Note
              </th>
              <th scope="col" className="w-8">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {[...selected.readings].reverse().map((r) => (
              <tr key={r.id} className="group/row relative h-9 border-b border-line hover:bg-hover max-md:h-12">
                <td>
                  <button
                    type="button"
                    onClick={() => setEditing(r)}
                    className={cx(
                      "rounded-sm text-left text-fg tabular outline-none after:absolute after:inset-0 focus-visible:underline",
                      focusRing,
                    )}
                  >
                    {formatDay(r.date, now)}
                  </button>
                </td>
                <td className="truncate pr-6 text-right text-fg tabular max-md:pr-3" title={r.value.toLocaleString("en-US")}>
                  {fmtMetric(r.name, r.value)}
                </td>
                <td className={cx("truncate", r.note ? "text-fg-2" : "text-fg-3")}>{r.note ?? "—"}</td>
                <td className="text-right">
                  <span className={ROW_ACTIONS}>
                    <Menu
                      label="Reading actions"
                      placement="bottom-end"
                      trigger={
                        <IconButton
                          icon={Ellipsis}
                          label={`Actions for the ${formatDay(r.date, now)} reading`}
                          className="relative z-1"
                        />
                      }
                    >
                      <MenuItem icon={PenLine} onSelect={() => setEditing(r)}>
                        Edit…
                      </MenuItem>
                      <MenuItem icon={Trash} destructive onSelect={() => removeReading(r)}>
                        Delete
                      </MenuItem>
                    </Menu>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {editing && (
        <EntityForm
          table="metrics"
          title={`Edit ${metricLabel(editing.name)} reading`}
          fields={readingFields}
          initial={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

