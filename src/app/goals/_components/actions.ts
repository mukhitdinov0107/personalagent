"use client";

// Goal and habit writes for /goals and the goal Inspector: optimistic, with error toasts from the
// data layer and deferred deletes with Undo (§3.11).

import { toast, type ToastAction, type ToastOptions } from "@/components/ui/Toast";
import { quoted } from "@/components/ui/utils";
import { deferCommit, mutate, readCache } from "@/lib/client";
import { weekdayMonthDay } from "@/lib/format";
import { addDays, isoDate } from "@/lib/time";
import type { Goal, Habit, HabitStatus } from "@/lib/types";

const GOALS = "/api/data/goals";
const HABITS = "/api/habits";
/** Today's snapshot carries the habits too. */
const DASHBOARD = "/api/dashboard";

/** PATCHes a goal and shows the change at once. Resolves true once the server has it. */
export function saveGoal(goal: Pick<Goal, "id" | "title">, patch: Partial<Goal>): Promise<boolean> {
  return mutate(`${GOALS}/${goal.id}`, "PATCH", patch, {
    optimistic: (draft) =>
      draft.update<Goal[]>(GOALS, (list) => (Array.isArray(list) ? list.map((g) => (g.id === goal.id ? { ...g, ...patch } : g)) : list)),
    toast: `Couldn't save ${quoted(goal.title)}.`,
  }).then(
    () => true,
    () => false,
  );
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/**
 * Steps progress by `delta` from the latest value, including steps still on their way to the
 * server, so quick clicks add up instead of racing (§5.7).
 */
export function stepProgress(goal: Pick<Goal, "id" | "title" | "progress">, delta: number) {
  const latest = readCache<Goal[]>(GOALS)?.find((g) => g.id === goal.id)?.progress ?? goal.progress;
  const next = clamp(Math.round((latest + delta) / 5) * 5);
  if (next !== latest) void saveGoal(goal, { progress: next });
}

/** Hides the goal now and deletes it when the Undo toast closes. */
export function deleteGoal(goal: Pick<Goal, "id" | "title">) {
  deferCommit(`${GOALS}/${goal.id}`, "DELETE", undefined, {
    optimistic: (draft) => draft.update<Goal[]>(GOALS, (list) => (Array.isArray(list) ? list.filter((g) => g.id !== goal.id) : list)),
    toast: `Deleted ${quoted(goal.title)}`,
    error: `Couldn't delete ${quoted(goal.title)}.`,
  });
}

// ---------- Habits ----------

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / DAY_MS);

/** Monday of the week that holds `now`, as YYYY-MM-DD. */
export const weekStart = (now: Date) => isoDate(addDays(now, -((now.getDay() + 6) % 7)));

/**
 * The clock habits count by: `now` moved onto the habit list's day (HabitStatus.day, the server's
 * lib/day dayKey), so until the day rolls over (04:00) "today" is still the evening before. Habit
 * views read today, this week and the last seven days from it.
 */
export function habitClock(now: Date, day?: string | null): Date {
  if (!day || day === isoDate(now)) return now;
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

/** The day a habit's "today" toggle marks: the list's day (after the rollover), else the calendar's. */
export const habitToday = (h: { day?: string }, now: Date) => isoDate(habitClock(now, h.day));

/** The habit with one day marked or cleared, as the server will compute it (streaks settle on refresh). */
function withDay(h: HabitStatus, date: string, done: boolean, clock: Date): HabitStatus {
  const now = habitClock(clock, h.day);
  const today = isoDate(now);
  const back = daysBetween(date, today);
  if (back < 0 || h.last7[6 - back] === done) return h;
  const last7 = back <= 6 ? h.last7.map((v, i) => (i === 6 - back ? done : v)) : h.last7;
  const step = done ? 1 : -1;
  return {
    ...h,
    last7,
    doneToday: date === today ? done : h.doneToday,
    thisWeek: date >= weekStart(now) ? Math.max(0, h.thisWeek + step) : h.thisWeek,
    streak: h.cadence === "daily" && date === today ? Math.max(0, h.streak + step) : h.streak,
  };
}

/**
 * Marks or clears one day (today, or a backfilled one) through the existing `{date}` parameter. The
 * one habit write for Today's rail, /goals and the goal Inspector (§5.1, §5.7): optimistic in the
 * habit list and in Today's snapshot, then "Marked “Read 20 minutes” done" or "Unmarked …" with
 * Undo, a backfilled day naming itself ("… done for Tue Oct 6"). Undo writes the day back quietly.
 * "Today" is the habit's day (`habit.day`, habitToday): at 01:00 a check-in for the evening before
 * reads as today's, not as a backfill. `go` navigates (router.push), for habitToast's Log workout.
 */
export function setHabitDay(
  habit: Pick<Habit, "id" | "name"> & { day?: string; training?: boolean },
  date: string,
  done: boolean,
  now: Date,
  quiet = false,
  go?: (href: string) => void,
): Promise<void> {
  const apply = (list: HabitStatus[]) => (Array.isArray(list) ? list.map((h) => (h.id === habit.id ? withDay(h, date, done, now) : h)) : list);
  return mutate(HABITS, "POST", { habit_id: habit.id, date, done }, {
    optimistic: (draft) => {
      draft.update<HabitStatus[]>(HABITS, apply);
      draft.update<{ habits?: HabitStatus[] }>(DASHBOARD, (s) => (s && Array.isArray(s.habits) ? { ...s, habits: apply(s.habits) } : s));
    },
    toast: `Couldn't update ${quoted(habit.name)}.`,
  }).then(
    () => {
      if (quiet) return;
      const t = habitToast(habit, date, done, now, () => void setHabitDay(habit, date, !done, now, true), go);
      toast(t.message, t.options);
    },
    () => undefined,
  );
}

/** Log workout from a habit toast: the Fitness form, dated the day the habit was ticked for. */
export const logWorkoutHref = (date: string) => `/fitness?new=workout&date=${date}`;

/**
 * The habit write's toast: "Marked “Gym” done" ("… done for Tue Oct 6" on a backfilled day) or
 * "Unmarked …", with Undo. Ticking a training habit (`training`: the habit a logged workout checks
 * off) is a session Fitness doesn't know of yet, so when `go` can navigate it also asks "Also log
 * the workout?" with Log workout, as a logged workout offers to complete its task (§4.20).
 */
export function habitToast(
  habit: Pick<Habit, "name"> & { day?: string; training?: boolean },
  date: string,
  done: boolean,
  now: Date,
  undo: () => void,
  go?: (href: string) => void,
): { message: string; options: ToastOptions } {
  const day = date === habitToday(habit, now) ? "" : ` for ${weekdayMonthDay(date)}`;
  const message = done ? `Marked ${quoted(habit.name)} done${day}` : `Unmarked ${quoted(habit.name)}${day}`;
  const actions: ToastAction[] = [{ label: "Undo", onClick: undo }];
  if (!(done && habit.training && go)) return { message, options: { actions } };
  actions.push({ label: "Log workout", onClick: () => go(logWorkoutHref(date)) });
  return { message, options: { detail: "Also log the workout?", actions } };
}

/** Brings an archived habit back to the active list. */
export function restoreHabit(habit: Pick<Habit, "id" | "name">) {
  void mutate(`/api/data/habits/${habit.id}`, "PATCH", { active: 1 }, {
    optimistic: (draft) =>
      draft.update<Habit[]>("/api/data/habits?active=0", (list) => (Array.isArray(list) ? list.filter((h) => h.id !== habit.id) : list)),
    toast: `Couldn't restore ${quoted(habit.name)}.`,
  }).catch(() => undefined);
}
