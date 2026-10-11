import { db } from "./db";
import { countsWorkouts } from "./health";
import { detectPatterns } from "./patterns";
import { list } from "./repo";
import { addDays, isoDate } from "./time";
import type { Activity, Goal, Project } from "./types";

type Row = Activity & { goal_id: number | null; proj_goal: number | null; project_kind: string | null; course_ref: number | null };

const utc = (s: string) => new Date(s.replace(" ", "T") + "Z");

/** Finished tasks with both an estimate and tracked time that Review needs before it judges estimates. */
export const ESTIMATE_MIN_TASKS = 3;

/**
 * Review's alignment rows: the active goals with no active goal anywhere above them (`roots`, most
 * important first), and `rowOf`, the row a goal's time counts for: the topmost active goal on its
 * chain of parents, itself included, so a finished sub-goal's time still reaches its parent (the
 * same tree Goals rolls up, goals.ts goalStats). Null when nothing on the chain is active.
 * Cycle-safe: a parent loop stops where it would repeat. `subGoals` counts the active goals each row
 * takes in besides itself.
 */
export function alignmentRows<G extends Pick<Goal, "id" | "parent_id" | "status" | "priority">>(goals: readonly G[]) {
  const byId = new Map(goals.map((g) => [g.id, g]));
  const parentOf = (g: G) => (g.parent_id != null ? byId.get(g.parent_id) : undefined);
  const rowOf = (id: number): number | null => {
    const seen = new Set<number>();
    let row: number | null = null;
    for (let g = byId.get(id); g && !seen.has(g.id); g = parentOf(g)) {
      seen.add(g.id);
      if (g.status === "active") row = g.id;
    }
    return row;
  };
  const active = goals.filter((g) => g.status === "active");
  const rowIds = new Set(active.map((g) => rowOf(g.id)));
  const subGoals = new Map<number, number>();
  for (const g of active) {
    const row = rowOf(g.id);
    if (row !== null && row !== g.id) subGoals.set(row, (subGoals.get(row) ?? 0) + 1);
  }
  const roots = active.filter((g) => rowIds.has(g.id)).sort((a, b) => a.priority - b.priority || a.id - b.id);
  return { roots, rowOf, subGoals };
}

/** Where time and effort actually went, vs. what the user says matters. */
export function analytics(days = 30, now = new Date()) {
  const rows = db()
    .prepare(
      `SELECT a.*, t.goal_id AS goal_id, p.goal_id AS proj_goal, p.kind AS project_kind, c.id AS course_ref
       FROM activity a
       LEFT JOIN tasks t ON t.id = a.task_id
       LEFT JOIN courses c ON c.id = t.course_id
       LEFT JOIN projects p ON p.id = COALESCE(a.project_id, t.project_id, c.project_id)
       WHERE a.created_at >= datetime('now', ?)`,
    )
    .all(`-${days} days`) as Row[];
  const goals = list<Goal>("goals", "1=1", [], "priority ASC");
  const projects = new Map(list<Project>("projects").map((p) => [p.id, p]));

  // Time by goal / project (completed tasks + logged focus time + workouts)
  const timed = rows.filter((r) => r.minutes && ["task_completed", "time_logged", "workout"].includes(r.kind));
  const totalMinutes = timed.reduce((a, r) => a + (r.minutes ?? 0), 0);
  const byGoal = new Map<number | "none", number>();
  const byProject = new Map<string, number>();
  // A workout carries no goal yet (DESIGN Phase 2): its minutes go to the active health goal that
  // ranks first, the goal Goals and Today already credit with workouts (`countsWorkouts`).
  const healthGoal = goals
    .filter((g) => g.status === "active" && countsWorkouts(g))
    .sort((a, b) => a.priority - b.priority || a.id - b.id)[0];
  // Course work with no goal through its project counts for the one active education goal, as
  // ranking, Today and Goals read it (lib/alignment taskAlignment).
  const education = goals.filter((g) => g.area === "education" && g.status === "active");
  const educationGoal = education.length === 1 ? education[0].id : null;
  for (const r of timed) {
    const g =
      r.goal_id ??
      r.proj_goal ??
      (r.course_ref && educationGoal ? educationGoal : r.kind === "workout" && healthGoal ? healthGoal.id : "none");
    byGoal.set(g, (byGoal.get(g) ?? 0) + r.minutes!);
    const pn = r.project_id ? projects.get(r.project_id)?.name ?? "Project" : r.kind === "workout" ? "Fitness" : "Unassigned";
    byProject.set(pn, (byProject.get(pn) ?? 0) + r.minutes!);
  }

  // Alignment: share of time vs share implied by goal priority (P1 = 5 weight … P5 = 1), one row per
  // top-level active goal. A sub-goal is a way to reach its parent, not another priority: it adds no
  // weight of its own and its minutes count for the row it rolls up to (alignmentRows).
  const tree = alignmentRows(goals);
  const minutesByRow = new Map<number, number>();
  for (const [id, minutes] of byGoal) {
    const row = id === "none" ? null : tree.rowOf(id);
    if (row !== null) minutesByRow.set(row, (minutesByRow.get(row) ?? 0) + minutes);
  }
  const weightSum = tree.roots.reduce((a, g) => a + (6 - g.priority), 0) || 1;
  const goalTime = tree.roots.reduce((a, g) => a + (minutesByRow.get(g.id) ?? 0), 0) || 1;
  const alignment = tree.roots.map((g) => {
    const minutes = minutesByRow.get(g.id) ?? 0;
    const expected = (6 - g.priority) / weightSum;
    const actual = minutes / goalTime;
    return {
      id: g.id,
      title: g.title,
      priority: g.priority,
      area: g.area,
      minutes,
      expectedShare: Math.round(expected * 100),
      actualShare: Math.round(actual * 100),
      /** Active sub-goals (any depth) whose time this row includes. */
      subGoals: tree.subGoals.get(g.id) ?? 0,
    };
  });

  // Weekly trend (last 8 weeks)
  const weeks: { week: string; completed: number; created: number; deferred: number; minutes: number }[] = [];
  const all = db().prepare(`SELECT kind, minutes, created_at FROM activity WHERE created_at >= datetime('now', '-56 days')`).all() as Activity[];
  const monday = addDays(now, -((now.getDay() + 6) % 7));
  for (let w = 7; w >= 0; w--) {
    const start = addDays(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate()), -7 * w);
    const end = addDays(start, 7);
    const inWeek = all.filter((a) => { const d = utc(a.created_at); return d >= start && d < end; });
    weeks.push({
      week: isoDate(start),
      completed: inWeek.filter((a) => a.kind === "task_completed").length,
      // Added, as Today's Last 7 days counts it: tasks created and prep steps that became tasks.
      created: inWeek.filter((a) => a.kind === "task_created" || a.kind === "prep_scheduled").length,
      deferred: inWeek.filter((a) => a.kind === "task_deferred").length,
      minutes: inWeek.filter((a) => a.minutes && ["task_completed", "time_logged", "workout"].includes(a.kind)).reduce((s, a) => s + (a.minutes ?? 0), 0),
    });
  }

  // When work gets done (local hour of completions)
  const byHour = Array.from({ length: 24 }, () => 0);
  for (const r of rows.filter((r) => r.kind === "task_completed")) byHour[utc(r.created_at).getHours()]++;

  // Focus sessions & estimate accuracy
  const sessions = db()
    .prepare(`SELECT f.minutes, f.planned_min, f.outcome FROM focus_sessions f WHERE f.ended_at IS NOT NULL AND f.started_at >= ?`)
    .all(addDays(now, -days).toISOString()) as { minutes: number; planned_min: number | null; outcome: string }[];
  const estimates = (
    db()
      .prepare(
        `SELECT t.estimate_min AS est, SUM(f.minutes) AS actual FROM tasks t JOIN focus_sessions f ON f.task_id = t.id
         WHERE t.status = 'done' AND t.estimate_min IS NOT NULL AND t.completed_at >= ? GROUP BY t.id`,
      )
      .all(addDays(now, -days).toISOString()) as { est: number; actual: number | null }[]
  ).filter((e): e is { est: number; actual: number } => e.est > 0 && (e.actual ?? 0) > 0);

  const count = (k: string) => rows.filter((r) => r.kind === k).length;
  return {
    days,
    totals: {
      minutes: totalMinutes,
      completed: count("task_completed"),
      created: count("task_created") + count("prep_scheduled"),
      deferred: count("task_deferred"),
      workouts: count("workout"),
      plans: count("plan"),
    },
    byProject: [...byProject.entries()].map(([name, minutes]) => ({ name, minutes })).sort((a, b) => b.minutes - a.minutes),
    unassignedMinutes: byGoal.get("none") ?? 0,
    alignment,
    weeks,
    byHour,
    focus: {
      sessions: sessions.length,
      minutes: sessions.reduce((a, s) => a + (s.minutes ?? 0), 0),
      completedRate: sessions.length ? Math.round((sessions.filter((s) => s.outcome === "completed").length / sessions.length) * 100) : null,
    },
    /** Tracked time over estimates; null below ESTIMATE_MIN_TASKS, where it would be advice from one task. */
    estimateRatio:
      estimates.length >= ESTIMATE_MIN_TASKS
        ? Math.round((estimates.reduce((a, e) => a + e.actual, 0) / estimates.reduce((a, e) => a + e.est, 0)) * 100) / 100
        : null,
    /** How many finished tasks the ratio is drawn from ("Tasks take 1.4× your estimate (12 tasks)"). */
    estimateCount: estimates.length,
    patterns: detectPatterns(Math.min(days, 14)),
    reviews: db()
      .prepare(`SELECT id, kind, summary, created_at FROM activity WHERE kind IN ('review_weekly','review_daily') ORDER BY id DESC LIMIT 12`)
      .all() as { id: number; kind: string; summary: string; created_at: string }[],
  };
}

export type Analytics = ReturnType<typeof analytics>;

