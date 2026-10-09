"use client";

import { useMemo, useRef } from "react";
import {
  ChartSurface,
  ChartTooltip,
  Delta,
  LABEL_GAP,
  PAD_TOP,
  SrTable,
  ValueText,
  X_AXIS,
  captionWidth,
  clampLabel,
  crisp,
  useActiveIndex,
  useChartSize,
  useWidth,
} from "./parts";
import { bucketRange, dataDecimals, fmtBucket, fmtBucketTick, formatNumber, linear, niceScale, tickFormatter, toDay, type ChartSize, type Period } from "./scale";

export type ColumnDatum = {
  /** A bucket start ("YYYY-MM-DD") when the chart has a `period`, otherwise a category label such as "22". */
  x: string;
  /** null is missing (nothing drawn); 0 draws a 2px stub. */
  value: number | null;
  /** The secondary line's value for this bucket. */
  secondary?: number | null;
};

export type SecondarySeries = {
  label: string;
  unit?: string;
  format?: (v: number) => string;
  tickFormat?: (v: number) => string;
};

export type ColumnChartProps = {
  data: ColumnDatum[];
  /** Names the column series: the accessible name, the legend entry and the table header. */
  label: string;
  /** Puts x on a date scale of day, week or month buckets; a missing bucket is drawn as a gap. Omit for categories. */
  period?: Period;
  /** The last bucket is the current, unfinished period: drawn at 40% and read "so far". */
  partial?: boolean;
  unit?: string;
  /** Value text in the tooltip and table; defaults to the data's own precision. */
  format?: (v: number) => string;
  tickFormat?: (v: number) => string;
  goodDirection?: "up" | "down";
  /** A line on its own zero-based scale with labels on the right; the columns' labels move to the left. */
  secondary?: SecondarySeries;
  /** Header of the hidden table's first column. Defaults to Day, Week, Month or Category. */
  xTitle?: string;
  size?: ChartSize;
  className?: string;
};

const MAX_COLUMN = 24;
/** Minimum distance between x labels. */
const X_LABEL_GAP = 80;
/** Label every k-th column, with k rounded up to a step that suits the scale. */
const LABEL_STEPS: Record<Period | "category", number[]> = {
  day: [1, 2, 7, 14, 28],
  week: [1, 2, 4, 8, 13, 26, 52],
  month: [1, 2, 3, 6, 12],
  category: [1, 2, 3, 4, 6, 8, 12, 24],
};
const LEGEND = 24;
const TABLE_X: Record<Period, string> = { day: "Day", week: "Week", month: "Month" };

const max = (values: Array<number | null>) => Math.max(0, ...values.filter((v): v is number => v !== null));
const allIntegers = (values: Array<number | null>) => values.every((v) => v === null || Number.isInteger(v));

/** A column growing from `bottom` to `top` with a 4px rounded data-end and a square base. */
function columnPath(cx: number, top: number, bottom: number, width: number) {
  const l = cx - width / 2;
  const r = cx + width / 2;
  const rad = Math.min(4, width / 2, (bottom - top) / 2);
  return `M${l},${bottom}V${top + rad}A${rad},${rad} 0 0 1 ${l + rad},${top}H${r - rad}A${rad},${rad} 0 0 1 ${r},${top + rad}V${bottom}Z`;
}

export function ColumnChart({
  data,
  label,
  period,
  partial,
  unit,
  format: formatProp,
  tickFormat,
  goodDirection,
  secondary,
  xTitle,
  size,
  className,
}: ColumnChartProps) {
  const { height, tickCount } = useChartSize(size);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const width = useWidth(surfaceRef);

  const buckets = useMemo(() => {
    if (!period) return data.map((d) => ({ key: d.x, day: null, value: d.value, secondary: d.secondary ?? null }));
    const byDay = new Map(data.map((d) => [toDay(d.x), d]));
    const days = [...byDay.keys()].sort((a, b) => a - b);
    if (!days.length) return [];
    return bucketRange(days[0], days[days.length - 1], period).map((day) => ({
      key: String(day),
      day,
      value: byDay.get(day)?.value ?? null,
      secondary: byDay.get(day)?.secondary ?? null,
    }));
  }, [data, period]);

  const values = buckets.map((b) => b.value);
  const values2 = buckets.map((b) => b.secondary);
  const places = dataDecimals(values);
  const places2 = dataDecimals(values2);
  const format = formatProp ?? ((v: number) => formatNumber(v, places));
  const format2 = secondary?.format ?? ((v: number) => formatNumber(v, places2));
  // With a secondary line both scales span their ticks, so the two label columns share gridlines.
  const span = Boolean(secondary);
  const scale = niceScale(0, max(values), tickCount, { zero: true, span, integer: allIntegers(values) });
  const scale2 = niceScale(0, max(values2), tickCount, { zero: true, span, integer: allIntegers(values2) });
  const { ticks } = scale;
  const ticks2 = scale2.ticks;
  const yText = tickFormat ?? tickFormatter(ticks);
  const y2Text = secondary?.tickFormat ?? tickFormatter(ticks2);
  const labelWidth = (texts: string[]) => (width ? Math.max(...texts.map(captionWidth)) + LABEL_GAP : 0);

  const plotHeight = height - (secondary ? LEGEND : 0);
  const bottom = plotHeight - X_AXIS;
  const left = secondary ? labelWidth(ticks.map(yText)) : 0;
  const right = width - labelWidth(secondary ? ticks2.map((t) => withUnit(y2Text(t), secondary.unit)) : ticks.map(yText));
  const slot = buckets.length ? (right - left) / buckets.length : 0;
  const columnWidth = Math.max(2, Math.min(MAX_COLUMN, Math.round(slot * 0.62), slot - 2));
  const cx = (i: number) => left + slot * (i + 0.5);
  const y = linear(scale.domain, [bottom, PAD_TOP]);
  const y2 = linear(scale2.domain, [bottom, PAD_TOP]);
  const top = (v: number) => Math.min(y(v), bottom - (v === 0 ? 2 : 3));

  const last = buckets.length - 1;
  const isPartial = (i: number) => Boolean(partial) && i === last;
  const name = (i: number) => {
    const b = buckets[i];
    return b.day === null || !period ? b.key : fmtBucket(b.day, period);
  };
  const valueText = (v: number | null, i: number) =>
    v === null ? "No data" : `${withUnit(format(v), unit)}${isPartial(i) ? " so far" : ""}`;
  const secondaryText = (v: number | null) => (v === null ? "No data" : withUnit(format2(v), secondary?.unit));

  const { active, handlers } = useActiveIndex(surfaceRef, buckets.length, (px) =>
    slot > 0 ? Math.max(0, Math.min(last, Math.floor((px - left) / slot))) : null,
  );

  const steps = LABEL_STEPS[period ?? "category"];
  const every = steps.find((k) => k * slot >= X_LABEL_GAP) ?? steps[steps.length - 1];
  const labeled = (i: number) => (period ? (last - i) % every === 0 : i % every === 0);

  const line = secondary ? linePath(values2, cx, y2, partial ? last : -1) : null;
  const hit = active === null ? null : { i: active, bucket: buckets[active], prev: active > 0 ? buckets[active - 1] : null };
  const delta =
    period && hit?.prev && hit.bucket.value !== null && hit.prev.value !== null && !isPartial(hit.i)
      ? hit.bucket.value - hit.prev.value
      : null;
  const tickText = (i: number) => {
    const b = buckets[i];
    const text = b.day === null || !period ? b.key : fmtBucketTick(b.day, period);
    return isPartial(i) ? `${text} so far` : text;
  };

  return (
    <ChartSurface
      surfaceRef={surfaceRef}
      label={buckets.length ? `${label}, ${tickText(0)} to ${tickText(last)}` : label}
      height={height}
      handlers={handlers}
      className={className}
      announcement={
        hit
          ? `${name(hit.i)}, ${label} ${valueText(hit.bucket.value, hit.i)}${secondary ? `, ${secondary.label} ${secondaryText(hit.bucket.secondary)}` : ""}`
          : ""
      }
      table={
        <SrTable
          caption={label}
          columns={[xTitle ?? (period ? TABLE_X[period] : "Category"), label, ...(secondary ? [secondary.label] : [])]}
          rows={buckets.map((b, i) => [name(i), valueText(b.value, i), ...(secondary ? [secondaryText(b.secondary)] : [])])}
        />
      }
      tooltip={
        hit && (
          <ChartTooltip
            x={cx(hit.i)}
            y={(secondary ? LEGEND : 0) + (hit.bucket.value === null ? (bottom + PAD_TOP) / 2 : top(hit.bucket.value))}
            width={width}
            height={height}
          >
            <span className="text-meta text-fg-3">{name(hit.i)}</span>
            <span className="flex items-baseline gap-1.5">
              <span className="text-ui font-medium text-fg tabular">
                {hit.bucket.value === null ? "No data" : <ValueText text={format(hit.bucket.value)} unit={unit} />}
              </span>
              {secondary && <span className="text-meta text-fg-3">{label}</span>}
              {isPartial(hit.i) && <span className="text-meta text-fg-3">so far</span>}
            </span>
            {secondary && (
              <span className="flex items-baseline gap-1.5">
                <span className="text-ui font-medium text-fg tabular">{secondaryText(hit.bucket.secondary)}</span>
                <span className="text-meta text-fg-3">{secondary.label}</span>
              </span>
            )}
            {delta !== null && period && hit?.prev?.day != null && (
              <Delta delta={delta} text={withUnit(format(Math.abs(delta)), unit)} vs={fmtBucketTick(hit.prev.day, period)} goodDirection={goodDirection} />
            )}
          </ChartTooltip>
        )
      }
    >
      {secondary && (
        <div className="mb-2 flex h-4 items-center gap-4 text-meta text-fg-3">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-xs bg-chart-ink" />
            {label}
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-3 rounded-full bg-fg-2" />
            {secondary.label}
          </span>
        </div>
      )}
      {width > 0 && (
        <svg width={width} height={plotHeight} viewBox={`0 0 ${width} ${plotHeight}`} aria-hidden className="block overflow-visible">
          {ticks.map((t, i) => (
            <g key={t}>
              <line x1={left} x2={right} y1={crisp(y(t))} y2={crisp(y(t))} stroke="var(--line)" strokeDasharray="2 4" />
              <text x={secondary ? left - LABEL_GAP : width} y={y(t)} dy="0.32em" textAnchor="end" className="text-caption fill-fg-3 tabular">
                {yText(t)}
              </text>
              {secondary && (
                <text x={width} y={y2(ticks2[i])} dy="0.32em" textAnchor="end" className="text-caption fill-fg-3 tabular">
                  {withUnit(y2Text(ticks2[i]), secondary.unit)}
                </text>
              )}
            </g>
          ))}
          {hit && <rect x={left + slot * hit.i} y={PAD_TOP} width={slot} height={bottom - PAD_TOP} rx={4} fill="var(--plane-hover, var(--hover))" />}
          {buckets.map((b, i) => (
            <g key={b.key}>
              {b.value !== null && (
                <path d={columnPath(cx(i), top(b.value), bottom, columnWidth)} fill="var(--chart-ink)" opacity={isPartial(i) ? 0.4 : 1} />
              )}
              {labeled(i) && (
                <text
                  x={clampLabel(cx(i), captionWidth(tickText(i)), width)}
                  y={plotHeight - 6}
                  textAnchor="middle"
                  className="text-caption fill-fg-3 tabular"
                >
                  {tickText(i)}
                </text>
              )}
            </g>
          ))}
          {/* The line reads over the columns in --fg-2, haloed; into the partial bucket it is dashed in --fg-3. */}
          {line && (
            <g fill="none" strokeLinejoin="round" strokeLinecap="round">
              <path d={line.done} stroke="var(--ring-gap)" strokeWidth={4.5} />
              <path d={line.partial} stroke="var(--ring-gap)" strokeWidth={4.5} />
              <path d={line.done} stroke="var(--fg-2)" strokeWidth={1.5} />
              <path d={line.partial} stroke="var(--fg-3)" strokeWidth={1.5} strokeDasharray="4 3" strokeLinecap="butt" />
            </g>
          )}
          {hit && secondary && hit.bucket.secondary !== null && (
            <circle cx={cx(hit.i)} cy={y2(hit.bucket.secondary)} r={3} fill="var(--fg-2)" stroke="var(--ring-gap)" strokeWidth={2} />
          )}
        </svg>
      )}
    </ChartSurface>
  );
}

function withUnit(text: string, unit?: string) {
  return unit ? `${text} ${unit}` : text;
}

/** The secondary line, broken at missing values; the segment into a partial bucket is returned on its own. */
function linePath(values: Array<number | null>, x: (i: number) => number, y: (v: number) => number, partialIndex: number) {
  let done = "";
  let partial = "";
  values.forEach((v, i) => {
    if (v === null) return;
    const at = `${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    const joined = i > 0 && values[i - 1] !== null;
    if (i === partialIndex) {
      if (joined) partial = `M${x(i - 1).toFixed(1)},${y(values[i - 1]!).toFixed(1)}L${at}`;
      return;
    }
    done += `${joined ? "L" : "M"}${at}`;
  });
  return { done, partial };
}
