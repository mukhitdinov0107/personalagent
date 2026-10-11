// The day model (docs/DESIGN.md §8.3): when the workday runs, what the night between two workdays
// is, and when one day rolls over into the next. Pure and isomorphic: the server's free window,
// ranking, nudges and assistant context, and the client's Now block, spine and header verb, read
// the phase from the same hours, so they never disagree about whether it is night.
//
// A day runs from one rollover (default 04:00) to the next. Its workday sits inside it: a 09:00–22:00
// workday makes 04:00–09:00 "before", 09:00–22:00 "workday" and 22:00–04:00 "after", so 02:30 is
// still the evening of the day before, not the start of a free morning. A workday that runs past
// midnight (10:00–01:00) ends on the next calendar date, and the night after it still belongs to it.

import { isoDate, pad } from "./time";

/**
 * Working hours as "HH:MM". End before start means the workday runs past midnight. `day_rollover`
 * is when one day becomes the next (default 04:00): until then the night belongs to the day before.
 */
export type WorkingHours = { workday_start: string; workday_end: string; day_rollover?: string | null };

/** When the day rolls over unless the profile says otherwise. */
export const DEFAULT_ROLLOVER = "04:00";

/** Before today's workday starts, inside it, or after it ended (until the day rolls over). */
export type DayPhase = "before" | "workday" | "after";

const DAY_MIN = 1440;
const DEFAULT_START = 9 * 60;
const DEFAULT_END = 22 * 60;

/** Minutes since midnight of "HH:MM" (an unpadded "9:30" too), or null when it is not a time of day. */
export function minutesOfDay(hm: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hm ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/** "09:30" for "9:30" or "09:30"; null when it is not a time of day. */
export function normalizeHm(hm: string | null | undefined): string | null {
  const m = minutesOfDay(hm);
  return m == null ? null : hmOf(m);
}

const hmOf = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const clockOf = (d: Date) => d.getHours() * 60 + d.getMinutes();

/** The working hours as minutes since midnight, falling back to 09:00–22:00 for a value that is not a time. */
function bounds(hours: WorkingHours) {
  return { s: minutesOfDay(hours.workday_start) ?? DEFAULT_START, e: minutesOfDay(hours.workday_end) ?? DEFAULT_END };
}

const inside = (t: number, s: number, e: number) => (s === e ? true : s < e ? t >= s && t < e : t >= s || t < e);

/** True inside working hours ("HH:MM"), including a workday that wraps past midnight (22:00–02:00). */
export function isWorkingTime(time: string, hours: WorkingHours): boolean {
  const t = minutesOfDay(time);
  if (t == null) return false;
  const { s, e } = bounds(hours);
  return inside(t, s, e);
}

/** The rollover in minutes since midnight (see rolloverTime). */
function rolloverMin(hours: WorkingHours): number {
  const { s, e } = bounds(hours);
  // Round the clock: the day turns over when the workday does.
  if (s === e) return s;
  const want = minutesOfDay(hours.day_rollover) ?? minutesOfDay(DEFAULT_ROLLOVER)!;
  if (!inside(want, s, e)) return want;
  // The workday runs through it (18:00–05:00 at 04:00): the nearer edge of the workday instead.
  const toEnd = (e - want + DAY_MIN) % DAY_MIN;
  const sinceStart = (want - s + DAY_MIN) % DAY_MIN;
  return toEnd <= sinceStart ? e : s;
}

/**
 * When one day rolls over into the next, "HH:MM": `day_rollover` (default 04:00) when it falls
 * outside working hours. When the workday runs through it, the nearer edge of the workday: 05:00
 * for an 18:00–05:00 workday, 03:00 for a 03:00–12:00 one.
 */
export function rolloverTime(hours: WorkingHours): string {
  return hmOf(rolloverMin(hours));
}

/** The calendar date the day holding `now` began on (at the rollover), and its name. */
function anchor(now: Date, hours: WorkingHours) {
  const r = rolloverMin(hours);
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (clockOf(now) < r ? 1 : 0));
  // An early-morning rollover names the day for the date it starts on; one after noon for the next
  // date, which holds most of it.
  const key = r > DAY_MIN / 2 ? new Date(first.getFullYear(), first.getMonth(), first.getDate() + 1) : first;
  return { r, first, key: isoDate(key) };
}

/**
 * The day `now` belongs to, "YYYY-MM-DD": the calendar date, except that until the rollover the
 * night still belongs to the day before. At 02:30 on Saturday after a Friday evening it is Friday,
 * so a habit checked before bed counts for Friday.
 */
export function dayKey(now: Date, hours: WorkingHours): string {
  return anchor(now, hours).key;
}

/** The day around `now` and its workday, as instants. */
export type Workday = {
  /** The day `now` belongs to (dayKey). */
  day: string;
  /** When that day began (its rollover) and when the next begins. */
  dayStart: Date;
  dayEnd: Date;
  /** Its workday: `start` is at or after dayStart, `end` after start and at or before dayEnd. */
  start: Date;
  end: Date;
  phase: DayPhase;
  /** When the next workday starts: `start` before the workday, else the next day's start. */
  nextStart: Date;
};

/**
 * The day that holds `now`, its workday and where `now` falls in it. With 09:00–22:00 hours, 03:00
 * Saturday is "after" Friday's workday; 05:00 is "before" Saturday's, which starts at 09:00. With
 * 10:00–01:00 hours, 00:30 Saturday is still inside Friday's workday, which ends at 01:00 Saturday.
 */
export function workdayOf(now: Date, hours: WorkingHours): Workday {
  const { r, first, key } = anchor(now, hours);
  const { s, e } = bounds(hours);
  // A time of day on this day: on the date it began, or on the next one when it comes before the rollover.
  const at = (min: number, nextDate: boolean, plus = 0) =>
    new Date(first.getFullYear(), first.getMonth(), first.getDate() + (nextDate ? 1 : 0) + plus, Math.floor(min / 60), min % 60);
  const start = at(s, s < r);
  // The end at the rollover itself (or a round-the-clock workday) closes the day.
  const end = at(e, e <= r);
  const phase: DayPhase = now < start ? "before" : now < end ? "workday" : "after";
  return {
    day: key,
    dayStart: at(r, false),
    dayEnd: at(r, true),
    start,
    end,
    phase,
    nextStart: phase === "before" ? start : at(s, s < r, 1),
  };
}

/** Where `now` falls in its day: before the workday, inside it, or after it (until the rollover). */
export function dayPhase(now: Date, hours: WorkingHours): DayPhase {
  return workdayOf(now, hours).phase;
}

/**
 * The working hours stretched to take in a planned slot running at `now` outside them, so the plan
 * reads as working time while it runs: an 08:00–08:45 block before a 09:00 start moves the start to
 * 08:00, a 22:30–23:15 one after a 22:00 end moves the end to 23:15. Inside working hours, or for a
 * slot whose times are not "HH:MM", the hours as they are.
 */
export function coverSlot(hours: WorkingHours, slot: { start: string; end: string }, now: Date): WorkingHours {
  const phase = dayPhase(now, hours);
  const start = normalizeHm(slot.start);
  const end = normalizeHm(slot.end);
  if (phase === "workday" || !start || !end) return hours;
  return phase === "before" ? { ...hours, workday_start: start } : { ...hours, workday_end: end };
}

/** The working-hours fields of a profile, so the rollover travels with the hours. */
export function hoursOf(p: WorkingHours): WorkingHours {
  return { workday_start: p.workday_start, workday_end: p.workday_end, day_rollover: p.day_rollover ?? null };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * One line for the assistant's context about where `now` sits in the day, so it never reads the
 * night as free time: "Before working hours (09:00–22:00); the workday starts at 09:00.", "Inside
 * working hours (09:00–22:00); the workday ends at 22:00.", "After working hours (09:00–22:00); the
 * next workday starts Saturday at 09:00."
 */
export function describeDay(now: Date, hours: WorkingHours): string {
  const w = workdayOf(now, hours);
  const range = `(${hmOf(clockOf(w.start))}–${hmOf(clockOf(w.end))})`;
  if (w.phase === "before") return `Before working hours ${range}; the workday starts at ${hmOf(clockOf(w.start))}.`;
  if (w.phase === "workday") return `Inside working hours ${range}; the workday ends at ${hmOf(clockOf(w.end))}.`;
  return `After working hours ${range}; the next workday starts ${WEEKDAYS[w.nextStart.getDay()]} at ${hmOf(clockOf(w.nextStart))}.`;
}

/** "YYYY-MM-DD" `n` calendar days from `day`. */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + n));
}

/** The Monday that starts `day`'s week (weeks run Monday to Sunday). */
export function mondayOfDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return shiftDay(day, -((new Date(y, m - 1, d).getDay() + 6) % 7));
}

