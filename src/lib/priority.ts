import { taskAlignment } from "./alignment";
import { assessmentOver, dayOfDate, itemDue, itemLastDay } from "./assessmentDates";
import { db } from "./db";
import { monthDay, parseUtc } from "./format";
import { countsWorkouts, gradePicture, gradeWeightNote, workoutInstant } from "./health";
import { getProfile, type Profile } from "./profile";
import { list, openTasks } from "./repo";
import { calendarDaysUntil, daysUntil, isoDate, parseDate } from "./time";
import type { Assessment, Course, Goal, Project, ScoredTask, Task } from "./types";

export type ScoreOptions = {
  now?: Date;
  availableMin?: number | null; // time the user has right now
  energy?: "low" | "medium" | "high" | null;
  /** When the user does deep work best; the saved profile's when omitted. */
  profile?: Pick<Profile, "deep_work">;
};

const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Kinds that happen at one sitting: once the day has passed, getting ready for it is over. */
const SITTINGS = new Set(["exam", "quiz", "presentation"]);

// Done, graded or past: its date no longer makes anything urgent and its weight no longer counts.
export { assessmentOver };

/** A do-on day (a "YYYY-MM-DD" dayOfDate passed) in a reason: "yesterday", "tomorrow", "Monday" within six days, else "Oct 3". */
function dayPhrase(day: string, now: Date): string {
  const d = parseDate(day)!;
  const diff = calendarDaysUntil(day, now)!;
  if (diff === -1) return "yesterday";
  if (diff === 1) return "tomorrow";
  return Math.abs(diff) <= 6 ? WEEKDAYS_LONG[d.getDay()] : monthDay(d, now);
}

/**
 * The reason for a task that ranks by its item's date, having none of its own: the item is what's
 * due. A sitting is on its day ('for "Midterm" in 4 days'), work to hand in is due ('for "A2", due
 * tomorrow'); format.ts reads "in 4 days" as the weekday ("For “Midterm” on Wednesday").
 */
function itemWhen(a: Assessment, cal: number): string {
  const when = cal <= 0 ? "today" : cal === 1 ? "tomorrow" : `in ${cal} days`;
  return SITTINGS.has(a.kind) ? `for "${a.title}" ${when}` : `for "${a.title}", due ${when}`;
}

/**
 * The deep-work window on the clock, in minutes from midnight: morning 05:00–12:00, afternoon
 * 12:00–17:00, evening 17:00 to midnight.
 */
export function deepWorkWindow(deepWork: Profile["deep_work"]): { start: number; end: number } {
  if (deepWork === "afternoon") return { start: 12 * 60, end: 17 * 60 };
  if (deepWork === "evening") return { start: 17 * 60, end: 24 * 60 };
  return { start: 5 * 60, end: 12 * 60 };
}

/** Open tasks whose "blocked by" chain leads back to themselves (a self-dependency included). */
function dependencyCycles(tasks: readonly Task[]): Set<number> {
  const next = new Map(tasks.map((t) => [t.id, t.depends_on]));
  const out = new Set<number>();
  for (const t of tasks) {
    const seen = new Set<number>();
    for (let cur = t.depends_on; cur != null && next.has(cur) && !seen.has(cur); cur = next.get(cur) ?? null) {
      if (cur === t.id) {
        out.add(t.id);
        break;
      }
      seen.add(cur);
    }
  }
  return out;
}

/**
 * Deterministic multi-factor priority score. Not a deadline sort: importance, goal alignment,
 * unblocking value and the user's real constraints all move the needle.
 */
export function scoreTasks(opts: ScoreOptions = {}): ScoredTask[] {
  const now = opts.now ?? new Date();
  const today = isoDate(now);
  const tasks = openTasks();
  const lookups = { goals: list<Goal>("goals"), projects: list<Project>("projects"), courses: list<Course>("courses") };
  const projects = new Map(lookups.projects.map((p) => [p.id, p]));
  const courses = new Map(lookups.courses.map((c) => [c.id, c]));
  const assessments = new Map(list<Assessment>("assessments").map((a) => [a.id, a]));
  const prepTasks = new Set(
    (db().prepare(`SELECT task_id FROM prep_steps WHERE task_id IS NOT NULL`).all() as { task_id: number }[]).map((r) => r.task_id),
  );
  const openById = new Map(tasks.map((t) => [t.id, t]));
  const cycles = dependencyCycles(tasks);
  const dependents = new Map<number, number>();
  for (const t of tasks) if (t.depends_on && t.depends_on !== t.id) dependents.set(t.depends_on, (dependents.get(t.depends_on) ?? 0) + 1);
  // Deep work: inside the window long or high-energy tasks fit better, outside a little worse. An
  // energy the user set for today says more than the clock, so it takes over.
  const deep = deepWorkWindow((opts.profile ?? getProfile()).deep_work);
  const minute = now.getHours() * 60 + now.getMinutes();
  const deepNow = minute >= deep.start && minute < deep.end;

  const scored = tasks.map((t): ScoredTask => {
    const reasons: string[] = [];
    // What pushed it down, for the Inspector's "Held back" line. Never a reason to do it.
    const holds: string[] = [];
    let s = 0;
    const { goal, project } = taskAlignment(t, lookups);
    const course = t.course_id ? courses.get(t.course_id) : undefined;
    const assessment = t.assessment_id ? assessments.get(t.assessment_id) : undefined;
    const over = assessment ? assessmentOver(assessment, now) : false;

    // 1. Deadline urgency: the task's own deadline, else its item's due date (a prep step has no
    // deadline of its own, so its item's date counts while it's ahead). Once the item is done,
    // graded or past, its date stops counting, and so does a deadline set for it (on or before its
    // last day).
    let due: string | null = t.deadline;
    if (assessment && !over) due = t.deadline ?? itemDue(assessment, now);
    else if (assessment) {
      const last = itemLastDay(assessment);
      due = t.deadline && (!last || t.deadline.slice(0, 10) > last) ? t.deadline : null;
      const state = assessment.status === "graded" || assessment.grade != null ? "already graded" : assessment.status === "done" ? "already done" : "past its date";
      holds.push(`“${assessment.title}” is ${state}`);
    }
    // Its purpose has passed: prep for an item that's over, or anything toward work handed in,
    // graded or already sat, with no later date of its own. It keeps its importance, gets nothing
    // for its goal or its Do on day, and sinks like a blocked task (below). A task toward a
    // submission whose date passed unmarked keeps the rest: it may still go in late.
    const settled = !!assessment && (assessment.status !== "upcoming" || assessment.grade != null);
    // Its own project is closed (archived or done): the person stopped that work, so what's left
    // open in it is not what's next. Like a moot task it gets no credit for its goal, project, Do
    // on day or deep work, and it ranks after every task of live work (below), with a hold saying
    // why. A paused project is a pause, not an end: only a mild demotion (step 3).
    const shelved = !!project && project.id === t.project_id && (project.status === "archived" || project.status === "done");
    // A class to-do the syllabus dated ("complete the survey before noon Oct 14", lib/classes) whose
    // time has passed and that nobody started: the class has moved on, so it sinks like moot work
    // and never leads Today or the free-window nudge. It stays in Up next's Overdue group to
    // reschedule, do or close.
    const lapsed = t.created_by === "syllabus" && !assessment && t.status === "todo" && (daysUntil(t.deadline, now) ?? 0) < 0;
    if (lapsed) holds.push("its date from the syllabus has passed");
    const moot = shelved || lapsed || (over && due === null && (settled || prepTasks.has(t.id) || SITTINGS.has(assessment!.kind)));
    const d = daysUntil(due, now);
    if (d !== null) {
      const cal = calendarDaysUntil(due, now)!;
      s += d < 0 ? 42 : d < 1 ? 36 : d < 2 ? 30 : 32 * Math.exp(-(d - 1) / 4);
      // With no deadline of its own (a prep step, a study session) it ranks by its item's date, but
      // the item is what's due then, not the task: the reason names the item and never says "due"
      // or "overdue" of the task (DESIGN §5.4, prep follows its item).
      if (!t.deadline && assessment) { if (cal < 7) reasons.push(itemWhen(assessment, cal)); }
      else if (d < 0) reasons.push("overdue");
      else if (d < 1) reasons.push(cal === 0 ? "due today" : "due within 24h");
      else if (d < 2) reasons.push(cal === 1 ? "due tomorrow" : "due within 2 days");
      else if (cal < 7) reasons.push(`due in ${cal} days`);
    }

    // 2. Importance
    s += (6 - clamp(t.priority, 1, 5)) * 6;
    if (t.priority <= 1) reasons.push("marked top priority");

    // 3. Goal / project alignment
    if (!moot && goal && goal.status === "active") {
      s += (6 - clamp(goal.priority, 1, 5)) * 3;
      if (goal.priority <= 2) reasons.push(`moves "${goal.title}"`);
    }
    if (!moot && project && project.status === "active") s += (6 - clamp(project.priority, 1, 5)) * 1.5;
    if (project && project.status !== "active") { s -= 10; holds.push(`“${project.name}” is ${project.status}`); }

    // 4. Consequence of delay: graded work weight, while the work is still ahead
    if (assessment?.weight && !over) {
      s += Math.min(assessment.weight / 2, 15);
      if (assessment.weight >= 15) reasons.push(`${assessment.weight}% of ${course?.code ?? course?.name ?? "course"} grade`);
    }
    if (course && course.difficulty >= 4) s += 3;

    // 5. Unblocks other work
    const unblocks = dependents.get(t.id) ?? 0;
    if (unblocks) { s += Math.min(unblocks * 6, 18); reasons.push(`unblocks ${unblocks} task${unblocks > 1 ? "s" : ""}`); }

    // 6. Plans & momentum. Days, not stored strings: "2026-10-10T19:00" is today. A do-on day that
    // passed still counts as planned, and says which day it was. One that isn't a date counts for nothing.
    const day = moot ? null : dayOfDate(t.scheduled_for);
    if (day) {
      if (day <= today) { s += 10; reasons.push(day === today ? "scheduled for today" : `planned for ${dayPhrase(day, now)}`); }
      else { s -= 15; holds.push(`planned for ${dayPhrase(day, now)}`); }
    }
    if (t.status === "in_progress") { s += 6; reasons.push("already in progress"); }

    // 7. Fit with current constraints. "longer than your free time" and "blocked by another task"
    // are caveats (format.ts CAVEAT_REASONS): they explain a lower rank and never show as a reason.
    // Under 15 free minutes almost nothing fits, so the length stops being a signal.
    if (opts.availableMin && opts.availableMin >= 15 && t.estimate_min) {
      if (t.estimate_min > opts.availableMin * 1.25) { s -= 14; reasons.push("longer than your free time"); holds.push("longer than your free time"); }
      else s += 3;
    }
    if (opts.energy && t.energy) {
      const rank = { low: 0, medium: 1, high: 2 } as const;
      const gap = rank[t.energy as keyof typeof rank] - rank[opts.energy];
      if (gap > 0) { s -= 8 * gap; holds.push("needs more energy than you have now"); }
      else if (gap === 0) s += 3;
    }
    if (!moot && !opts.energy && (t.energy === "high" || (t.estimate_min ?? 0) >= 45)) {
      if (deepNow) s += 4;
      else { s -= 4; holds.push("outside your deep-work hours"); }
    }

    // 8. Avoidance — surface repeatedly-deferred tasks rather than letting them sink
    if (t.reschedule_count >= 3) { s += 6; reasons.push(`deferred ${t.reschedule_count}×`); }

    // 9. Dependencies — blocked tasks sink. A loop (a task waiting on itself, or two waiting on each
    // other) would block them all for good: they rank as unblocked and carry `cycle` instead.
    const cycle = cycles.has(t.id);
    const blocker = t.depends_on ? openById.get(t.depends_on) : undefined;
    const blocked = !!blocker && !cycle;
    if (blocked) { s *= 0.3; reasons.push("blocked by another task"); holds.push(`waits on “${blocker!.title}”`); }
    if (moot) s = Math.min(s, s * 0.3);

    return {
      ...t,
      score: Math.round(s * 10) / 10,
      reasons,
      holds,
      blocked,
      ...(cycle ? { cycle } : {}),
      ...(shelved ? { shelved } : {}),
      ranked_due: due,
      project_name: (t.project_id ? projects.get(t.project_id)?.name : null) ?? null,
      goal_title: goal?.title ?? null,
      course_name: course ? course.code ?? course.name : null,
    };
  });

  // Tasks of a closed project rank after the rest, whatever their score.
  return scored.sort((a, b) => Number(!!a.shelved) - Number(!!b.shelved) || b.score - a.score);
}

/**
 * The ranked tasks that can be the one to do now, in rank order: not waiting on another task and
 * not shelved (their project archived or done). The first is Today's Now task (snapshot `next`)
 * and the Mac app's (/api/glance), so the menu bar never names a different task than Today.
 */
export function readyNow<T extends Pick<ScoredTask, "blocked" | "shelved">>(scored: readonly T[]): T[] {
  return scored.filter((t) => !t.blocked && !t.shelved);
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n ?? 3));
}

/**
 * Goals that had no completed task in the last N days. A health goal counts a logged workout as
 * progress too (`countsWorkouts`): its last_done is the later of its last task and the last workout
 * up to today, at local noon that day and never later than now (`workoutInstant`, as Goals counts
 * it). The N-day grace for a new goal applies only while nothing is done: a goal created today over
 * a project last worked on 30 days ago is neglected, as Goals calls it "Stalled, 30 days". Work rolls
 * up through sub-goals at any depth, as on Goals (goals/_components goalStats): a task done under
 * "Squat 100 kg", or a workout when any goal below is a health goal, moves its parent too, and the
 * walk stays finite on a parent loop. A task moves the one goal ranking gives it (taskAlignment): its
 * own goal, else its project's, else its course's project's, else for course work the one active
 * education goal. So nothing counts twice, as on Goals.
 *
 * It runs on every snapshot (Today, the assistant), so the done tasks are read once, grouped by the
 * goal each moves, and the tree is walked here: a subquery per goal re-read every done task once
 * per goal, which grew with the history times the goals.
 */
export function neglectedGoals(days = 7, now = new Date()): (Goal & { last_done: string | null })[] {
  const lastWorkout =
    (db().prepare(`SELECT MAX(date) AS d FROM workouts WHERE date <= ?`).get(isoDate(now)) as { d: string | null } | undefined)?.d ?? null;
  const workoutAt = lastWorkout ? workoutInstant(lastWorkout, now) : null;
  const grace = days * 86_400_000;
  const goals = db().prepare(`SELECT * FROM goals ORDER BY id`).all() as Goal[];
  const education = goals.filter((g) => g.area === "education" && g.status === "active");
  // Each goal's own last done task. Stamps are stored both ways ("2026-10-02 14:05:00" by SQLite,
  // "…T14:05:00.000Z" by the app), so they compare with a space on both sides; the bare column is
  // that latest row's own stamp, as Goals shows it.
  const own = new Map(
    (
      db()
        .prepare(
          `SELECT goal, completed_at AS last, MAX(replace(completed_at, 'T', ' ')) FROM (
             SELECT t.completed_at, COALESCE(t.goal_id, p.goal_id, CASE WHEN c.id IS NOT NULL THEN ? END) AS goal
             FROM tasks t
             LEFT JOIN courses c ON c.id = t.course_id
             LEFT JOIN projects p ON p.id = COALESCE(t.project_id, c.project_id)
             WHERE t.status = 'done' AND t.completed_at IS NOT NULL
           ) WHERE goal IS NOT NULL GROUP BY goal`,
        )
        .all(education.length === 1 ? education[0].id : null) as { goal: number; last: string }[]
    ).map((r): [number, string] => [r.goal, r.last]),
  );
  const children = new Map<number, Goal[]>();
  for (const g of goals) if (g.parent_id != null) children.set(g.parent_id, [...(children.get(g.parent_id) ?? []), g]);
  return goals
    .filter((g) => g.status === "active")
    .map((g) => {
      // The goal and every goal below it, at any depth, each once.
      const tree = new Map([[g.id, g]]);
      const stack = [g.id];
      while (stack.length) {
        for (const c of children.get(stack.pop()!) ?? []) {
          if (tree.has(c.id)) continue;
          tree.set(c.id, c);
          stack.push(c.id);
        }
      }
      let last: string | null = null;
      for (const id of tree.keys()) {
        const at = own.get(id);
        if (at && (!last || parseUtc(at) > parseUtc(last))) last = at;
      }
      const trains = [...tree.values()].some(countsWorkouts);
      const task = last ? parseUtc(last).getTime() : -Infinity;
      return { ...g, last_done: trains && workoutAt && workoutAt.getTime() > task ? workoutAt.toISOString() : last };
    })
    .filter((g) => {
      const { last_done: last, created_at } = g;
      const age = now.getTime() - parseUtc(created_at).getTime();
      if (!last && age < grace) return false; // too new to call neglected, with nothing done yet
      return !last || now.getTime() - parseUtc(last).getTime() > grace;
    });
}

/** Tasks the user keeps pushing back. */
export function avoidedTasks(threshold = 3): Task[] {
  return list<Task>("tasks", "status IN ('todo','in_progress') AND reschedule_count >= ?", [threshold], "reschedule_count DESC");
}

export type GradeSummary = {
  course: Course;
  current: number | null; // weighted average of graded work
  gradedWeight: number;
  remainingWeight: number;
  neededForTarget: number | null; // avg % needed on remaining work to hit target
  /** Set when the listed weights add up to more than 100% (the math scales them to 100%). */
  weightNote?: string;
};

/** The University page's grade math (health.ts gradePicture) for one course, as the assistant reads it. */
export function gradeSummary(course: Course, target = course.target_grade): GradeSummary {
  const g = gradePicture(list<Assessment>("assessments", "course_id = ?", [course.id]), target ?? null);
  const note = gradeWeightNote(g);
  return {
    course,
    current: g.current,
    gradedWeight: g.gradedWeight,
    remainingWeight: g.remainingWeight,
    neededForTarget: g.needed,
    ...(note ? { weightNote: note } : {}),
  };
}
