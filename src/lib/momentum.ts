import { shellCounts } from "./counts";
import { dayKey, mondayOfDay, shiftDay, type WorkingHours } from "./day";
import { db } from "./db";
import { focusCap } from "./focus";
import { parseUtc, sqliteNow } from "./format";
import { habitDue, habitStatuses } from "./habits";
import { getProfile } from "./profile";
import { getSetting, setSetting } from "./repo";

/*
 * Momentum (GET /api/momentum): the Mac app's streak and daily rings. A day is the app's day
 * (lib/day dayKey, rolling over at 04:00 by default), so a task finished at 01:30 counts for the
 * evening before, as a habit checked then does. Three things make a day:
 *
 * - focus: the minutes ended focus sessions logged, on the day each started, plus the running
 *   session's minutes so far (capped as a stop would cap them, lib/focus focusCap) on today;
 * - tasks: completions in the activity log (reopening a task takes its entry back, so the log is
 *   what was really done);
 * - habits: check-ins, whose dates are day keys already.
 *
 * A day is active with 25 minutes of focus, a task done or a habit checked. The streak counts
 * active days back from today, or from yesterday while today isn't active yet: the day isn't over.
 */

export type MomentumDay = { day: string; focusMin: number; tasksDone: number; habitsDone: number; active: boolean };

export type Momentum = {
  /** Today's day key. */
  day: string;
  /** The daily targets (POST /api/momentum). */
  goals: { focusMin: number; tasks: number };
  today: { focusMin: number; tasksDone: number; habitsDone: number; habitsDue: number; plannedTasks: number };
  streak: { current: number; best: number; activeToday: boolean };
  /** This week (Monday to Sunday, by day key) against all of last week. */
  week: { focusMin: number; tasksDone: number; activeDays: number; lastWeekFocusMin: number; lastWeekTasksDone: number };
  /** The last DAYS_SHOWN days, oldest first; the last one is today. */
  days: MomentumDay[];
  bests: { longestSessionMin: number; bestDayFocusMin: number; bestDayFocusDay: string | null; mostTasksInDay: number };
};

export type MomentumGoals = Momentum["goals"];

export const DEFAULT_GOALS: MomentumGoals = { focusMin: 120, tasks: 3 };
/** What a daily target may be set to, inclusive: minutes of focus, and tasks. */
export const FOCUS_GOAL_RANGE = [15, 720] as const;
export const TASK_GOAL_RANGE = [1, 30] as const;

const KEY = "momentum";
/** How far back the streak and the bests look. */
const SCAN_DAYS = 365;
const DAYS_SHOWN = 84;
/** The focus minutes that make a day active on their own. */
const ACTIVE_FOCUS_MIN = 25;

/** A target in its range: a whole number from lo to hi. */
export const fitsRange = (n: unknown, [lo, hi]: readonly [number, number]): n is number => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;

/** The daily targets as saved (settings `momentum`, {focus_min, tasks}); a missing or damaged value reads as its default. */
export function momentumGoals(): MomentumGoals {
  let saved: { focus_min?: unknown; tasks?: unknown } = {};
  try {
    const raw: unknown = JSON.parse(getSetting(KEY) ?? "{}");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) saved = raw;
  } catch {
    // Not JSON: the defaults stand until the targets are set again.
  }
  return {
    focusMin: fitsRange(saved.focus_min, FOCUS_GOAL_RANGE) ? saved.focus_min : DEFAULT_GOALS.focusMin,
    tasks: fitsRange(saved.tasks, TASK_GOAL_RANGE) ? saved.tasks : DEFAULT_GOALS.tasks,
  };
}

/** Saves the targets given (the caller has checked their ranges); the other one keeps its value. */
export function saveMomentumGoals(patch: Partial<MomentumGoals>): MomentumGoals {
  const next = { ...momentumGoals(), ...patch };
  setSetting(KEY, JSON.stringify({ focus_min: next.focusMin, tasks: next.tasks }));
  return next;
}

/** The day a stored stamp belongs to: SQLite's UTC "YYYY-MM-DD HH:MM:SS" or an ISO instant. Null when it isn't one. */
export function stampDay(stamp: string, hours: WorkingHours): string | null {
  const at = parseUtc(stamp);
  return isNaN(at.getTime()) ? null : dayKey(at, hours);
}

/** What momentum is made of: read in one statement (momentumRows), or given by a test. */
export type MomentumRows = {
  /** Ended focus sessions: when each started and the minutes it logged. */
  focus: { at: string; minutes: number }[];
  /** When each task completion was logged. */
  tasks: string[];
  /** Habit check-ins per day. */
  habits: { day: string; count: number }[];
  /** The running session, if any. */
  running: { started_at: string; planned_min: number | null } | null;
};

/** Today's habits and planned tasks, which come from their own readers (habitStatuses, the shell's count). */
export type MomentumToday = Pick<Momentum["today"], "habitsDone" | "habitsDue" | "plannedTasks">;

const isActive = (d: Omit<MomentumDay, "active">) => d.focusMin >= ACTIVE_FOCUS_MIN || d.tasksDone >= 1 || d.habitsDone >= 1;

/** Momentum from its rows at `now`: pure, so the day model, the streak and the week can be tested on their own. */
export function computeMomentum(now: Date, hours: WorkingHours, goals: MomentumGoals, rows: MomentumRows, today: MomentumToday): Momentum {
  const day = dayKey(now, hours);
  const first = shiftDay(day, -(SCAN_DAYS - 1));
  const byDay = new Map<string, Omit<MomentumDay, "active">>();
  for (let d = first; d <= day; d = shiftDay(d, 1)) byDay.set(d, { day: d, focusMin: 0, tasksDone: 0, habitsDone: 0 });

  let longestSessionMin = 0;
  for (const f of rows.focus) {
    const bucket = byDay.get(stampDay(f.at, hours) ?? "");
    if (!bucket) continue;
    bucket.focusMin += f.minutes;
    longestSessionMin = Math.max(longestSessionMin, f.minutes);
  }
  if (rows.running) {
    // Whole minutes so far, counted as a stop now would count them.
    const ran = Math.floor((now.getTime() - parseUtc(rows.running.started_at).getTime()) / 60_000);
    const minutes = Number.isFinite(ran) ? Math.min(Math.max(0, ran), focusCap(rows.running.planned_min)) : 0;
    byDay.get(day)!.focusMin += minutes;
    longestSessionMin = Math.max(longestSessionMin, minutes);
  }
  for (const stamp of rows.tasks) {
    const bucket = byDay.get(stampDay(stamp, hours) ?? "");
    if (bucket) bucket.tasksDone++;
  }
  for (const h of rows.habits) {
    const bucket = byDay.get(h.day);
    if (bucket) bucket.habitsDone += h.count;
  }

  const all: MomentumDay[] = [...byDay.values()].map((d) => ({ ...d, active: isActive(d) }));
  const todayRow = all[all.length - 1];

  // The longest run anywhere in the scan, and the run that reaches today (or yesterday, while today
  // isn't active yet).
  let best = 0;
  let run = 0;
  for (const d of all) {
    run = d.active ? run + 1 : 0;
    best = Math.max(best, run);
  }
  let current = 0;
  for (let i = all.length - (todayRow.active ? 1 : 2); i >= 0 && all[i].active; i--) current++;

  const monday = mondayOfDay(day);
  const lastMonday = shiftDay(monday, -7);
  const thisWeek = all.filter((d) => d.day >= monday);
  const lastWeek = all.filter((d) => d.day >= lastMonday && d.day < monday);
  const sum = (days: MomentumDay[], field: "focusMin" | "tasksDone") => days.reduce((n, d) => n + d[field], 0);

  // The first day to reach the most focus keeps the record.
  const bestDay = all.reduce<MomentumDay | null>((top, d) => (d.focusMin > (top?.focusMin ?? 0) ? d : top), null);

  return {
    day,
    goals,
    today: { focusMin: todayRow.focusMin, tasksDone: todayRow.tasksDone, ...today },
    streak: { current, best, activeToday: todayRow.active },
    week: {
      focusMin: sum(thisWeek, "focusMin"),
      tasksDone: sum(thisWeek, "tasksDone"),
      activeDays: thisWeek.filter((d) => d.active).length,
      lastWeekFocusMin: sum(lastWeek, "focusMin"),
      lastWeekTasksDone: sum(lastWeek, "tasksDone"),
    },
    days: all.slice(-DAYS_SHOWN),
    bests: {
      longestSessionMin,
      bestDayFocusMin: bestDay?.focusMin ?? 0,
      bestDayFocusDay: bestDay?.day ?? null,
      mostTasksInDay: Math.max(0, ...all.map((d) => d.tasksDone)),
    },
  };
}

/**
 * The year's rows in one statement. Focus and tasks come as one row each, not summed per day: the
 * day a stamp belongs to follows the profile's rollover, which only lib/day knows. The window
 * starts a day early, so a stamp near the first day's rollover is read and dayKey places it.
 */
function momentumRows(now: Date, hours: WorkingHours): MomentumRows {
  const first = shiftDay(dayKey(now, hours), -SCAN_DAYS);
  const [y, m, d] = first.split("-").map(Number);
  const since = new Date(y, m - 1, d);
  const rows = db()
    .prepare(
      `SELECT 'focus' AS kind, started_at AS at, minutes AS n FROM focus_sessions
        WHERE ended_at IS NOT NULL AND minutes > 0 AND started_at >= @sinceIso
       UNION ALL
       SELECT 'task', created_at, 1 FROM activity WHERE kind = 'task_completed' AND created_at >= @sinceSql
       UNION ALL
       SELECT 'habit', date, COUNT(*) FROM habit_logs WHERE date >= @sinceDay GROUP BY date`,
    )
    .all({ sinceIso: since.toISOString(), sinceSql: sqliteNow(since), sinceDay: first }) as { kind: string; at: string; n: number }[];
  const running = db().prepare(`SELECT started_at, planned_min FROM focus_sessions WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1`).get() as
    | MomentumRows["running"]
    | undefined;
  return {
    focus: rows.filter((r) => r.kind === "focus").map((r) => ({ at: r.at, minutes: r.n })),
    tasks: rows.filter((r) => r.kind === "task").map((r) => r.at),
    habits: rows.filter((r) => r.kind === "habit").map((r) => ({ day: r.at, count: r.n })),
    running: running ?? null,
  };
}

/** Momentum now, from the database. */
export function momentum(now = new Date()): Momentum {
  const hours = getProfile();
  const habits = habitStatuses(now, hours);
  const due = habits.filter(habitDue);
  return computeMomentum(now, hours, momentumGoals(), momentumRows(now, hours), {
    habitsDone: due.filter((h) => h.doneToday).length,
    habitsDue: due.length,
    // The shell's own count (lib/counts), so the ring and the Today readout name one number.
    plannedTasks: shellCounts(now).dueTasks,
  });
}
