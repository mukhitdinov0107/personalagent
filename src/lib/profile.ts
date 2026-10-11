import { ensureClasses } from "./classes";
import { DEFAULT_ROLLOVER, workdayOf } from "./day";
import { effectiveAvailableMin, freeWindow, planCommitments, type FreeWindow, type PlanCommitment } from "./freewindow";
import { db } from "./db";
import { eventsBetween, getPlan, getSetting, setSetting } from "./repo";
import { addDays, isoDate, isoDateTime } from "./time";
import type { CalendarEvent } from "./types";

export type Profile = {
  name: string;
  about: string; // education, career, skills, interests — free text
  workday_start: string; // HH:MM
  workday_end: string; // HH:MM
  /** HH:MM when one day becomes the next (lib/day rolloverTime); until then the night belongs to the day before. */
  day_rollover?: string;
  deep_work: "morning" | "afternoon" | "evening";
  session_min: number; // preferred focus session length
};

export const DEFAULT_PROFILE: Profile = {
  name: "",
  about: "",
  workday_start: "09:00",
  workday_end: "22:00",
  day_rollover: DEFAULT_ROLLOVER,
  deep_work: "morning",
  session_min: 60,
};

export function getProfile(): Profile {
  const raw = getSetting("profile");
  return raw ? { ...DEFAULT_PROFILE, ...JSON.parse(raw) } : DEFAULT_PROFILE;
}

export function saveProfile(p: Partial<Profile>): Profile {
  const next = { ...getProfile(), ...p };
  setSetting("profile", JSON.stringify(next));
  return next;
}

/**
 * Today's self-reported state. Resets by date. A manual free time holds until `available_until`
 * (the next event start, or workday end) and is ignored after that, so ranking falls back to the calendar.
 */
export type DayState = {
  date: string;
  energy: "low" | "medium" | "high" | null;
  available_min: number | null;
  /** Local "YYYY-MM-DDTHH:MM" when a manual `available_min` expires; set by the server. */
  available_until?: string | null;
};

export function getDayState(today: string, now = new Date()): DayState {
  const raw = getSetting("day_state");
  const s = raw ? (JSON.parse(raw) as DayState) : null;
  if (!s || s.date !== today) return { date: today, energy: null, available_min: null, available_until: null };
  const expired = !!s.available_until && isoDateTime(now) >= s.available_until;
  return expired ? { ...s, available_min: null, available_until: null } : { ...s, available_until: s.available_until ?? null };
}

/**
 * Saves the day state. A new manual free time is stamped to expire when the current free window
 * ends; with no window left, when the workday ends, and after it (01:00 with 09:00–22:00 hours)
 * when the day rolls over, so time set at night never carries into the next day's ranking.
 */
export function saveDayState(s: DayState, now = new Date()) {
  const prev = getDayState(s.date, now);
  const available_min = s.available_min ?? null;
  const available_until =
    available_min === null ? null : available_min === prev.available_min && prev.available_until ? prev.available_until : manualExpiry(now);
  setSetting("day_state", JSON.stringify({ date: s.date, energy: s.energy ?? null, available_min, available_until }));
}

/** When a manual free time set at `now` expires (see saveDayState). */
function manualExpiry(now: Date): string {
  const window = currentFreeWindow(now);
  if (window) return window.end;
  const day = workdayOf(now, getProfile());
  return isoDateTime(day.phase === "after" ? day.dayEnd : day.end);
}

/**
 * The free window right now (or after the event in progress), from the synced calendar, today's
 * plan commitments (a meal, a planned class, and task blocks still to come: planCommitments) and
 * working hours (lib/day): before the workday it starts when the workday does, and after it there
 * is none. A task block holds its time only while its task is open and still for today. Ranking,
 * the shell's ranking line, the nudges and the assistant's context all read this one window.
 */
export function currentFreeWindow(now = new Date()): FreeWindow<CalendarEvent | PlanCommitment> | null {
  ensureClasses(); // classes from course schedules are events too (lib/classes): a lecture is never free time
  // Yesterday through tomorrow covers events in progress and a workday that runs past midnight.
  const events = eventsBetween(isoDate(addDays(now, -1)), isoDate(addDays(now, 2)));
  const today = isoDate(now);
  const blocks = getPlan(today)?.blocks;
  const held = waitingTaskIds(blocks?.flatMap((b) => (b.task_id != null ? [b.task_id] : [])) ?? [], today);
  const busy: (CalendarEvent | PlanCommitment)[] = [...events, ...planCommitments(blocks, today, now, (id) => !held.has(id))];
  return freeWindow(busy, now, getProfile());
}

/** Of these tasks, the ones still open and for today (not done, cancelled or moved to a later day). */
function waitingTaskIds(ids: readonly number[], today: string): Set<number> {
  if (!ids.length) return new Set();
  const rows = db()
    .prepare(
      `SELECT id FROM tasks WHERE id IN (${ids.map(() => "?").join(", ")}) AND status IN ('todo','in_progress')
         AND (scheduled_for IS NULL OR substr(scheduled_for, 1, 10) <= ?)`,
    )
    .all(...ids, today) as { id: number }[];
  return new Set(rows.map((r) => r.id));
}

/** What ranking uses everywhere: the manual free time if set and unexpired, else the calendar's free window. */
export function rankingInputs(now = new Date()) {
  const day = getDayState(isoDate(now), now);
  const free = currentFreeWindow(now);
  return { day, freeWindow: free, availableMin: effectiveAvailableMin(day, free), energy: day.energy };
}

/** Background behaviour the scheduler follows. */
export type Automation = {
  auto_plan: boolean; // generate today's plan at the start of the day
  weekly_review: boolean;
  weekly_review_day: number; // 0 = Sunday
  weekly_review_time: string; // HH:MM
  notifications: boolean; // generate smart nudges
  browser_notifications: boolean; // also show OS notifications while the app is open
};

export const DEFAULT_AUTOMATION: Automation = {
  auto_plan: true,
  weekly_review: true,
  weekly_review_day: 0,
  weekly_review_time: "18:00",
  notifications: true,
  browser_notifications: false,
};

export function getAutomation(): Automation {
  const raw = getSetting("automation");
  return raw ? { ...DEFAULT_AUTOMATION, ...JSON.parse(raw) } : DEFAULT_AUTOMATION;
}

export function saveAutomation(a: Partial<Automation>): Automation {
  const next = { ...getAutomation(), ...a };
  setSetting("automation", JSON.stringify(next));
  return next;
}

