// The graded item Today leads with when no task does (docs/DESIGN.md §4.18, "Next graded item"):
// for a student whose syllabi are imported but whose list is empty, the answer to "what now?" is
// the upcoming item with the most at stake, what it still needs against the time left, and its prep.

import { taskAlignment } from "./alignment";
import { assessmentOver, dayOfDate, itemDue } from "./assessmentDates";
import { courseTitle } from "./course-name";
import { db } from "./db";
import { workdayOf, type WorkingHours } from "./day";
import { freeWindows, planCommitments, type TimedEvent } from "./freewindow";
import { PREP_HORIZON_DAYS, prepBudget, prepSummaries, unplannedAssessments } from "./prep";
import { getProfile } from "./profile";
import { eventsBetween, getPlan, list } from "./repo";
import { addDays, daysUntil, isoDate, parseDate } from "./time";
import type { Assessment, Course, Goal, Project } from "./types";

export type LeadItem = {
  /** The assessment's id. */
  id: number;
  /** As stored ("Project 1"). */
  title: string;
  kind: string;
  course_id: number;
  /** The course's code (or name), as the ranking's reasons name it: "CCT211". */
  course: string;
  /** courseTitle(course), for the Plan prep toast. */
  course_title: string;
  /** The date that makes it urgent (itemDue): "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM". */
  due: string;
  /** A provisional date's range ("YYYY-MM-DD/YYYY-MM-DD"), else null. */
  window: string | null;
  weight: number | null;
  /** Minutes of work it still needs: its open tasks and waiting prep steps, or before any plan the prep budget for its weight and kind. */
  need_min: number;
  /** Free minutes in working hours from now until it's due, around calendar events and today's held plan blocks (lib/day, lib/freewindow). */
  free_min: number;
  prep: {
    /** The assistant planned it (with steps, or none needed). */
    planned: boolean;
    /** Tasks toward it, open and done. */
    open: number;
    done: number;
    /** Prep steps still waiting for their day. */
    waiting: number;
    /** The day of the next waiting step. */
    next: string | null;
  };
  /** Plan prep would take it: never planned and due tomorrow or later (prep.unplannedAssessments). */
  plannable: boolean;
  /**
   * What a first prep task toward it would score in the ranking (priority.ts steps 1 to 4: its
   * date, a prep task's priority, its weight, the course's difficulty and goal). The Now block
   * leads with the item over the top task only when this beats that task's score by a clear margin.
   */
  points: number;
};

/** Kinds that happen at one sitting: with no time given, prep stops when that day starts. */
const SITTINGS = new Set(["exam", "quiz", "presentation"]);

/** The weight an item counts for when the syllabus gave none (prep.prepBudget's assumption). */
const weightOf = (a: Pick<Assessment, "kind" | "weight">) => a.weight ?? (a.kind === "exam" ? 20 : 5);

/** The ranking's deadline points for an item `d` days away (priority.ts step 1). */
function urgencyPoints(d: number): number {
  if (d < 1) return 36;
  if (d < 2) return 30;
  return 32 * Math.exp(-(d - 1) / 4);
}

const clamp = (n: number | null | undefined, lo: number, hi: number) => Math.max(lo, Math.min(hi, n ?? 3));

/**
 * Free working minutes between now and `until`, day by day: each day's free windows (inside its
 * workday, around timed events), cut at `until`. Today's plan blocks that hold time (a class, lunch)
 * count as events. The night is never free.
 */
export function freeMinutesUntil(events: readonly TimedEvent[], now: Date, until: Date, hours: WorkingHours): number {
  let total = 0;
  let cursor = now;
  for (let day = 0; day < 60 && cursor < until; day++) {
    for (const w of freeWindows(events, cursor, hours)) {
      const start = parseDate(w.start)!;
      const end = new Date(Math.min(parseDate(w.end)!.getTime(), until.getTime()));
      if (end > start) total += (end.getTime() - start.getTime()) / 60_000;
    }
    cursor = workdayOf(cursor, hours).dayEnd;
  }
  return Math.round(total);
}

/**
 * The upcoming graded item with the most at stake in the next two weeks: weight × urgency, so a
 * 20% project due Tuesday leads a 1.36% lab due Monday. Null when nothing is due in that time.
 * `assessments` is the snapshot's list (status upcoming, due by the horizon).
 */
export function leadItem(now: Date, assessments: readonly Assessment[], courses: readonly Course[]): LeadItem | null {
  const courseById = new Map(courses.map((c) => [c.id, c]));
  let best: { a: Assessment; due: string; d: number; score: number } | null = null;
  for (const a of assessments) {
    if (!courseById.has(a.course_id) || assessmentOver(a, now)) continue;
    const due = itemDue(a, now);
    const d = daysUntil(due, now);
    if (!due || d === null || d > PREP_HORIZON_DAYS) continue;
    const score = weightOf(a) * urgencyPoints(d);
    if (!best || score > best.score) best = { a, due, d, score };
  }
  if (!best) return null;
  const { a, due, d } = best;
  const course = courseById.get(a.course_id)!;
  const profile = getProfile();

  // What it still needs: the open tasks toward it and the prep steps still waiting, or before any
  // plan the budget prep would size it at (less what's already done toward it).
  const tasks = db()
    .prepare(`SELECT status, estimate_min FROM tasks WHERE assessment_id = ? AND status != 'cancelled'`)
    .all(a.id) as { status: string; estimate_min: number | null }[];
  const open = tasks.filter((t) => t.status === "todo" || t.status === "in_progress");
  const done = tasks.filter((t) => t.status === "done");
  const minutes = (rows: { estimate_min: number | null }[]) => rows.reduce((n, r) => n + (r.estimate_min ?? 30), 0);
  const waiting = db()
    .prepare(`SELECT estimate_min FROM prep_steps WHERE assessment_id = ? AND scheduled_at IS NULL`)
    .all(a.id) as { estimate_min: number | null }[];
  const planned = !!a.prep_planned_at;
  const budget = prepBudget(a, course.difficulty, profile.session_min).minutes;
  const need = planned ? minutes(open) + minutes(waiting) : Math.max(minutes(open), budget - minutes(done));
  const summary = planned ? prepSummaries(a.course_id, now).find((p) => p.assessment_id === a.id) : undefined;

  // Free time before it: a sitting with no time stops when its day starts; anything else is due at its time (or end of day).
  const timed = due.length > 10;
  const dueDay = dayOfDate(due)!;
  const until = !timed && SITTINGS.has(a.kind) ? new Date(+dueDay.slice(0, 4), +dueDay.slice(5, 7) - 1, +dueDay.slice(8, 10)) : parseDate(due)!;
  const today = isoDate(now);
  const busy: TimedEvent[] = [...eventsBetween(isoDate(addDays(now, -1)), isoDate(addDays(until, 1))), ...planCommitments(getPlan(today)?.blocks, today)];

  // The score a first prep task toward it would get: the same points as priority.ts steps 1 to 4.
  const lookups = { goals: list<Goal>("goals"), projects: list<Project>("projects"), courses };
  const { goal, project } = taskAlignment({ goal_id: null, project_id: null, course_id: a.course_id }, lookups);
  const priority = a.kind === "exam" || (a.weight ?? 0) >= 15 ? 2 : 3; // what prep.materializePrep gives its tasks
  let points = urgencyPoints(d) + (6 - priority) * 6;
  if (goal && goal.status === "active") points += (6 - clamp(goal.priority, 1, 5)) * 3;
  if (project && project.status === "active") points += (6 - clamp(project.priority, 1, 5)) * 1.5;
  if (project && project.status !== "active") points -= 10;
  if (a.weight) points += Math.min(a.weight / 2, 15);
  if (course.difficulty >= 4) points += 3;

  return {
    id: a.id,
    title: a.title,
    kind: a.kind,
    course_id: a.course_id,
    course: course.code ?? course.name,
    course_title: courseTitle(course),
    due,
    window: a.due_window ?? null,
    weight: a.weight,
    need_min: Math.max(0, need),
    free_min: freeMinutesUntil(busy, now, until, profile),
    prep: { planned, open: open.length, done: done.length, waiting: waiting.length, next: summary?.next ?? null },
    // Prep plans what is still dated ahead (a provisional day inside a range that hasn't ended is not).
    plannable: !planned && (dayOfDate(a.due_at) ?? "") > today,
    points: Math.round(points * 10) / 10,
  };
}

/**
 * The item Today's snapshot leads with, read the way the snapshot reads it (upcoming items dated from
 * a month ago to two weeks ahead), for code that has no snapshot: the free-window nudge names it
 * when it outranks the top task (lib/lead-rule), as the Now block does.
 */
export function leadNow(now: Date): LeadItem | null {
  const assessments = list<Assessment>(
    "assessments",
    "status = 'upcoming' AND due_at IS NOT NULL AND due_at >= ? AND due_at <= ?",
    [isoDate(addDays(now, -30)), `${isoDate(addDays(now, 14))}T23:59`],
    "due_at ASC",
  );
  return assessments.length ? leadItem(now, assessments, list<Course>("courses")) : null;
}

/** Upcoming items due in the next two weeks with no prep plan yet, the ones Plan prep would take (Today's Worth a look). */
export function unplannedSoon(now: Date): { id: number; course_id: number }[] {
  const horizon = isoDate(addDays(now, PREP_HORIZON_DAYS));
  return unplannedAssessments(undefined, now)
    .filter((a) => (dayOfDate(a.due_at) ?? "9999") <= horizon && !assessmentOver(a, now))
    .map((a) => ({ id: a.id, course_id: a.course_id }));
}

