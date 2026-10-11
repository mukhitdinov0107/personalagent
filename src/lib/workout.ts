// Whether today already holds a workout (docs/DESIGN.md §5.1 Worth a look, §5.10). Pure and
// isomorphic: Today's Worth a look, the Fitness status line and the fitness nudge (lib/notify) all
// stay quiet about a workout gap when today's plan, calendar or task list already answers it.

import { countsWorkouts } from "./health";
import { isoDate } from "./time";

/** Plan-block and event kinds that are a workout (the moss area's activity kinds). */
export const WORKOUT_KINDS: ReadonlySet<string> = new Set(["gym", "workout", "fitness", "exercise"]);
/**
 * A title that names a workout whatever else it is linked to: "Gym — upper body", "Yoga", "5k run",
 * "Run 5 km", "Leg day", "Strength training".
 */
export const WORKOUT_TITLE =
  /\b(?:gym|work ?outs?|yoga|cardio|lifting|jog(?:ging)?|swim(?:ming)?|running|\d+ ?k(?:m)? run|run \d+(?:\.\d+)? ?(?:k|km|mi|miles?)|(?:upper|lower)[- ]body|(?:strength|weight|interval|circuit) training|(?:leg|push|pull|arm) day)\b/i;
/**
 * Every word that can mean training: what a workout habit is named ("Gym", "Run 3×", "Strength";
 * repo.ts checks off those habits by them). Several mean other work too ("Train new hire", "Run
 * the migration", "Run payroll"), so a task title counts by them only under a health goal.
 */
export const WORKOUT_WORDS = /\b(?:gym|work ?outs?|train(?:ing)?|exercis\w*|lift(?:ing)?|run(?:ning)?|cardio|sports?|swim(?:ming)?|yoga|cycl\w*|strength)\b/i;
/**
 * Exercises and body parts a training task under a health goal is named by ("Squat program week 1",
 * "Legs", "Mobility"), beside WORKOUT_WORDS. A health goal holds other errands too ("Book physio
 * appointment", "Meal prep"), and those are not a workout.
 */
const EXERCISE_WORDS =
  /\b(?:squats?|deadlifts?|bench(?: press)?|(?:push|pull|chin)[- ]?ups?|legs|chest|arms|shoulders|glutes|core|abs|hiit|pilates|crossfit|stretch(?:es|ing)?|mobility|hik(?:e|es|ing)|walk(?:s|ing)?|bik(?:e|ing)|climb(?:ing)?|rowing|sprints?|plank|reps|\d+ ?x ?\d+|boxing|tennis|football|soccer|basketball)\b/i;

type DayTask = {
  title: string;
  status: string;
  deadline: string | null;
  scheduled_for: string | null;
  project_id: number | null;
  goal_id: number | null;
};

/** The snapshot fields it reads; a Snapshot satisfies it, and the server can build one from its own lists. */
export type WorkoutDay = {
  plan: { blocks: readonly { title: string; kind?: string | null }[] } | null | undefined;
  events: readonly { title: string; kind: string | null; start_at: string }[];
  /** Ranked open tasks (snapshot.topTasks), or every open task on the server. */
  topTasks: readonly DayTask[];
  /** snapshot.dueToday, when there is one. */
  dueToday?: readonly DayTask[];
  /** Active projects; a task in one moves the project's goal. */
  projects: readonly { id: number; kind: string | null; goal_id?: number | null }[];
  /** Active goals; a health goal's training tasks are workouts (`countsWorkouts`, as Goals and Review credit them). */
  goals: readonly { id: number; area: string | null }[];
  /** Habit statuses (snapshot.habits): a training habit ticked today ("Gym") says the person trained. */
  habits?: readonly { training?: boolean; doneToday: boolean }[];
};

const isWorkout = (kind: string | null | undefined, title: string) => WORKOUT_KINDS.has((kind ?? "").toLowerCase()) || WORKOUT_TITLE.test(title);

/** Due or planned on or before today, unless moved to a later day (Not today). */
function forToday(t: Pick<DayTask, "deadline" | "scheduled_for">, today: string): boolean {
  const scheduled = t.scheduled_for?.slice(0, 10) ?? null;
  if (scheduled && scheduled > today) return false;
  return (!!t.deadline && t.deadline.slice(0, 10) <= today) || (!!scheduled && scheduled <= today);
}

/**
 * Whether a task is a workout: its title names one outright, whatever it is linked to ("Gym — upper
 * body", "Leg day", "Run 5 km"), or it moves a health goal (its own goal, else its project's) and
 * its title says training ("Squat program week 1", "Run 5k", "Legs" under "Get strong"). A training
 * word alone is not enough ("Run the migration", "Train new hire"), and neither is a health goal
 * alone ("Book physio appointment").
 */
export function isWorkoutTask(t: Pick<DayTask, "title" | "project_id" | "goal_id">, s: Pick<WorkoutDay, "projects" | "goals">): boolean {
  if (WORKOUT_TITLE.test(t.title)) return true;
  const project = t.project_id != null ? s.projects.find((p) => p.id === t.project_id) : undefined;
  const goalId = t.goal_id ?? project?.goal_id ?? null;
  const goal = goalId != null ? s.goals.find((g) => g.id === goalId) : undefined;
  if (!goal || !countsWorkouts({ area: goal.area ?? "" })) return false;
  return WORKOUT_WORDS.test(t.title) || EXERCISE_WORDS.test(t.title);
}

/**
 * Whether today already holds a workout: a plan block or calendar event of a workout kind (or
 * title), or an open workout task for today (isWorkoutTask), or a training habit already ticked
 * today (the Gym check-in, logged or not as a session). Then "No workout in 6 days" would
 * contradict the Gym block on the spine, the leg day on the task list or the ticked Gym habit
 * beside it, so the gap stays quiet everywhere.
 */
export function workoutPlannedToday(s: WorkoutDay, now: Date): boolean {
  const today = isoDate(now);
  if ((s.habits ?? []).some((h) => h.training && h.doneToday)) return true;
  if ((s.plan?.blocks ?? []).some((b) => isWorkout(b.kind, b.title))) return true;
  if (s.events.some((e) => e.start_at.slice(0, 10) === today && isWorkout(e.kind, e.title))) return true;
  const fitnessTask = (t: DayTask) => isWorkoutTask(t, s);
  return [...(s.dueToday ?? []), ...s.topTasks].some(
    (t) => (t.status === "todo" || t.status === "in_progress") && forToday(t, today) && fitnessTask(t),
  );
}

