import { minutesOfDay, workdayOf, type WorkingHours } from "@/lib/day";
import { parseUtc } from "@/lib/format";
import { holdsTime } from "@/lib/freewindow";
import { isoDate } from "@/lib/time";
import type { Task } from "@/lib/types";

// Day arithmetic for Today and Tasks. The day labels (the Coming up column's "Sat 10", the
// Logbook's "Mon Oct 5", the header's "Thursday, October 8") live in @/lib/format.

export { dayHeading, longDate, shortDay } from "@/lib/format";

/** Local "YYYY-MM-DD", `n` calendar days from `now`'s day. */
export function dayFrom(now: Date, n: number): string {
  return isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
}

/** The local day of a stored date ("2026-10-12" or "2026-10-12T23:59"), or null. */
export const dayOf = (value: string | null | undefined): string | null => (value ? value.slice(0, 10) : null);

/** The local day an instant fell on: completed_at (ISO) or a SQLite UTC timestamp. */
export function localDay(instant: string): string {
  return isoDate(parseUtc(instant));
}

/** A local "YYYY-MM-DD" as a Date at midnight. */
const atMidnight = (day: string) => new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));

/** Whole days from today to `day` (0 today, 1 tomorrow, −1 yesterday). */
export function daysFromToday(day: string, now: Date): number {
  const today = atMidnight(dayFrom(now, 0));
  return Math.round((atMidnight(day).getTime() - today.getTime()) / 86_400_000);
}

/** Minutes since midnight of an "HH:MM". */
export const minutesOf = (hm: string) => +hm.slice(0, 2) * 60 + +hm.slice(3, 5);

/**
 * The header's "planned" readout: minutes of plan blocks that are work. Free time and every block
 * that holds time (holdsTime: a meal, the gym, a break, a class, a commute) are not work; a task
 * or focus block, or one with no kind, is. "9:30" reads as 09:30.
 */
export function plannedMinutes(blocks: readonly { start: string; end: string; kind?: string | null }[]): number {
  return blocks
    .filter((b) => (b.kind ?? "").trim().toLowerCase() !== "free" && !holdsTime(b.kind))
    .reduce((sum, b) => {
      const start = minutesOfDay(b.start);
      const end = minutesOfDay(b.end);
      return start == null || end == null ? sum : sum + Math.max(0, end - start);
    }, 0);
}

/**
 * Today's header verb (§5.1), by where now falls in the day (lib/day): before and through the
 * workday, Plan my day until there is a plan, then Re-plan from now; from three hours before the
 * workday ends, Review today; once it has ended (until the day rolls over), Review today, or Weekly
 * review when that day is a Friday to Sunday. A workday past midnight (10:00–01:00) counts from its
 * own start and end, so its morning reads Plan my day, never the end of the day.
 */
export function slotFor(now: Date, hasPlan: boolean, hours: WorkingHours): "plan" | "replan" | "review" | "weekly" {
  const day = workdayOf(now, hours);
  if (day.phase === "after") return [5, 6, 0].includes(atMidnight(day.day).getDay()) ? "weekly" : "review";
  if (day.phase === "workday" && day.end.getTime() - now.getTime() <= 180 * 60_000) return "review";
  return hasPlan ? "replan" : "plan";
}

/** The Monday that starts `day`'s week: weeks run Monday to Sunday, as on Goals and Fitness. */
export function mondayOf(day: string): string {
  const d = atMidnight(day);
  return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));
}

/** Moved past today (Not today, or a later Do on day): the task waits for that day, off Today. */
export const waitsPastToday = (t: Pick<Task, "scheduled_for">, today: string) => (dayOf(t.scheduled_for) ?? "") > today;

/**
 * For today: due or scheduled on or before today, unless it was moved to a later day. Not today on
 * an overdue task sets its Do on day to tomorrow, so it waits for that day like any other task.
 * The Today header's count, Up next, Review today and the Tasks page's Today view all read this.
 */
export function isForToday(t: Pick<Task, "deadline" | "scheduled_for">, today: string): boolean {
  if (waitsPastToday(t, today)) return false;
  return (dayOf(t.deadline) ?? "9999") <= today || (dayOf(t.scheduled_for) ?? "9999") <= today;
}
