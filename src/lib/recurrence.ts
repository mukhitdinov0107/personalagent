import { workdayOf, type WorkingHours } from "./day";
import { parseDate, pad } from "./time";

/*
 * Repeat rules for tasks. A rule is stored in one canonical form, which normalizeRecurrence makes
 * from whatever the person or the assistant wrote ("every monday", "every 2 weeks", "yearly",
 * "FREQ=WEEKLY;BYDAY=MO"):
 *
 *   daily | weekdays | weekly | biweekly | monthly | yearly
 *   every N days | every N weeks | every N months | every N years       (N of 2 or more)
 *   weekly:mon,wed | biweekly:tue | every 3 weeks:mon,fri              (days listed from Monday)
 *
 * A series keeps one rhythm: the dates the rule produces from the series' anchor (its first Do on
 * day, or its due day when it has none), stored on every occurrence as recurrence_anchor. Each
 * occurrence also keeps the date it stands for (recurrence_slot). Completing an occurrence creates
 * the next of those dates after its slot, so finishing late never moves the weekday or the day of
 * the month, finishing early never makes a second copy of the same date, and a monthly series on
 * the 31st lands on Feb 28 (29), then on Mar 31. A series with a deadline creates the first of them
 * whose deadline is still ahead, so last week's lab ticked on Tuesday still leaves this week's, due
 * Friday; one without a deadline creates the first after today too (the app's day, lib/day: at
 * 00:30 it is still the evening before). A deadline keeps the series' distance from the Do on day
 * (recurrence_due_offset). Moving one occurrence (Not today, Reschedule, a new Do on day) moves only
 * it; "Repeat from here" (repo.restartSeries) makes its dates the new rhythm.
 */

type Unit = "day" | "week" | "month" | "year";

/** A parsed rule: every `every` units; a weekly rule may name its weekdays (0 = Sunday). */
type Rule = { unit: Unit; every: number; days: number[] | null };

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Monday first, the order canonical day lists and labels use. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const WORKWEEK = [1, 2, 3, 4, 5];

const DAY_WORDS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const RRULE_DAYS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const RRULE_FREQ: Record<string, Unit> = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" };
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const UNIT_WORDS: Record<string, Unit> = {
  day: "day", days: "day", daily: "day", everyday: "day",
  week: "week", weeks: "week", weekly: "week",
  month: "month", months: "month", monthly: "month",
  year: "year", years: "year", yearly: "year", annual: "year", annually: "year",
};
/** Words that carry no meaning of their own in a rule ("repeats every monday at 9"). */
const FILLER = new Set(["every", "each", "on", "and", "the", "a", "an", "once", "per", "repeat", "repeats", "repeating", "recurring", "at", "in", "of"]);
const TIME_OF_DAY = new Set(["morning", "afternoon", "evening", "night", "noon"]);

/** A word table lookup that ignores Object.prototype ("constructor" is not a weekday). */
const own = (table: object, word: string | undefined) => word != null && Object.prototype.hasOwnProperty.call(table, word);

const dayWord = (t: string): number | undefined =>
  own(DAY_WORDS, t) ? DAY_WORDS[t] : t.length > 6 && t.endsWith("s") && own(DAY_WORDS, t.slice(0, -1)) ? DAY_WORDS[t.slice(0, -1)] : undefined;

/** "mon-fri", "monday to friday": the days of the range, wrapping past Sunday. */
const DAY_RANGE = new RegExp(`\\b(${Object.keys(DAY_WORDS).join("|")})\\s*(?:-|to|through|thru|until)\\s*(${Object.keys(DAY_WORDS).join("|")})\\b`, "g");
function expandRange(_: string, from: string, to: string): string {
  const out: string[] = [];
  for (let d = DAY_WORDS[from], i = 0; i < 7; d = (d + 1) % 7, i++) {
    out.push(DAY_KEYS[d]);
    if (d === DAY_WORDS[to]) break;
  }
  return out.join(" ");
}

function fromRRule(raw: string): Rule | null {
  let unit: Unit | null = null;
  let every = 1;
  let days: (number | undefined)[] | null = null;
  for (const part of raw.replace(/^rrule:/i, "").split(";")) {
    if (!part.trim()) continue;
    const [k, v] = part.split("=").map((x) => x?.trim().toUpperCase());
    if (!k || !v) return null;
    if (k === "FREQ") {
      unit = RRULE_FREQ[v] ?? null;
      if (!unit) return null;
    } else if (k === "INTERVAL") every = Number(v);
    else if (k === "BYDAY") days = v.split(",").map((d): number | undefined => RRULE_DAYS[d.trim()]);
    else if (k !== "WKST") return null; // COUNT, UNTIL, BYMONTHDAY…: not something a task can repeat by
  }
  if (!unit || !Number.isInteger(every) || every < 1) return null;
  if (!days) return { unit, every, days: null };
  const byDay = days;
  if (byDay.includes(undefined) || (unit !== "week" && !(unit === "day" && every === 1))) return null;
  return { unit: "week", every, days: WEEK.filter((d) => byDay.includes(d)) };
}

/** Times of day in a rule ("monday at 9am", "daily 18:30"): a task repeats by day, so they are dropped. */
const TIMES = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d{1,2}:\d{2}\b/g;
/** Rules that say "never repeats": they clear the rule instead of failing. */
const NEVER = /^(?:never|none|no|off|no repeat|does not repeat|doesn't repeat|don't repeat)$/i;

/** Reads a rule in any of the forms people and the assistant write. Null when it can't be read. */
function parseRule(input: string): Rule | null {
  const raw = input.trim();
  if (!raw) return null;
  if (/\bfreq\s*=/i.test(raw)) return fromRRule(raw);
  const text = raw
    .toLowerCase()
    .replace(TIMES, " ")
    .replace(/bi-weekly/g, "biweekly")
    .replace(/[–—]/g, "-")
    .replace(DAY_RANGE, expandRange);
  const tokens = text.split(/[\s,;:/&+.()]+/).filter(Boolean);
  const found: { unit: Unit | null; every: number | null } = { unit: null, every: null };
  let timeOfDay = false;
  const days = new Set<number>();
  // Each word may add a unit or an interval, but never contradict one ("weekly monthly").
  const add = (unit: Unit | null, every: number | null) => {
    if (unit && found.unit && found.unit !== unit) return false;
    if (every != null && found.every != null && found.every !== every) return false;
    found.unit = unit ?? found.unit;
    found.every = every ?? found.every;
    return true;
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const day = dayWord(t);
    let ok = true;
    if (day !== undefined) days.add(day);
    else if (t === "weekday" || t === "weekdays" || t === "workday" || t === "workdays") WORKWEEK.forEach((d) => days.add(d));
    else if (t === "weekend" || t === "weekends") [6, 0].forEach((d) => days.add(d));
    else if (t === "biweekly" || t === "fortnightly" || t === "fortnight") ok = add("week", 2);
    else if (t === "quarterly") ok = add("month", 3);
    else if (own(UNIT_WORDS, t)) ok = add(UNIT_WORDS[t], null);
    else if ((t === "other" || t === "second") && tokens[i - 1] === "every") ok = add(null, 2);
    else if (/^\d+$/.test(t) || own(NUMBER_WORDS, t)) {
      // "every 3 weeks": a number counts only before its unit, or as an hour after "at".
      const n = /^\d+$/.test(t) ? Number(t) : NUMBER_WORDS[t];
      ok = tokens[i - 1] === "at" ? n <= 24 : n >= 1 && n <= 400 && own(UNIT_WORDS, tokens[i + 1]) && add(null, n);
    } else if (TIME_OF_DAY.has(t)) timeOfDay = true;
    else ok = FILLER.has(t);
    if (!ok) return null;
  }
  const every = found.every ?? 1;
  if (days.size) {
    // Days belong to weekly rules ("every 2 weeks on mon"); "monthly on monday" is not one.
    if (found.unit === "month" || found.unit === "year" || (found.unit === "day" && every !== 1)) return null;
    return { unit: "week", every, days: WEEK.filter((d) => days.has(d)) };
  }
  const unit = found.unit ?? (timeOfDay && tokens.includes("every") ? "day" : null); // "every morning"
  return unit ? { unit, every, days: null } : null;
}

const sameDays = (a: number[], b: number[]) => a.length === b.length && a.every((d) => b.includes(d));

function canonical(r: Rule): string {
  if (r.days) {
    if (r.every === 1 && r.days.length === 7) return "daily";
    if (r.every === 1 && sameDays(r.days, WORKWEEK)) return "weekdays";
    const prefix = r.every === 1 ? "weekly" : r.every === 2 ? "biweekly" : `every ${r.every} weeks`;
    return `${prefix}:${r.days.map((d) => DAY_KEYS[d]).join(",")}`;
  }
  if (r.every === 1) return { day: "daily", week: "weekly", month: "monthly", year: "yearly" }[r.unit];
  if (r.unit === "week" && r.every === 2) return "biweekly";
  return `every ${r.every} ${r.unit}s`;
}

/** The forms a repeat rule can take, for error messages and the assistant's tool description. */
export const RECURRENCE_FORMS =
  "daily, weekdays, weekly, biweekly, monthly, yearly, every N days (or weeks, months, years), or weekdays such as weekly:mon,wed";

/** The canonical form of a repeat rule ("every monday" is "weekly:mon"), or null when it can't be read. */
export function normalizeRecurrence(input: string): string | null {
  const r = parseRule(input);
  return r ? canonical(r) : null;
}

/**
 * Checks a repeat rule before it is saved: its canonical form (null or "" clears it), or a sentence
 * saying what can be written instead.
 */
export function validateRecurrence(input: unknown): { rule: string | null } | { error: string } {
  if (input == null || (typeof input === "string" && (!input.trim() || NEVER.test(input.trim())))) return { rule: null };
  const rule = typeof input === "string" ? normalizeRecurrence(input) : null;
  return rule ? { rule } : { error: `Couldn't read the repeat rule “${String(input)}”. Use ${RECURRENCE_FORMS}.` };
}

/** "Every day", "Weekdays", "Every 2 weeks", "Every Mon, Wed", "Every 3 weeks on Fri"; an unreadable rule reads as written. */
export function recurrenceLabel(rule: string | null | undefined): string {
  if (!rule) return "Never";
  const r = parseRule(rule);
  if (!r) return rule[0].toUpperCase() + rule.slice(1);
  if (r.days) {
    if (r.every === 1 && r.days.length === 7) return "Every day";
    if (r.every === 1 && sameDays(r.days, WORKWEEK)) return "Weekdays";
    const names = r.days.map((d) => DAY_LABELS[d]).join(", ");
    return r.every === 1 ? `Every ${names}` : `Every ${r.every} weeks on ${names}`;
  }
  if (r.every === 1) return { day: "Every day", week: "Every week", month: "Every month", year: "Every year" }[r.unit];
  return `Every ${r.every} ${r.unit}s`;
}

// ---------- The series grid ----------

/** A calendar date as a whole-day number: DST never shifts the arithmetic. Its fields come from the UTC getters. */
type Day = number;
const DAY_MS = 86_400_000;
const dayNumber = (y: number, m: number, d: number): Day => Date.UTC(y, m, d) / DAY_MS;
const fieldsOf = (n: Day) => {
  const u = new Date(n * DAY_MS);
  return { y: u.getUTCFullYear(), m: u.getUTCMonth(), d: u.getUTCDate(), wd: u.getUTCDay() };
};
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const localDay = (d: Date): Day => dayNumber(d.getFullYear(), d.getMonth(), d.getDate());
const isoDay = (n: Day) => {
  const f = fieldsOf(n);
  return `${f.y}-${pad(f.m + 1)}-${pad(f.d)}`;
};
const mondayOf = (n: Day) => n - ((fieldsOf(n).wd + 6) % 7);

/** The local calendar day of a stored date ("YYYY-MM-DD", "YYYY-MM-DDTHH:MM", or an instant). */
function dayOf(s: string | null | undefined): Day | null {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/.test(s)) {
    const [y, m, d] = s.slice(0, 10).split("-").map(Number);
    return dayNumber(y, m - 1, d);
  }
  const p = parseDate(s);
  return p ? localDay(p) : null;
}

/** Whether day `n` is one of the rule's dates counted from `anchor` (never before it). */
function onGrid(r: Rule, anchor: Day, n: Day): boolean {
  if (n < anchor) return false;
  const a = fieldsOf(anchor);
  const d = fieldsOf(n);
  switch (r.unit) {
    case "day":
      return (n - anchor) % r.every === 0;
    case "week":
      if (!r.days) return (n - anchor) % (7 * r.every) === 0;
      return r.days.includes(d.wd) && ((mondayOf(n) - mondayOf(anchor)) / 7) % r.every === 0;
    case "month":
      // The anchor's day of the month, or the month's last day when it is shorter.
      return ((d.y - a.y) * 12 + d.m - a.m) % r.every === 0 && d.d === Math.min(a.d, daysInMonth(d.y, d.m));
    case "year":
      return (d.y - a.y) % r.every === 0 && d.m === a.m && d.d === Math.min(a.d, daysInMonth(d.y, d.m));
  }
}

/** More than the longest gap between two of a rule's dates, so a search always finds the next one. */
const span = (r: Rule) => { const len = { day: 1, week: 7, month: 31, year: 366 }[r.unit]; return len * r.every + 7; };

/** The first of the rule's dates strictly after `after`. */
function gridAfter(r: Rule, anchor: Day, after: Day): Day {
  const start = Math.max(after + 1, anchor);
  for (let n = start; n <= start + span(r); n++) if (onGrid(r, anchor, n)) return n;
  return start;
}

/** The last of the rule's dates on or before `n`: the slot an occurrence moved from (the anchor before the first). */
function gridOnOrBefore(r: Rule, anchor: Day, n: Day): Day {
  for (let k = n; k > anchor && k >= n - span(r); k--) if (onGrid(r, anchor, k)) return k;
  return anchor;
}

/**
 * Next occurrence strictly after `from`, counting the rule's dates from `from` itself. Returns null
 * for a rule that can't be read (the task then simply doesn't repeat).
 */
export function nextOccurrence(rule: string, from: Date): Date | null {
  const r = parseRule(rule);
  if (!r) return null;
  const f = fieldsOf(gridAfter(r, localDay(from), localDay(from)));
  return new Date(f.y, f.m, f.d);
}

export type RecurringDates = {
  scheduled_for: string | null;
  deadline: string | null;
  recurrence_anchor?: string | null;
  recurrence_due_offset?: number | null;
  recurrence_slot?: string | null;
};

export type Series = { recurrence_anchor: string | null; recurrence_due_offset: number | null; recurrence_slot: string | null };

/**
 * Where a series' rhythm starts, from an occurrence's dates: its Do on day (or due day), which is
 * also the date this occurrence stands for, and the days from the Do on day to the deadline. Set
 * when the rule is set, a task's dates change shape, or Repeat from here restarts the rhythm.
 */
export function seriesOf(task: { scheduled_for: string | null; deadline: string | null }): Series {
  const doDay = dayOf(task.scheduled_for);
  const dueDay = dayOf(task.deadline);
  const anchor = doDay ?? dueDay;
  const day = anchor == null ? null : isoDay(anchor);
  return { recurrence_anchor: day, recurrence_due_offset: doDay != null && dueDay != null ? dueDay - doDay : null, recurrence_slot: day };
}

/** Working hours when the caller has no profile: the profile's defaults (09:00–22:00, rollover 04:00). */
const DEFAULT_HOURS: WorkingHours = { workday_start: "09:00", workday_end: "22:00" };

/**
 * The next occurrence's dates when one is finished at `now`, and the series fields to store on the
 * copy. The date is the series' first after the one the finished occurrence stands for (its slot,
 * wherever it was moved): with a deadline, the first whose deadline (at the series' distance, with
 * its time of day) is still ahead, so an occurrence whose Do on day came while the last one waited
 * is never skipped; without one, the first after today too, where today is the app's day for
 * `hours` (lib/day workdayOf), so a tick at 00:30 belongs to the evening before. Null for a rule
 * that can't be read.
 */
export function nextTaskDates(rule: string, task: RecurringDates, now = new Date(), hours: WorkingHours = DEFAULT_HOURS): Required<RecurringDates> | null {
  const r = parseRule(rule);
  if (!r) return null;
  const doDay = dayOf(task.scheduled_for);
  const dueDay = dayOf(task.deadline);
  const today = dayOf(workdayOf(now, hours).day) ?? localDay(now);
  const anchor = dayOf(task.recurrence_anchor) ?? doDay ?? dueDay ?? today;
  let offset = task.recurrence_due_offset ?? null;
  // A series from before the offset was stored: measure from the slot the Do on day moved from.
  if (offset == null && doDay != null && dueDay != null) offset = dueDay - gridOnOrBefore(r, anchor, Math.min(doDay, dueDay));
  // An occurrence from before slots were stored: its own day, or the day its deadline points back
  // to when it was pulled earlier.
  const ownDay = doDay ?? dueDay ?? today;
  const slot = dayOf(task.recurrence_slot) ?? (doDay != null && dueDay != null && offset != null ? Math.max(ownDay, dueDay - offset) : ownDay);
  const due = task.deadline && dueDay != null ? task.deadline : null;
  const deadlineOf = (n: Day) => (due ? isoDay(n + (offset ?? 0)) + (due.length > 10 ? due.slice(10) : "") : null);
  let next: Day;
  if (!due) next = gridAfter(r, anchor, Math.max(anchor, slot, today));
  else {
    // A date whose deadline day is two or more days before today is surely past (whatever the
    // rollover or the deadline's time of day): skip those at once, then check the rest to the minute.
    next = gridAfter(r, anchor, Math.max(anchor, slot, today - (offset ?? 0) - 2));
    for (let d = parseDate(deadlineOf(next)); d && d < now; d = parseDate(deadlineOf(next))) next = gridAfter(r, anchor, next);
  }
  return {
    scheduled_for: task.scheduled_for || !task.deadline ? isoDay(next) : null,
    deadline: deadlineOf(next),
    recurrence_anchor: isoDay(anchor),
    recurrence_due_offset: offset,
    recurrence_slot: isoDay(next),
  };
}

/**
 * Whether an occurrence sits off its series' rhythm, moved there by hand: its day (Do on, else due)
 * is not one of the series' dates, or its deadline is not at the series' distance. Only it moved;
 * Repeat from here (repo.restartSeries) makes its dates the rhythm.
 */
export function offRhythm(rule: string, task: RecurringDates): boolean {
  const r = parseRule(rule);
  const anchor = dayOf(task.recurrence_anchor);
  const doDay = dayOf(task.scheduled_for);
  const dueDay = dayOf(task.deadline);
  const day = doDay ?? dueDay;
  if (!r || anchor == null || day == null) return false;
  if (!onGrid(r, anchor, day)) return true;
  return doDay != null && dueDay != null && task.recurrence_due_offset != null && dueDay - doDay !== task.recurrence_due_offset;
}

