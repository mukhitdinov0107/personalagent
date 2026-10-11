// When graded work is due and when it's over, for ranking (priority.ts) and prep (prep.ts). Pure,
// so neither module has to import the other. A syllabus that gave a range instead of a day leaves
// a provisional due_at inside it and the range in due_window (docs/DESIGN.md §5.4): the item can
// still fall on any day up to the range's end.

import { monthDay } from "./format";
import { parseDate } from "./time";
import type { Assessment } from "./types";

export type ItemDates = Pick<Assessment, "status" | "grade" | "due_at"> & { due_window?: string | null };

/** The day part of a stored date, or null when it isn't one ("next week"). */
export function dayOfDate(s: string | null | undefined): string | null {
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) && parseDate(s) ? s.slice(0, 10) : null;
}

/** The last day of the item's range while its date is provisional ("2026-10-23"), else null. */
function windowEnd(a: Pick<ItemDates, "due_window">): string | null {
  const m = a.due_window ? /^\d{4}-\d{2}-\d{2}\/(\d{4}-\d{2}-\d{2})$/.exec(a.due_window) : null;
  return m && parseDate(m[1]) ? m[1] : null;
}

/** The latest the item can be due: its date, or its range's last day (to 23:59) when that's later. */
function latestDue(a: ItemDates): string | null {
  const end = windowEnd(a);
  const day = dayOfDate(a.due_at);
  return end && (!day || end > day) ? end : a.due_at;
}

/** Handed in, graded or past (a range's last day for a provisional date): it no longer makes anything urgent. */
export function assessmentOver(a: ItemDates, now = new Date()): boolean {
  if (a.status !== "upcoming" || (a.grade !== null && a.grade !== undefined)) return true;
  const due = parseDate(latestDue(a));
  return !!due && due.getTime() < now.getTime();
}

/**
 * The date that makes an item urgent: its due date, or once a provisional day has passed inside a
 * range that hasn't, the range's last day (the sitting may still come).
 */
export function itemDue(a: ItemDates, now = new Date()): string | null {
  const due = parseDate(a.due_at);
  return due && due.getTime() < now.getTime() && !assessmentOver(a, now) ? latestDue(a) : a.due_at;
}

/** The item's last day, for comparing a task's own deadline with it. */
export function itemLastDay(a: ItemDates): string | null {
  return dayOfDate(latestDue(a));
}

/**
 * The range a provisional due date sits in, "Oct 19–23" or "Oct 30 – Nov 2", or null when the date
 * is the stated one (docs/DESIGN.md §5.4, date windows). Isomorphic: the calendar's chips say it
 * as University does.
 */
export function dueWindowText(a: Pick<ItemDates, "due_window">): string | null {
  const m = a.due_window ? /^(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/.exec(a.due_window) : null;
  const [start, end] = m ? [parseDate(m[1]), parseDate(m[2])] : [null, null];
  if (!start || !end) return null;
  return start.getMonth() === end.getMonth() ? `${monthDay(start)}–${end.getDate()}` : `${monthDay(start)} – ${monthDay(end)}`;
}

