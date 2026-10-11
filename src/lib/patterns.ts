import { db } from "./db";
import { fmtDuration, monthDay, parseUtc, pluralize } from "./format";
import type { Task } from "./types";

export type Signal = {
  kind: "rescheduling" | "untouched_big_task" | "over_planning" | "task_hoarding" | "priority_churn" | "passive_learning";
  title: string;
  detail: string;
  /** A tiny, concrete next step the user can start immediately. */
  nudge: string;
  task_id?: number;
  severity: 1 | 2 | 3;
};

type CountRow = { n: number };
const one = <T>(sql: string, ...p: unknown[]) => db().prepare(sql).get(...p) as T;

/** Building against consuming on learning projects over a window (/learning's balance, the passive_learning signal). */
export type LearningBalance = {
  /** Minutes on learning-project tasks: focus sessions, reported time, and a finished task's estimate when nothing was tracked. */
  building: number;
  /** Minutes logged on learning projects without a task (a course, a lecture, reading). */
  consuming: number;
  /** Resources finished, with or without a project. */
  resources_done: number;
  /** Learning-project tasks finished. */
  tasks_done: number;
};

/**
 * Where learning time went over the last `days` days (docs/DESIGN.md §5.8): focus on a build task
 * is building, time logged without a task is consuming. A task's project is read from the task when
 * its activity row has none.
 */
export function learningBalance(days = 14): LearningBalance {
  const since = `-${days} days`;
  const learning = one<Omit<LearningBalance, "resources_done">>(
    `SELECT
        COALESCE(SUM(CASE WHEN a.kind = 'time_logged' AND a.task_id IS NOT NULL THEN a.minutes
                          WHEN a.kind = 'task_completed' THEN COALESCE(a.minutes, a.estimate_min) END), 0) AS building,
        COALESCE(SUM(CASE WHEN a.kind = 'time_logged' AND a.task_id IS NULL THEN a.minutes END), 0) AS consuming,
        COUNT(CASE WHEN a.kind = 'task_completed' THEN 1 END) AS tasks_done
     FROM activity a LEFT JOIN tasks t ON t.id = a.task_id
     JOIN projects p ON p.id = COALESCE(a.project_id, t.project_id)
     WHERE p.kind = 'learning' AND a.kind IN ('time_logged', 'task_completed') AND a.created_at >= datetime('now', ?)`,
    since,
  );
  const resources = one<CountRow>(`SELECT COUNT(*) n FROM activity WHERE kind = 'resource_done' AND created_at >= datetime('now', ?)`, since).n;
  return { ...learning, resources_done: resources };
}

/**
 * Detects avoidance and busy-work patterns from tasks + the activity log over the last `days` days.
 * Deterministic so the dashboard can show it without the assistant, which gets the same signals.
 * Titles carry the counts and no period ("Priorities changed 6 times"); `detail` states facts, never
 * advice, and names the window it counted over, so the same signal reads true on Today (7 days)
 * and Review (14).
 */
export function detectPatterns(days = 7): Signal[] {
  const since = `-${days} days`;
  const window = `in the last ${pluralize(days, "day")}`;
  const out: Signal[] = [];
  const ageDays = (ts: string) => Math.max(0, Math.floor((Date.now() - parseUtc(ts).getTime()) / 86_400_000));

  // 1. Repeatedly deferred tasks
  const deferred = db()
    .prepare(`SELECT * FROM tasks WHERE status IN ('todo','in_progress') AND reschedule_count >= 3 ORDER BY reschedule_count DESC LIMIT 3`)
    .all() as Task[];
  for (const t of deferred)
    out.push({
      kind: "rescheduling",
      title: `“${t.title}” deferred ${t.reschedule_count}×`,
      detail: `Moved to a later day ${pluralize(t.reschedule_count, "time")}${t.scheduled_for ? `, now set for ${monthDay(t.scheduled_for)}` : ""}.`,
      nudge: `Spend 10 minutes on the very first step of “${t.title}”.`,
      task_id: t.id,
      severity: t.reschedule_count >= 5 ? 3 : 2,
    });

  // 2. Big tasks nobody has touched
  const untouched = db()
    .prepare(
      `SELECT * FROM tasks WHERE status = 'todo' AND started_at IS NULL
         AND (COALESCE(estimate_min,0) >= 90 OR COALESCE(difficulty,0) >= 4)
         AND created_at <= datetime('now', '-5 days')
       ORDER BY priority ASC, created_at ASC LIMIT 2`,
    )
    .all() as Task[];
  for (const t of untouched)
    out.push({
      kind: "untouched_big_task",
      title: `“${t.title}” hasn’t been started`,
      detail: `${
        t.estimate_min && t.estimate_min >= 90 ? `Estimated at ${fmtDuration(t.estimate_min, "sentence")}` : `Difficulty ${t.difficulty} of 5`
      }, added ${pluralize(ageDays(t.created_at), "day")} ago and not started.`,
      nudge: `Break “${t.title}” into 3 steps of 30 minutes or less and start the first.`,
      task_id: t.id,
      severity: 2,
    });

  // 3. Over-planning: many plans/re-plans relative to completed work. Only the person's plans: the
  // morning plan the scheduler makes on its own (created_by 'scheduler') is not planning instead of doing.
  const plans = one<CountRow>(
    `SELECT COUNT(*) n FROM activity WHERE kind = 'plan' AND created_by IS NOT 'scheduler' AND created_at >= datetime('now', ?)`,
    since,
  ).n;
  const completed = one<CountRow>(`SELECT COUNT(*) n FROM activity WHERE kind = 'task_completed' AND created_at >= datetime('now', ?)`, since).n;
  if (plans >= 6 && completed < plans)
    out.push({
      kind: "over_planning",
      title: `${pluralize(plans, "plan")}, ${pluralize(completed, "task")} done`,
      detail: `${pluralize(plans, "plan")} made and ${pluralize(completed, "task")} done ${window}.`,
      nudge: "No new plan today. Start the top task on your current one.",
      severity: 2,
    });

  // 4. Task hoarding: creating far more than finishing
  const created = one<CountRow>(`SELECT COUNT(*) n FROM activity WHERE kind = 'task_created' AND created_at >= datetime('now', ?)`, since).n;
  if (created >= 12 && created > Math.max(1, completed) * 2.5)
    out.push({
      kind: "task_hoarding",
      title: `${pluralize(created, "task")} added, ${completed} done`,
      detail: `${pluralize(created, "task")} added and ${completed} done ${window}.`,
      nudge: "Cancel or defer anything that doesn’t serve one of your top two goals this week.",
      severity: 1,
    });

  // 5. Priority churn
  const churn = one<CountRow>(`SELECT COUNT(*) n FROM activity WHERE kind = 'priority_changed' AND created_at >= datetime('now', ?)`, since).n;
  if (churn >= 6)
    out.push({
      kind: "priority_churn",
      title: `Priorities changed ${pluralize(churn, "time")}`,
      detail: `Task priorities changed ${pluralize(churn, "time")} ${window}.`,
      nudge: "Pick one priority for the next 3 days and don’t touch the ranking until then.",
      severity: 1,
    });

  // 6. Passive learning: consuming (time without a task, finished resources) and nothing built.
  // Focus on a build task is building, so a build in progress never reads as passive.
  const learning = learningBalance(days);
  const consumed = learning.consuming;
  const resourcesFinished = learning.resources_done;
  if ((consumed >= 180 || resourcesFinished >= 2) && learning.building === 0 && learning.tasks_done === 0)
    out.push({
      kind: "passive_learning",
      title: consumed
        ? `${fmtDuration(consumed, "sentence")} of learning, nothing built`
        : `${pluralize(resourcesFinished, "resource")} finished, nothing built`,
      detail: `${[
        consumed ? `${fmtDuration(consumed, "sentence")} logged on learning projects without a task` : "",
        resourcesFinished ? `${pluralize(resourcesFinished, "resource")} finished` : "",
      ]
        .filter(Boolean)
        .join(" and ")}, with no time on a learning task ${window}.`,
      nudge: "Next learning block: build one small thing with what you just learned.",
      severity: 2,
    });

  return out.sort((a, b) => b.severity - a.severity);
}
