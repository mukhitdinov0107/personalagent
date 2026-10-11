// Shared by the Review page and its reading panel (docs/DESIGN.md §5.12). Pure helpers: the
// range, previous-period totals by client subtraction (§8.3 Phase 1), and review ids and previews.

import { monthDay, pluralize } from "@/lib/format";
import type { Analytics } from "@/lib/analytics";

/**
 * "Tasks take 1.3× your estimate (12 tasks). Pad estimates or split tasks." Two significant digits
 * ("0.45×"), or "under a tenth of" below 0.1, so a small ratio never rounds to "0×". The server sends
 * no ratio until enough tasks have both an estimate and tracked time (lib/analytics
 * ESTIMATE_MIN_TASKS): one quick task says nothing about how you estimate.
 */
export function estimateSentence(ratio: number | null, count?: number): string | null {
  if (ratio === null || !(ratio > 0)) return null;
  const x = ratio < 0.1 ? "under a tenth of" : `${ratio.toLocaleString("en-US", { maximumSignificantDigits: 2 })}×`;
  const base = `Tasks take ${x} your estimate${count ? ` (${pluralize(count, "task")})` : ""}`;
  if (ratio >= 1.15) return `${base}. Pad estimates or split tasks.`;
  if (ratio <= 0.85) return `${base}. Your estimates run long; trim them.`;
  return `${base}, which is close.`;
}

export const RANGES = [7, 30, 90] as const;
export type Range = (typeof RANGES)[number];
export const DEFAULT_RANGE: Range = 30;

export function parseRange(raw: string | null | undefined): Range {
  const n = Number(raw);
  return (RANGES as readonly number[]).includes(n) ? (n as Range) : DEFAULT_RANGE;
}

export const analyticsUrl = (days: number) => `/api/analytics?days=${days}`;

/** The range in the address bar, read where no router hook is at hand (the Inspector panel). */
export function rangeFromLocation(): Range {
  return typeof window === "undefined" ? DEFAULT_RANGE : parseRange(new URLSearchParams(window.location.search).get("range"));
}

export type Totals = Analytics["totals"];
export type Review = Analytics["reviews"][number];

/** The period before the window: the 2N window minus the N window. Null until both are loaded. */
export function previousPeriod(current: Analytics | null, doubled: Analytics | null) {
  if (!current || !doubled) return null;
  const t = current.totals;
  const d = doubled.totals;
  return {
    minutes: Math.max(0, d.minutes - t.minutes),
    completed: Math.max(0, d.completed - t.completed),
    created: Math.max(0, d.created - t.created),
    deferred: Math.max(0, d.deferred - t.deferred),
    sessions: Math.max(0, doubled.focus.sessions - current.focus.sessions),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");
/** The local calendar day of an instant, "YYYY-MM-DD", for the day formatters. */
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** "Sep 14": a day in a window label or a week row (from @/lib/format). */
export { monthDay };

/** "Sep 8 – Oct 8" for the last `days` days, and the same length before it. */
export function windows(days: number, now: Date) {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - days);
  const prevEnd = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1);
  const prevStart = new Date(start.getFullYear(), start.getMonth(), start.getDate() - days);
  return {
    current: `${monthDay(start)} – ${monthDay(end)}`,
    previous: `${monthDay(prevStart)} – ${monthDay(prevEnd)}`,
  };
}

/** A stored review's id (its activity row), for ?panel=review:<id>. */
export const reviewId = (r: Pick<Review, "id">) => r.id;

export const reviewKind = (r: Pick<Review, "kind">) => (r.kind === "review_weekly" ? "Weekly" : "Daily");

/** The first sentence-bearing line of a review, without Markdown marks, for its one-line preview. */
export function reviewPreview(summary: string): string {
  for (const raw of summary.split("\n")) {
    const line = raw.trim();
    if (!line || /^#{1,6}\s/.test(line) || /^[-*_]{3,}$/.test(line)) continue;
    return line
      .replace(/^([-*+]|\d+\.)\s+/, "")
      .replace(/^>\s*/, "")
      .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, "$1$2")
      .replace(/\*([^*]+)\*|_([^_]+)_/g, "$1$2")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  }
  return "";
}

const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/** "Weekly, Sundays at 18:00", or "Weekly review is off" when automation has it turned off. */
export function scheduleText(automation: { weekly_review: boolean; weekly_review_day: number; weekly_review_time: string } | undefined) {
  if (!automation) return null;
  if (!automation.weekly_review) return "Automatic weekly review is off";
  return `Weekly, ${WEEKDAYS[automation.weekly_review_day] ?? "Sundays"} at ${automation.weekly_review_time}`;
}
