import { dayKey, mondayOfDay, shiftDay, type WorkingHours } from "./day";
import { db } from "./db";
import { getProfile } from "./profile";
import { list, workoutHabits } from "./repo";
import type { Habit, HabitStatus } from "./types";

/**
 * Every active habit's state on the day that holds `now` (lib/day dayKey): until the day rolls over
 * (04:00 by default) a check-in still counts for the day before, so "Plan tomorrow before bed" done
 * at 01:00 lands on the evening it belongs to. Streaks walk back through every log, however long.
 */
export function habitStatuses(now = new Date(), hours: WorkingHours = getProfile()): HabitStatus[] {
  const habits = list<Habit>("habits", "active = 1", [], "id ASC");
  if (!habits.length) return [];
  const logs = db()
    .prepare(`SELECT habit_id, date FROM habit_logs WHERE habit_id IN (${habits.map(() => "?").join(", ")})`)
    .all(...habits.map((h) => h.id)) as { habit_id: number; date: string }[];
  const byHabit = new Map<number, Set<string>>();
  for (const l of logs) {
    if (!byHabit.has(l.habit_id)) byHabit.set(l.habit_id, new Set());
    byHabit.get(l.habit_id)!.add(l.date);
  }
  const today = dayKey(now, hours);
  // Monday-based week
  const weekStart = mondayOfDay(today);
  // The habits a logged workout checks off (repo workoutHabits): ticking one is a session too.
  const training = new Set(workoutHabits().map((h) => h.id));
  return habits.map((h) => {
    const done = byHabit.get(h.id) ?? new Set<string>();
    let thisWeek = 0;
    for (let d = weekStart; d <= today; d = shiftDay(d, 1)) if (done.has(d)) thisWeek++;
    let streak = 0;
    if (h.cadence === "daily") {
      // Today not done yet doesn't break the streak.
      for (let d = done.has(today) ? today : shiftDay(today, -1); done.has(d); d = shiftDay(d, -1)) streak++;
    } else {
      // Weekly habits: consecutive weeks meeting the target; this week, still under way, never breaks it.
      // A week with no logs ends the walk, so it stops at the first log at the latest.
      const target = Math.max(1, h.target_per_week || 1);
      for (let w = 0; ; w++) {
        const ws = shiftDay(weekStart, -7 * w);
        let n = 0;
        for (let i = 0; i < 7; i++) if (done.has(shiftDay(ws, i))) n++;
        if (n >= target) streak++;
        else if (w > 0) break;
      }
    }
    const last7 = Array.from({ length: 7 }, (_, i) => done.has(shiftDay(today, i - 6)));
    return { ...h, day: today, doneToday: done.has(today), streak, thisWeek, last7, ...(training.has(h.id) ? { training: true } : {}) };
  });
}

/**
 * Whether a habit is one to do on its day: every daily habit, and a weekly one until it reaches its
 * weekly target. One checked off today still counts, so the day reads 1 of 1 done, never 1 of 0.
 * Momentum's habit ring and the Mac app's menu bar (/api/glance) both count by it.
 */
export function habitDue(h: Pick<HabitStatus, "cadence" | "target_per_week" | "thisWeek" | "doneToday">): boolean {
  return h.cadence !== "weekly" || h.doneToday || h.thisWeek < Math.max(1, h.target_per_week || 1);
}

/** The day a check-in counts for when it names none: the day that holds now (lib/day dayKey). */
export function habitDay(now = new Date(), hours: WorkingHours = getProfile()): string {
  return dayKey(now, hours);
}

export function setHabitDone(habitId: number, date: string, done: boolean) {
  if (done) db().prepare(`INSERT OR IGNORE INTO habit_logs (habit_id, date) VALUES (?, ?)`).run(habitId, date);
  else db().prepare(`DELETE FROM habit_logs WHERE habit_id = ? AND date = ?`).run(habitId, date);
}
