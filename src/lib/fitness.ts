import { db } from "./db";
import { shiftDay } from "./day";
import { habitDay, habitStatuses } from "./habits";
import { eventsBetween, getPlan, list } from "./repo";
import { addDays, isoDate } from "./time";
import type { BodyMetric, Goal, NutritionLog, Project, Task, Workout } from "./types";
import { workoutPlannedToday } from "./workout";

/**
 * Today already holds a workout (a Gym block on the plan, a gym event, an open workout task for
 * today, a training habit ticked today), read from the database: the gap nudge would contradict it, as Today's Worth a look and
 * Fitness stay quiet then (lib/workout.ts `workoutPlannedToday`, which the client runs on a
 * Snapshot).
 */
export function workoutOnToday(now: Date): boolean {
  const today = isoDate(now);
  return workoutPlannedToday(
    {
      plan: getPlan(today),
      events: eventsBetween(today, isoDate(addDays(now, 1))),
      topTasks: list<Task>("tasks", "status IN ('todo','in_progress')"),
      projects: list<Project>("projects", "status = 'active'"),
      goals: list<Goal>("goals", "status = 'active'"),
      // A training habit ticked today (Gym) answers the gap as a logged session would.
      habits: habitStatuses(now),
    },
    now,
  );
}

/**
 * Meal logs added up per day, up to `today`: "Log meals" takes several entries a day, so an average
 * over entries would halve a day with two. A day's calories (or protein) are null when none of its
 * logs has them. The Fitness page totals the same way (fitness/_components foodByDay).
 */
export function nutritionDays(
  logs: readonly Pick<NutritionLog, "date" | "calories" | "protein">[],
  today: string,
): { date: string; calories: number | null; protein: number | null }[] {
  const byDay = new Map<string, { date: string; calories: number | null; protein: number | null }>();
  for (const l of logs) {
    const date = l.date.slice(0, 10);
    if (date > today) continue;
    const day = byDay.get(date) ?? { date, calories: null, protein: null };
    if (l.calories != null) day.calories = (day.calories ?? 0) + l.calories;
    if (l.protein != null) day.protein = (day.protein ?? 0) + l.protein;
    byDay.set(date, day);
  }
  return [...byDay.values()];
}

export function fitnessSummary(now = new Date()) {
  // The habit day, as the Fitness page counts and every door dates a log: until the rollover (04:00)
  // a late session, weigh-in or meal is the evening's, so it is "today" here too, not tomorrow's.
  const today = habitDay(now);
  const workouts = list<Workout>("workouts", "date >= ?", [shiftDay(today, -90)], "date DESC, id DESC");
  const last = workouts[0] ?? (db().prepare(`SELECT * FROM workouts ORDER BY date DESC LIMIT 1`).get() as Workout | undefined);
  const daysSince = last ? Math.round((new Date(today).getTime() - new Date(last.date).getTime()) / 86_400_000) : null;
  // A rolling 7 days (today and the six before), which Today labels "Last 7 days". Fitness's own
  // "This week" is Monday to Sunday and counts in the page (fitness/_components weekStats).
  const weekAgo = shiftDay(today, -6);
  const thisWeek = workouts.filter((w) => w.date >= weekAgo);
  const body = list<BodyMetric>("body_metrics", "1=1", [], "date DESC, id DESC").slice(0, 60);
  const weights = body.filter((b) => b.weight != null).map((b) => ({ date: b.date, weight: b.weight! })).reverse();
  const nutrition = list<NutritionLog>("nutrition_logs", "date >= ?", [weekAgo], "date DESC");
  const avg = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x != null);
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  };
  const days = nutritionDays(nutrition, today);
  return {
    lastWorkout: last ?? null,
    daysSinceWorkout: daysSince,
    /** The last 7 days, rolling (the name predates the This week / Last 7 days split, §6.3). */
    workoutsThisWeek: thisWeek.length,
    /** The last 7 days, rolling. */
    minutesThisWeek: thisWeek.reduce((a, w) => a + (w.duration_min ?? 0), 0),
    recentWorkouts: workouts.slice(0, 20),
    weights,
    latestBody: body[0] ?? null,
    weightChange30d:
      weights.length >= 2
        ? Math.round((weights[weights.length - 1].weight - (weights.find((w) => w.date >= shiftDay(today, -30))?.weight ?? weights[0].weight)) * 10) / 10
        : null,
    /** The last 7 days: the days with meals logged, and the average day's totals (a day's logs add up first). */
    nutritionWeek: { days: days.length, avgCalories: avg(days.map((d) => d.calories)), avgProtein: avg(days.map((d) => d.protein)) },
    nutrition,
    /** Today already holds a workout (plan block, event or open task): a gap then needs no "Find a slot". */
    workoutToday: workoutOnToday(now),
  };
}


/** GET /api/fitness, for a client's `useData<FitnessSummary>` (a type-only import). */
export type FitnessSummary = ReturnType<typeof fitnessSummary>;
