// Computed health for projects, goals and courses, plus grade coverage (docs/DESIGN.md §5.4, §5.5,
// §5.7). Pure and isomorphic so list pages compute it from data they already hold.

import { parseUtc, pluralize } from "./format";
import { parseDate } from "./time";
import type { Assessment, Task } from "./types";

/** `none` renders as the hollow ring (Stalled, No grades yet). */
export type HealthTone = "good" | "warn" | "bad" | "none";
export type Health = { tone: HealthTone; label: string; detail?: string };

const DAY_MS = 86_400_000;
const STALL_DAYS = 7;
const round1 = (n: number) => Math.round(n * 10) / 10;
/**
 * Whole days since a stored instant (SQLite UTC or ISO), floored: 0 within the first 24 hours. A
 * missing or unreadable stamp (a row the server hasn't stamped yet) counts as now: 0.
 */
export const daysSince = (ts: string | null | undefined, now: Date) => {
  const at = parseUtc(ts).getTime();
  return Number.isNaN(at) ? 0 : Math.floor((now.getTime() - at) / DAY_MS);
};

/**
 * Projects, first match wins: the top task deferred 3 or more times is Stuck; a passed deadline is
 * Overdue. With nothing done yet a project is never On track, as goalHealth words it: "New, nothing
 * done yet" for its first 7 days (the Up next column already says when it has no next step), then
 * "Stalled" ("No task done yet.") or No next step. After that: no open tasks is No next step, open
 * tasks with nothing completed for 7 days is "Stalled, 9 days" (as goals say it), otherwise On
 * track. `open` is in ranked order.
 */
export function projectHealth(
  input: {
    open: readonly Pick<Task, "deadline" | "reschedule_count">[];
    lastDoneAt: string | null;
    createdAt: string | null | undefined;
  },
  now = new Date(),
): Health {
  const { open } = input;
  if (open[0] && open[0].reschedule_count >= 3) return { tone: "warn", label: "Stuck" };
  if (open.some((t) => (parseDate(t.deadline)?.getTime() ?? Infinity) < now.getTime())) return { tone: "bad", label: "Overdue" };
  if (!input.lastDoneAt) {
    if (daysSince(input.createdAt, now) <= STALL_DAYS) return { tone: "none", label: "New, nothing done yet" };
    return open.length ? { tone: "none", label: "Stalled", detail: "No task done yet." } : { tone: "warn", label: "No next step" };
  }
  if (!open.length) return { tone: "warn", label: "No next step" };
  const idle = daysSince(input.lastDoneAt, now);
  if (idle >= STALL_DAYS) return { tone: "none", label: `Stalled, ${pluralize(idle, "day")}` };
  return { tone: "good", label: "On track" };
}

/**
 * Goals, first match wins: no open tasks is No next step; anything completed in the last 7 days is
 * "On track, 3 done" (every On track carries its count); work done before that, however new the
 * goal, is "Stalled, 9 days" with the detail "Last task done 9 days ago." (the one wording, here and
 * on Today); with nothing done yet, a goal older than 7 days is "Stalled" ("No task done yet.") and a
 * newer one is "New, nothing done yet" (no claim it is on track). The 7-day grace applies only to a
 * goal with nothing done.
 */
export function goalHealth(
  input: { open: number; doneLast7: number; lastDoneAt: string | null; createdAt: string | null | undefined },
  now = new Date(),
): Health {
  if (input.open === 0) return { tone: "warn", label: "No next step" };
  if (input.doneLast7 > 0) return { tone: "good", label: `On track, ${input.doneLast7} done` };
  if (input.lastDoneAt) {
    const days = daysSince(input.lastDoneAt, now);
    return { tone: "none", label: `Stalled, ${pluralize(days, "day")}`, detail: `Last task done ${pluralize(days, "day")} ago.` };
  }
  if (daysSince(input.createdAt, now) > STALL_DAYS) return { tone: "none", label: "Stalled", detail: "No task done yet." };
  return { tone: "none", label: "New, nothing done yet" };
}

/** Whether a goal counts logged workouts as progress: health goals do (Goals, Today and Review agree). */
export const countsWorkouts = (g: { area: string }) => g.area === "health";

/**
 * When a workout dated `date` (YYYY-MM-DD, local) counts as done: local noon of that day, capped at
 * now so a morning workout logged today is never in the future. Null for a day after today (a plan,
 * not progress) or an unreadable date.
 */
export function workoutInstant(date: string, now: Date): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return null;
  const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (isNaN(day.getTime()) || day > today) return null;
  const noon = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12);
  return noon > now ? new Date(now.getTime()) : noon;
}

export type GradePicture = {
  /** Weighted average of graded work, or null before the first grade. */
  current: number | null;
  /** Points already earned out of 100. */
  earned: number;
  gradedWeight: number;
  /** Weight the syllabus lists (graded plus upcoming). */
  listedWeight: number;
  /** Weight not listed yet; it still counts as remaining. */
  unlistedWeight: number;
  /** Upcoming plus unlisted weight. */
  remainingWeight: number;
  /** Average needed on the remaining weight to reach the target, or null. */
  needed: number | null;
  /** Best possible final grade with full marks on everything remaining. */
  maxPossible: number;
  target: number | null;
  /** Listed weight beyond 100% (0 when it fits). The other figures are scaled to 100%. */
  overWeight: number;
};

/**
 * The pure grade math behind the University page; unlisted weight counts as remaining. Listed
 * weights over 100% (a "lowest one dropped" series split across every lab, say) are scaled down to
 * 100% so the average needed stays honest, and `overWeight` says by how much they ran over.
 */
export function gradePicture(assessments: readonly Pick<Assessment, "weight" | "grade">[], target: number | null): GradePicture {
  let earned = 0;
  let gradedWeight = 0;
  let upcomingWeight = 0;
  for (const a of assessments) {
    if (!a.weight) continue;
    if (a.grade !== null && a.grade !== undefined) {
      earned += (a.grade * a.weight) / 100;
      gradedWeight += a.weight;
    } else upcomingWeight += a.weight;
  }
  const listedWeight = gradedWeight + upcomingWeight;
  const scale = listedWeight > 100 ? 100 / listedWeight : 1;
  earned *= scale;
  const unlistedWeight = Math.max(0, 100 - listedWeight);
  const remainingWeight = upcomingWeight * scale + unlistedWeight;
  return {
    current: gradedWeight ? round1((earned / (gradedWeight * scale)) * 100) : null,
    earned: round1(earned),
    gradedWeight: scale === 1 ? gradedWeight : round1(gradedWeight * scale),
    listedWeight,
    unlistedWeight,
    remainingWeight: scale === 1 ? remainingWeight : round1(remainingWeight),
    needed: target !== null && remainingWeight > 0 ? round1(((target - earned) / remainingWeight) * 100) : null,
    maxPossible: round1(earned + remainingWeight),
    target,
    overWeight: round1(Math.max(0, listedWeight - 100)),
  };
}

/**
 * Why the grade math was scaled, as a sentence for the course view or the assistant: "The listed
 * weights add up to 102.3%, so each counts a little less. A dropped lowest grade often explains it."
 * Null when the weights fit in 100%.
 */
export function gradeWeightNote(g: Pick<GradePicture, "overWeight" | "listedWeight">): string | null {
  if (g.overWeight <= 0) return null;
  return `The listed weights add up to ${round1(g.listedWeight)}%, so each counts a little less. A dropped lowest grade often explains it.`;
}

/** On track, At risk, Off track (with the reason) or No grades yet. Null when the course has no target. */
export function courseHealth(g: GradePicture): Health | null {
  if (g.current === null) return { tone: "none", label: "No grades yet" };
  if (g.target === null) return null;
  const offTrack: Health = { tone: "bad", label: "Off track", detail: `Target out of reach. Max possible ${g.maxPossible}%.` };
  if (g.needed === null) return g.current >= g.target ? { tone: "good", label: "On track" } : offTrack;
  if (g.needed <= g.current) return { tone: "good", label: "On track" };
  return g.needed <= 100 ? { tone: "warn", label: "At risk" } : offTrack;
}

/**
 * "10% graded, 50% not listed yet". Coverage is always stated when the syllabus lists less than
 * 100%, and so is a list that runs over: "10% graded, weights add up to 102.3%".
 */
export function gradeCoverage(g: GradePicture): string {
  const graded = `${round1(g.gradedWeight)}% graded`;
  if (g.overWeight > 0) return `${graded}, weights add up to ${round1(g.listedWeight)}%`;
  return g.unlistedWeight > 0 ? `${graded}, ${round1(g.unlistedWeight)}% not listed yet` : graded;
}

/**
 * A project's free-text next action, only while it still says something the task list doesn't
 * (Learning's build block, a project's Up next and the Projects table share it). With an open task,
 * the first open task is the next action; a done task by the same name (any case) means the note
 * is stale. Either way, nothing: "Turn into task" and "Next: …" never offer a finished task again.
 */
export function pendingNextAction(
  p: { next_action: string | null },
  tasks: readonly Pick<Task, "title" | "status">[],
): string | null {
  const text = p.next_action?.trim();
  if (!text || tasks.some((t) => t.status === "todo" || t.status === "in_progress")) return null;
  const key = text.toLowerCase();
  return tasks.some((t) => t.status === "done" && t.title.trim().toLowerCase() === key) ? null : text;
}

