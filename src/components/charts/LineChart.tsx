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
import { dataDecimals, dateTicks, ema as emaOf, fmtDay, formatNumber, linear, niceScale, tickFormatter, toDay, yearOf, type ChartSize } from "./scale";

export type LinePoint = { date: string; value: number };

export type LineChartProps = {
  /** Readings by calendar day ("YYYY-MM-DD"), in any order. */
  data: LinePoint[];
  /** Names the series: the chart's accessible name and the hidden table's caption. */
  label: string;
  /** Printed after values in the tooltip and table, e.g. "kg". */
  unit?: string;
  /** Value text in the tooltip and table; defaults to the data's own precision. */
  format?: (v: number) => string;
  tickFormat?: (v: number) => string;
  /** EMA span in days. Raw readings become 3px dots at 40% and the line becomes the trend. */
  ema?: number;
  /** The visible days; defaults to the data's extent. The trend still warms up on earlier readings. */
  xDomain?: [string, string];
  /** Keep zero on the y axis (counts, money). */
  zero?: boolean;
  /** Colors the tooltip delta good or bad. Neutral when unset. */
  goodDirection?: "up" | "down";
  size?: ChartSize;
  className?: string;
};

/** Keeps end dots and the active marker inside the plot. */
const INSET = 6;

export function LineChart({
  data,
  label,
  unit,
  format: formatProp,
  tickFormat,
  ema,
  xDomain,
  zero,
  goodDirection,
  size,
  className,
}: LineChartProps) {
  const { height, tickCount } = useChartSize(size);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const width = useWidth(surfaceRef);
  const [from, to] = xDomain ?? [];

  const { points, domain, scale } = useMemo(() => {
    const sorted = data
      .filter((p) => Number.isFinite(p.value))
      .map((p) => ({ day: toDay(p.date), value: p.value }))
      .sort((a, b) => a.day - b.day);
    const trend = ema ? emaOf(sorted, ema) : null;
    let d0 = from ? toDay(from) : (sorted[0]?.day ?? 0);
    let d1 = to ? toDay(to) : (sorted.at(-1)?.day ?? 0);
    if (d0 === d1) [d0, d1] = [d0 - 3, d1 + 3];
    const points = sorted.map((p, i) => ({ ...p, trend: trend ? trend[i] : null })).filter((p) => p.day >= d0 && p.day <= d1);
    const values = points.flatMap((p) => (p.trend === null ? [p.value] : [p.value, p.trend]));
    return {
      points,
      domain: [d0, d1] as [number, number],
      scale: niceScale(Math.min(...values), Math.max(...values), tickCount, { zero }),
    };
  }, [data, ema, from, to, zero, tickCount]);

  const { ticks } = scale;
  const places = dataDecimals(points.map((p) => p.value));
  const format = formatProp ?? ((v: number) => formatNumber(v, places));
  const yText = tickFormat ?? tickFormatter(ticks);
  const gutter = width ? Math.max(...ticks.map((t) => captionWidth(yText(t)))) + LABEL_GAP : 0;
  const plotRight = width - gutter;
  const x = linear(domain, [INSET, plotRight - INSET]);
  const y = linear(scale.domain, [height - X_AXIS, PAD_TOP]);
  const lineY = (p: (typeof points)[number]) => y(p.trend ?? p.value);

  const { active, handlers } = useActiveIndex(surfaceRef, points.length, (px) =>
    points.length ? points.reduce((best, p, i) => (Math.abs(x(p.day) - px) < Math.abs(x(points[best].day) - px) ? i : best), 0) : null,
  );

  const withYear = (day: number) => yearOf(day) !== yearOf(domain[1]);
  const dateText = (day: number) => fmtDay(day, { weekday: true, year: withYear(day) });
  const valueText = (v: number) => (unit ? `${format(v)} ${unit}` : format(v));
  const point = active === null ? null : points[active];
  const prev = active ? points[active - 1] : null;
  const rawChange = point && prev ? point.value - prev.value : 0;
  // A change that prints as zero reads "No change" rather than "+0".
  const change = format(Math.abs(rawChange)) === format(0) ? 0 : rawChange;
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${lineY(p).toFixed(1)}`).join("");

  return (
    <ChartSurface
      surfaceRef={surfaceRef}
      label={points.length ? `${label}, ${fmtDay(points[0].day)} to ${fmtDay(points[points.length - 1].day)}` : label}
      height={height}
      handlers={handlers}
      className={className}
      announcement={point ? `${dateText(point.day)}, ${valueText(point.value)}${point.trend === null ? "" : `, trend ${valueText(point.trend)}`}` : ""}
      table={
        <SrTable
          caption={label}
          columns={["Date", unit ? `${label} (${unit})` : label, ...(ema ? ["Trend"] : [])]}
          rows={points.map((p) => [fmtDay(p.day, { year: withYear(p.day) }), format(p.value), ...(p.trend === null ? [] : [format(p.trend)])])}
        />
      }
      tooltip={
        point && (
          <ChartTooltip x={x(point.day)} y={lineY(point)} width={width} height={height}>
            <span className="text-meta text-fg-3">{dateText(point.day)}</span>
            <span className="text-ui font-medium text-fg tabular">
              <ValueText text={format(point.value)} unit={unit} />
            </span>
            {point.trend !== null && <span className="text-meta text-fg-3 tabular">{`Trend ${valueText(point.trend)}`}</span>}
            {prev && (
              <Delta delta={change} text={valueText(Math.abs(change))} vs={fmtDay(prev.day)} goodDirection={goodDirection} />
            )}
          </ChartTooltip>
        )
      }
    >
      {width > 0 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className="block overflow-visible">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={0} x2={plotRight} y1={crisp(y(t))} y2={crisp(y(t))} stroke="var(--line)" strokeDasharray="2 4" />
              <text x={width} y={y(t)} dy="0.32em" textAnchor="end" className="text-caption fill-fg-3 tabular">
                {yText(t)}
              </text>
            </g>
          ))}
          {dateTicks(domain[0], domain[1], (plotRight - 2 * INSET) / (domain[1] - domain[0])).map((t) => {
            const text = fmtDay(t);
            return (
              <text key={t} x={clampLabel(x(t), captionWidth(text), plotRight)} y={height - 6} textAnchor="middle" className="text-caption fill-fg-3 tabular">
                {text}
              </text>
            );
          })}
          {point && <line x1={crisp(x(point.day))} x2={crisp(x(point.day))} y1={PAD_TOP} y2={height - X_AXIS} stroke="var(--fg-4)" />}
          {ema
            ? points.map((p, i) => <circle key={i} cx={x(p.day)} cy={y(p.value)} r={1.5} fill="var(--chart-ink)" opacity={0.4} />)
            : points.length === 1 && <circle cx={x(points[0].day)} cy={y(points[0].value)} r={2.5} fill="var(--chart-ink)" />}
          <path d={path} fill="none" stroke="var(--chart-ink)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
          {point && ema && <circle cx={x(point.day)} cy={y(point.value)} r={2.5} fill="var(--chart-ink)" stroke="var(--ring-gap)" />}
          {point && <circle cx={x(point.day)} cy={lineY(point)} r={3.5} fill="var(--chart-ink)" stroke="var(--ring-gap)" strokeWidth={2} />}
        </svg>
      )}
    </ChartSurface>
  );
}
