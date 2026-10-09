// Pure scale math for the charts: nice ticks, a timezone-free day scale and number text.

import { weekRange } from "@/lib/format";

export type ChartSize = "compact" | "featured";

export const CHART_HEIGHT: Record<ChartSize, number> = { compact: 160, featured: 240 };
export const TICK_COUNT: Record<ChartSize, number> = { compact: 3, featured: 5 };

export type Period = "day" | "week" | "month";

/** Maps `domain` linearly onto `range`. A zero-width domain maps to the range's midpoint. */
export function linear([d0, d1]: [number, number], [r0, r1]: [number, number]) {
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  return (v: number) => (k === 0 ? (r0 + r1) / 2 : r0 + (v - d0) * k);
}

/** Decimal places needed to print every multiple of `step` exactly. */
export function stepDecimals(step: number): number {
  return Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
}

export type NiceScale = { ticks: number[]; domain: [number, number] };

/**
 * Exactly `count` ticks on a 1, 2 or 5 × 10ⁿ step. Ticks that span the data are preferred, with the
 * domain running from the first tick to the last. When spanning would leave more than a quarter of
 * the plot empty, the ticks of a non-zero (line) scale fit inside the data instead, covering at
 * least 75% of it and centred, and the domain is the data plus 5% headroom; when no step does
 * that, the spanning ticks stay. A zero-based scale (`zero`: columns, counts) always spans, so the
 * top tick is never below the tallest value (7 at three ticks reads 0, 5, 10). `span` forces
 * spanning ticks, so two scales with the same count share gridlines.
 *
 * A constant series has no spread to fit, so it steps by 1 (by its leading decimal place when it is
 * under 1) with the value rounded onto the middle tick, never crossing zero. With five ticks, 5 gives
 * 3 to 7 and 0 gives 0 to 4.
 */
export function niceScale(
  min: number,
  max: number,
  count: number,
  opts: { zero?: boolean; integer?: boolean; span?: boolean } = {},
): NiceScale {
  let lo = opts.zero ? Math.min(0, min) : min;
  let hi = opts.zero ? Math.max(0, max) : max;
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) [lo, hi] = [0, 1];
  const intervals = Math.max(1, count - 1);
  const ticksFrom = (start: number, step: number) =>
    Array.from({ length: intervals + 1 }, (_, i) => Number((start + step * i).toFixed(stepDecimals(step))));
  const spanned = (ticks: number[]): NiceScale => ({ ticks, domain: [ticks[0], ticks[intervals]] });

  if (hi - lo < 1e-9) {
    const place = lo === 0 ? 1 : Math.min(1, 10 ** Math.floor(Math.log10(Math.abs(lo)) + 1e-9));
    const step = opts.integer ? Math.max(1, place) : place;
    const centered = (Math.round(lo / step) - Math.floor(intervals / 2)) * step;
    return spanned(ticksFrom(lo >= 0 ? Math.max(0, centered) : Math.min(centered, -intervals * step), step));
  }

  const steps: number[] = [];
  const exp = Math.floor(Math.log10((hi - lo) / intervals));
  for (let e = exp - 1; e <= exp + 2; e++) {
    for (const m of [1, 2, 5]) if (!opts.integer || m * 10 ** e >= 1) steps.push(m * 10 ** e);
  }

  let spanning: number[] = [];
  for (let i = 0; !spanning.length; i++) {
    const step = steps[i] ?? steps[steps.length - 1] * 10 ** (i - steps.length + 1);
    const start = Math.floor(lo / step + 1e-9) * step;
    if (start + step * intervals >= hi - 1e-9) spanning = ticksFrom(start, step);
  }
  const extent = spanning[intervals] - spanning[0];
  if (opts.span || opts.zero || (hi - lo) / extent >= 0.75) return spanned(spanning);

  // Ticks inside the data cover at least 75% of its range, centred in it, so a weight chart never
  // shows its ticks bunched over half the plot. Neither fits: the spanning ticks after all.
  for (const step of [...steps].reverse()) {
    const reach = step * intervals;
    if (reach > hi - lo + 1e-9 || reach / (hi - lo) < 0.75) continue;
    const middle = (lo + (hi - lo - reach) / 2) / step;
    for (const start of [Math.ceil(middle - 1e-9) * step, Math.floor(middle + 1e-9) * step]) {
      if (start < lo - 1e-9 || start + reach > hi + 1e-9) continue;
      const pad = (hi - lo) * 0.05;
      return { ticks: ticksFrom(start, step), domain: [lo - pad, hi + pad] };
    }
  }
  return spanned(spanning);
}

/* ---------- Days ---------- */

const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * A calendar day as a whole number of days since 1970-01-01. "YYYY-MM-DD" (or the date part of an
 * ISO timestamp) is read as written; a Date uses its local calendar day. Never shifts across timezones.
 */
export function toDay(d: string | Date): number {
  if (typeof d === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS;
    d = new Date(d);
  }
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
}

const parts = (day: number) => {
  const d = new Date(day * DAY_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay() };
};

export const yearOf = (day: number) => parts(day).y;

/** The day number of the first of the month `months` after the month containing `day`. */
export function addMonths(day: number, months: number): number {
  const p = parts(day);
  return Date.UTC(p.y, p.m + months, 1) / DAY_MS;
}

/** "Sep 14"; with `weekday`, "Mon Sep 14"; with `year`, a trailing ", 2025". */
export function fmtDay(day: number, opts: { weekday?: boolean; year?: boolean } = {}): string {
  const p = parts(day);
  const text = `${MONTHS[p.m]} ${p.d}`;
  return `${opts.weekday ? `${WEEKDAYS[p.wd]} ` : ""}${text}${opts.year ? `, ${p.y}` : ""}`;
}

/** The axis label for a bucket that starts on `day`: "Sep 14", or "Oct" for months. */
export function fmtBucketTick(day: number, period: Period): string {
  return period === "month" ? MONTHS[parts(day).m] : fmtDay(day);
}

/** The full name of a bucket: "Sep 14", "Oct 5–11" or "Sep 28 – Oct 4" (format.ts weekRange), or "October 2026". */
export function fmtBucket(day: number, period: Period): string {
  if (period === "day") return fmtDay(day, { weekday: true });
  if (period === "month") {
    const p = parts(day);
    return `${MONTHS_LONG[p.m]} ${p.y}`;
  }
  const a = parts(day);
  return weekRange(`${a.y}-${String(a.m + 1).padStart(2, "0")}-${String(a.d).padStart(2, "0")}`);
}

/** Every bucket start from `first` to `last` inclusive, so a missing bucket is a gap, not a skipped column. */
export function bucketRange(first: number, last: number, period: Period): number[] {
  const out: number[] = [];
  for (let day = first; day <= last && out.length < 1000; ) {
    out.push(day);
    day = period === "day" ? day + 1 : period === "week" ? day + 7 : addMonths(day, 1);
  }
  return out;
}

/**
 * Date ticks for [start, end] (day numbers) that sit at least `minGap` pixels apart:
 * days, Mondays, every other Monday, then the first of every 1, 2, 3, 6 or 12 months.
 */
export function dateTicks(start: number, end: number, pxPerDay: number, minGap = 80): number[] {
  const isMonday = (n: number) => (n + 3) % 7 === 0;
  const dayRules: Array<[number, (n: number) => boolean]> = [
    [1, () => true],
    [2, (n) => n % 2 === 0],
    [7, isMonday],
    [14, (n) => isMonday(n) && Math.floor((n - 4) / 7) % 2 === 0],
  ];
  for (const [days, keep] of dayRules) {
    if (days * pxPerDay < minGap) continue;
    const ticks: number[] = [];
    for (let n = Math.ceil(start); n <= end; n++) if (keep(n)) ticks.push(n);
    return ticks;
  }
  for (const months of [1, 2, 3, 6, 12]) {
    if (months < 12 && months * 30.44 * pxPerDay < minGap) continue;
    const ticks: number[] = [];
    for (let n = addMonths(Math.ceil(start) - 1, 1); n <= end; n = addMonths(n, 1)) {
      if (parts(n).m % months === 0) ticks.push(n);
    }
    return ticks;
  }
  return [];
}

/* ---------- Numbers ---------- */

/** "1,284", "73.3", "−0.4": grouped, with a true minus. `decimals` fixes the places; otherwise up to 1. */
export function formatNumber(v: number, decimals?: number): string {
  const text = Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits: decimals ?? 0,
    maximumFractionDigits: decimals ?? 1,
  });
  return v < 0 && Number(text.replace(/,/g, "")) !== 0 ? `−${text}` : text;
}

/** The decimal places the data was recorded with (at most 2), so 74 prints as "74.0" beside 73.8. */
export function dataDecimals(values: Array<number | null>): number {
  const places = values.map((v) => (v === null ? 0 : (String(v).split(".")[1] ?? "").length));
  return Math.min(2, Math.max(0, ...places));
}

/** Tick text at the precision of the tick step, so a 0.5 step prints "73.5" and "74.0" alike. */
export function tickFormatter(ticks: number[]): (v: number) => string {
  const dp = ticks.length > 1 ? stepDecimals(Math.abs(ticks[1] - ticks[0])) : 0;
  return (v) => formatNumber(v, dp);
}

/* ---------- Smoothing ---------- */

/**
 * A time-aware exponential moving average over calendar days. `span` is in days: a 7-day EMA uses
 * α = 2 / (span + 1) per day, so a reading after a 3-day gap moves the trend as three days would.
 */
export function ema(points: { day: number; value: number }[], span: number): number[] {
  const alpha = 2 / (span + 1);
  const out: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (i === 0) {
      out.push(p.value);
      continue;
    }
    const k = 1 - (1 - alpha) ** Math.max(1, p.day - points[i - 1].day);
    out.push(out[i - 1] + k * (p.value - out[i - 1]));
  }
  return out;
}
