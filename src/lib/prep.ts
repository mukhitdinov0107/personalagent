import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { STOPPED_SENTENCE } from "./ai/errors";
import { anthropic, MODEL } from "./ai/model";
import { recordUsage } from "./ai/usage";
import { assessmentOver, dayOfDate, type ItemDates } from "./assessmentDates";
import { courseTitle } from "./course-name";
import { db } from "./db";
import { getProfile } from "./profile";
import * as repo from "./repo";
import { addDays, isoDate } from "./time";
import type { Assessment, Course, Task } from "./types";

/*
 * Prep plans: the steps toward an exam or assignment, planned once by the assistant and kept as
 * rows (prep_steps) relative to the due date. A step becomes a task only when its day comes within
 * PREP_HORIZON_DAYS, so a term of syllabi never floods the task list; the scheduler checks daily and
 * reads check hourly (ensurePrepFresh). Prep follows its item: a moved date moves it, a done or
 * graded item retires it (reconcilePrep, called by repo.updateEntity).
 */

/** Steps become tasks this many days ahead of their planned day. */
export const PREP_HORIZON_DAYS = 14;
/** When a plan starts late, at most this many of its steps land on one day while it catches up. */
const LATE_PER_DAY = 2;

export type PrepStep = {
  id: number;
  assessment_id: number;
  position: number;
  title: string;
  days_before: number;
  estimate_min: number | null;
  energy: string | null;
  task_id: number | null;
  scheduled_at: string | null;
  created_at: string;
};

// ---------- Dates ----------

/** "YYYY-MM-DD" plus n days, at local noon so DST never shifts the day. */
function shift(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return isoDate(addDays(new Date(y, m - 1, d, 12), n));
}

function daysBetween(from: string, to: string): number {
  const [a, b] = [from, to].map((s) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  });
  return Math.round((b - a) / 86_400_000);
}

/**
 * The day each waiting step should happen, in the order given: the due date minus days_before,
 * never later than the day before it's due. Steps whose day has already passed (a plan made late)
 * are spread over the days from today, at most LATE_PER_DAY a day, ending before the next step
 * still on time and within the horizon. A step on time for today joins them, and so do later ones
 * when that makes room, so the days up to the day before it's due fill before today takes a third
 * step. When two a day can't hold them, no step is dropped (the earliest are often what the rest
 * builds on: reading the brief, the core of a project): they spread as thinly as the days allow,
 * so a day takes a third. Null only when no day is left before the due date.
 */
export function planDates(daysBefore: readonly number[], due: string, today: string, horizonDays = PREP_HORIZON_DAYS): (string | null)[] {
  const lastDay = shift(due, -1);
  if (lastDay < today) return daysBefore.map(() => null);
  const naive = daysBefore.map((d) => {
    const day = shift(due, -Math.max(1, Math.round(d)));
    return day > lastDay ? lastDay : day;
  });
  const order = naive.map((day, i) => ({ day, i })).sort((a, b) => a.day.localeCompare(b.day) || a.i - b.i);
  const late = order.filter((x) => x.day < today).map((x) => x.i);
  if (!late.length) return naive;
  const onTime = order.filter((x) => x.day >= today).map((x) => x.i);

  // Squeezing in the first k on-time steps too: the squeeze ends the day before the next step
  // left in place (or on the last day), within the horizon.
  const horizonEnd = shift(today, horizonDays);
  const endWith = (k: number) => {
    const end = k < onTime.length ? shift(naive[onTime[k]], -1) : lastDay;
    return end > horizonEnd ? horizonEnd : end;
  };
  // The fewest on-time steps pulled in that fit two a day; when none does, the choice that spreads
  // the steps thinnest. Pulling in every on-time step (ending on the last day) always qualifies.
  let take = onTime.length;
  let busiest = Infinity;
  for (let k = 0; k <= onTime.length; k++) {
    const end = endWith(k);
    if (end < today) continue; // the next step left in place is today's: it has to join
    const perDay = (late.length + k) / (daysBetween(today, end) + 1);
    if (perDay <= LATE_PER_DAY) {
      take = k;
      break;
    }
    if (perDay < busiest) [take, busiest] = [k, perDay];
  }

  const group = [...late, ...onTime.slice(0, take)];
  const span = daysBetween(today, endWith(take)) + 1;
  const out: (string | null)[] = [...naive];
  group.forEach((i, j) => {
    out[i] = shift(today, Math.floor((j * span) / group.length));
  });
  return out;
}

// ---------- Steps to tasks ----------

type WaitingRow = PrepStep & {
  due_at: string | null;
  a_title: string;
  kind: string;
  weight: number | null;
  course_id: number;
  a_status: string;
  a_grade: number | null;
  total: number;
};

const sqlNow = () => new Date().toISOString().slice(0, 19).replace("T", " ");

/**
 * Turns waiting steps into tasks once their day is within the horizon. Each task is scheduled on
 * its planned day (its Do on day) and has no deadline of its own: a prep step is a plan, not a due
 * date, so it never shows as due or overdue anywhere. The item keeps its date, and ranking reads
 * urgency from there (priority.ts), so a moved date never leaves a stale copy behind. Steps for
 * work that is already done, or too late to do, are closed without a task. `assessmentIds` limits
 * it to some plans. Returns the ids of the tasks it created. Safe to run from several places at
 * once: the read and the writes share one immediate transaction.
 */
export function materializePrep(now = new Date(), assessmentIds?: readonly number[]): number[] {
  if (assessmentIds && !assessmentIds.length) return [];
  const today = isoDate(now);
  const horizon = shift(today, PREP_HORIZON_DAYS);
  const filter = assessmentIds ? `AND s.assessment_id IN (${assessmentIds.map(() => "?").join(", ")})` : "";
  const created: number[] = [];
  const close = db().prepare(`UPDATE prep_steps SET scheduled_at = ?, task_id = ? WHERE id = ? AND scheduled_at IS NULL`);
  // Closed because the item is done or graded: retired, so reopening the item brings them back (revivePrep).
  const retire = db().prepare(`UPDATE prep_steps SET scheduled_at = ?, retired_at = ? WHERE id = ? AND scheduled_at IS NULL`);
  db().transaction(() => {
    const rows = db()
      .prepare(
        `SELECT s.*, a.due_at, a.title AS a_title, a.kind, a.weight, a.course_id, a.status AS a_status, a.grade AS a_grade,
                (SELECT COUNT(*) FROM prep_steps x WHERE x.assessment_id = s.assessment_id) AS total
           FROM prep_steps s JOIN assessments a ON a.id = s.assessment_id
          WHERE s.scheduled_at IS NULL ${filter}
          ORDER BY s.assessment_id, s.position, s.id`,
      )
      .all(...(assessmentIds ?? [])) as WaitingRow[];
    const plans = new Map<number, WaitingRow[]>();
    for (const r of rows) plans.set(r.assessment_id, [...(plans.get(r.assessment_id) ?? []), r]);

    for (const steps of plans.values()) {
      const a = steps[0];
      if (a.a_status !== "upcoming" || a.a_grade != null) {
        const at = sqlNow();
        for (const s of steps) retire.run(at, at, s.id);
        continue;
      }
      const due = dayOfDate(a.due_at);
      if (!due) continue; // undated again: wait for a date
      const days = planDates(
        steps.map((s) => s.days_before),
        due,
        today,
      );
      steps.forEach((s, i) => {
        const day = days[i];
        if (day === null) {
          close.run(sqlNow(), null, s.id);
          return;
        }
        if (day > horizon) return;
        const task = repo.insert<Task>("tasks", {
          title: s.title,
          course_id: a.course_id,
          assessment_id: a.assessment_id,
          category: "study",
          priority: a.kind === "exam" || (a.weight ?? 0) >= 15 ? 2 : 3,
          scheduled_for: day,
          estimate_min: s.estimate_min,
          energy: s.energy,
          ai_notes: `Prep step ${s.position + 1} of ${a.total} for “${a.a_title}”.`,
        });
        // Not "task_created": the busy-work detector counts tasks the person adds, not planned prep.
        repo.logActivity({ kind: "prep_scheduled", summary: task.title, task_id: task.id });
        close.run(sqlNow(), task.id, s.id);
        created.push(task.id);
      });
    }
  }).immediate();
  return created;
}

// ---------- Following the item ----------

/**
 * A prep task the person never touched: still to do, never started, edited or deferred. Only
 * these move with their item or go when it's done; anything else is the person's to keep.
 */
const UNTOUCHED = `t.status = 'todo' AND t.started_at IS NULL AND t.reschedule_count = 0 AND t.updated_at = t.created_at`;

type PlanRow = { id: number; days_before: number; task_id: number | null; scheduled_at: string | null; untouched: number };

function planRows(assessmentId: number): PlanRow[] {
  return db()
    .prepare(
      `SELECT s.id, s.days_before, s.task_id, s.scheduled_at, (t.id IS NOT NULL AND ${UNTOUCHED}) AS untouched
         FROM prep_steps s LEFT JOIN tasks t ON t.id = s.task_id
        WHERE s.assessment_id = ? ORDER BY s.position, s.id`,
    )
    .all(assessmentId) as PlanRow[];
}

/**
 * Handed in, graded or over: waiting steps close and untouched open prep is cancelled. Each step it
 * retires keeps the stamp in retired_at (the cancelled task's updated_at is the same stamp), so
 * revivePrep can bring back exactly what this took if the item opens again.
 */
function retirePrep(assessmentId: number) {
  const at = sqlNow();
  const close = db().prepare(`UPDATE prep_steps SET scheduled_at = ?, retired_at = ? WHERE id = ? AND scheduled_at IS NULL`);
  const cancel = db().prepare(`UPDATE tasks SET status = 'cancelled', updated_at = ? WHERE id = ?`);
  const mark = db().prepare(`UPDATE prep_steps SET retired_at = ? WHERE id = ?`);
  for (const r of planRows(assessmentId)) {
    if (r.scheduled_at === null) close.run(at, at, r.id);
    else if (r.task_id && r.untouched) {
      cancel.run(at, r.task_id);
      mark.run(at, r.id);
    }
  }
}

/**
 * The item is open and ahead again (un-marked done, ungraded, or moved past a date that had gone
 * by): the prep retirePrep took comes back. Its closed steps wait again, and its cancelled tasks
 * that nobody touched since (still cancelled, with retirement's stamp) are to do again exactly as
 * they were, untouched, so reconcilePrep places them by the item's date as it is now. A task the
 * person changed after it was cancelled stays theirs.
 */
function revivePrep(assessmentId: number) {
  const rows = db()
    .prepare(
      `SELECT s.id, s.task_id, (t.id IS NOT NULL AND t.status = 'cancelled' AND t.updated_at = s.retired_at) AS same
         FROM prep_steps s LEFT JOIN tasks t ON t.id = s.task_id
        WHERE s.assessment_id = ? AND s.retired_at IS NOT NULL`,
    )
    .all(assessmentId) as { id: number; task_id: number | null; same: number }[];
  const wait = db().prepare(`UPDATE prep_steps SET scheduled_at = NULL, task_id = NULL, retired_at = NULL WHERE id = ?`);
  const reopen = db().prepare(`UPDATE tasks SET status = 'todo', updated_at = created_at WHERE id = ?`);
  const keep = db().prepare(`UPDATE prep_steps SET retired_at = NULL WHERE id = ?`);
  for (const r of rows) {
    if (r.task_id === null) wait.run(r.id);
    else if (r.same) {
      reopen.run(r.task_id);
      keep.run(r.id);
    } else keep.run(r.id);
  }
}

/**
 * Keeps prep in step with its item after an edit (repo.updateEntity calls it for assessments).
 * Done or graded: waiting steps close and untouched prep tasks are cancelled. Open and ahead again
 * after that (un-marked done, or a passed date moved later): the prep retirement took comes back
 * (revivePrep) and is placed by the date as below. A new due date: open tasks whose deadline copied
 * the old date take the new one, untouched prep tasks move to their new planned days (back to
 * waiting when that's beyond the horizon, cancelled when it's too late), and waiting steps that
 * came within reach become tasks. Tasks the person edited, started or finished stay as they are.
 */
export function reconcilePrep(
  before: (Pick<Assessment, "due_at" | "status" | "grade"> & { due_window?: string | null }) | undefined,
  after: Pick<Assessment, "id" | "due_at" | "status" | "grade"> & { due_window?: string | null },
  now = new Date(),
): void {
  // Both transactions read, then write, so they're immediate, as in ensurePrepFresh: a deferred one
  // in a second server on this database fails with SQLITE_BUSY_SNAPSHOT when the other wrote between.
  if (after.status === "done" || after.status === "graded" || after.grade != null) {
    db().transaction(() => retirePrep(after.id)).immediate();
    return;
  }
  const oldDue = before?.due_at ?? null;
  const newDue = after.due_at ?? null;
  // Done, graded or past before this edit, and open and ahead after it.
  const reopened = !!before && assessmentOver(before, now) && !assessmentOver(after, now);
  if (!before || (oldDue === newDue && !reopened)) return;
  const today = isoDate(now);
  const horizon = shift(today, PREP_HORIZON_DAYS);
  const newDay = dayOfDate(newDue);
  db().transaction(() => {
    if (reopened) revivePrep(after.id);
    if (oldDue && newDue && newDay && oldDue !== newDue)
      db()
        .prepare(
          `UPDATE tasks SET deadline = CASE WHEN deadline = ? THEN ? ELSE ? END
            WHERE assessment_id = ? AND status IN ('todo','in_progress') AND deadline IN (?, ?)`,
        )
        .run(oldDue, newDue, newDay, after.id, oldDue, oldDue.slice(0, 10));
    if (!newDay) return; // undated again: prep stays where it is and waiting steps wait for a date
    const movable = planRows(after.id).filter((r) => r.scheduled_at === null || (r.task_id && r.untouched));
    const days = planDates(movable.map((r) => r.days_before), newDay, today);
    movable.forEach((r, i) => {
      if (r.scheduled_at === null || !r.task_id) return; // waiting: materializePrep places it
      const day = days[i];
      if (day === null) db().prepare(`UPDATE tasks SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`).run(r.task_id);
      else if (day > horizon) {
        // Too far off to hold a task yet: the step waits again, as it would have.
        db().prepare(`DELETE FROM activity WHERE task_id = ? AND kind = 'prep_scheduled'`).run(r.task_id);
        db().prepare(`DELETE FROM tasks WHERE id = ?`).run(r.task_id);
        db().prepare(`UPDATE prep_steps SET scheduled_at = NULL, task_id = NULL WHERE id = ?`).run(r.id);
      } else {
        // Untouched, so a deadline on it can only be a copy of the item's date from older prep.
        db().prepare(`UPDATE tasks SET scheduled_for = ?, deadline = NULL WHERE id = ?`).run(day, r.task_id);
      }
    });
  }).immediate();
  materializePrep(now, [after.id]);
}

const PREP_CHECK_MS = 60 * 60_000;

/**
 * Rolling prep without the scheduler: Today, University and the snapshot call this on read, and it
 * does its work at most once an hour (and on the first read of a new day). It turns steps whose
 * day came near into tasks; retires prep for items marked done or graded some other way, and for
 * items that are over (assessmentOver: the moment an exam's time has passed, or a provisional
 * date's whole range), so untouched prep for an exam already written never stays on Today; and
 * takes the copied item date off prep tasks made before prep had no deadline. No API call.
 */
export function ensurePrepFresh(now = new Date()): void {
  const last = repo.getSetting("prep_checked_at");
  const at = last ? new Date(last) : null;
  if (at && !isNaN(at.getTime()) && isoDate(at) === isoDate(now) && now.getTime() - at.getTime() < PREP_CHECK_MS && now >= at) return;
  repo.setSetting("prep_checked_at", now.toISOString());
  db().transaction(() => {
    const live = db()
      .prepare(
        `SELECT DISTINCT a.id, a.status, a.grade, a.due_at, a.due_window FROM prep_steps s
           JOIN assessments a ON a.id = s.assessment_id LEFT JOIN tasks t ON t.id = s.task_id
          WHERE s.scheduled_at IS NULL OR (t.id IS NOT NULL AND ${UNTOUCHED})`,
      )
      .all() as (ItemDates & { id: number })[];
    for (const a of live) if (assessmentOver(a, now)) retirePrep(a.id);
    // Open prep tasks that still carry their item's date as a deadline (older prep copied it).
    db()
      .prepare(
        `UPDATE tasks SET deadline = NULL
          WHERE status IN ('todo','in_progress') AND deadline IS NOT NULL
            AND id IN (SELECT task_id FROM prep_steps WHERE task_id IS NOT NULL)
            AND deadline = (SELECT a.due_at FROM assessments a WHERE a.id = tasks.assessment_id)`,
      )
      .run();
    // Immediate: it reads, then writes. A deferred transaction in a second server on this database
    // (next dev beside next start) fails with "database is locked" when the other wrote in between.
  }).immediate();
  materializePrep(now);
}

/**
 * Takes prep back (an import's Undo): deletes the tasks these steps created, plus `taskIds`, unless
 * the person already started or finished them, then the steps themselves.
 */
export function removePrep(stepIds: readonly number[], taskIds: readonly number[] = []): void {
  db().transaction(() => {
    const ids = new Set(taskIds);
    for (const id of stepIds) {
      const row = db().prepare(`SELECT task_id FROM prep_steps WHERE id = ?`).get(id) as { task_id: number | null } | undefined;
      if (row?.task_id) ids.add(row.task_id);
    }
    const drop = db().prepare(`DELETE FROM tasks WHERE id = ? AND status = 'todo' AND started_at IS NULL`);
    for (const id of ids) drop.run(id);
    const del = db().prepare(`DELETE FROM prep_steps WHERE id = ?`);
    for (const id of stepIds) del.run(id);
  }).immediate(); // reads, then writes (see reconcilePrep)
}

// ---------- Status ----------

export type PrepSummary = {
  assessment_id: number;
  course_id: number;
  steps: number;
  /** Steps that became tasks. */
  scheduled: number;
  /** Steps still waiting for their day to come near. */
  waiting: number;
  /** The planned day of the next waiting step. */
  next: string | null;
  /** The waiting steps in do order, each with its planned day (the course's Prep lists them). */
  later: { id: number; title: string; day: string }[];
};

/** Upcoming dated work the assistant hasn't planned prep for yet. */
export function unplannedAssessments(courseId?: number, now = new Date()): Assessment[] {
  const tomorrow = shift(isoDate(now), 1);
  return repo.list<Assessment>(
    "assessments",
    `status = 'upcoming' AND grade IS NULL AND due_at IS NOT NULL AND substr(due_at, 1, 10) >= ? AND prep_planned_at IS NULL${courseId ? " AND course_id = ?" : ""}`,
    courseId ? [tomorrow, courseId] : [tomorrow],
    "due_at ASC",
  );
}

/** Per planned assessment: how many steps, how many became tasks, and the waiting ones with their days. */
export function prepSummaries(courseId?: number, now = new Date()): PrepSummary[] {
  type Row = { id: number; title: string; assessment_id: number; course_id: number; due_at: string | null; days_before: number; scheduled_at: string | null };
  const rows = db()
    .prepare(
      `SELECT s.id, s.title, s.assessment_id, a.course_id, a.due_at, s.days_before, s.scheduled_at
         FROM prep_steps s JOIN assessments a ON a.id = s.assessment_id
        ${courseId ? "WHERE a.course_id = ?" : ""}
        ORDER BY s.assessment_id, s.position, s.id`,
    )
    .all(...(courseId ? [courseId] : [])) as Row[];
  const today = isoDate(now);
  const out = new Map<number, Omit<PrepSummary, "next" | "later"> & { waitingRows: Row[]; due: string | null }>();
  for (const r of rows) {
    const s = out.get(r.assessment_id) ?? { assessment_id: r.assessment_id, course_id: r.course_id, steps: 0, scheduled: 0, waiting: 0, waitingRows: [], due: r.due_at };
    s.steps++;
    if (r.scheduled_at) s.scheduled++;
    else {
      s.waiting++;
      s.waitingRows.push(r);
    }
    out.set(r.assessment_id, s);
  }
  return [...out.values()].map(({ waitingRows, due, ...s }) => {
    const day = dayOfDate(due);
    const days = day ? planDates(waitingRows.map((r) => r.days_before), day, today) : [];
    const later = waitingRows
      .flatMap((r, i) => (days[i] ? [{ id: r.id, title: r.title, day: days[i]! }] : []))
      .sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id);
    return { ...s, next: later[0]?.day ?? null, later };
  });
}

// ---------- Planning with the assistant ----------

const PrepPlan = z.object({
  plans: z.array(
    z.object({
      assessment_id: z.number().int(),
      steps: z
        .array(
          z.object({
            title: z.string().describe("A concrete step that starts with a verb and names the topics or parts, e.g. 'Review weeks 1–5: sampling and research design'"),
            days_before: z.number().int().describe("Days before the due date to do it: 1 = the day before"),
            estimate_min: z.number().int().describe("Minutes for this sitting"),
            energy: z.enum(["low", "medium", "high"]),
          }),
        )
        .describe("Earliest step first. Empty when the item needs no prep, or the work already listed covers it."),
    }),
  ),
});

/** At most this many steps toward one item, however big. */
const MAX_STEPS = 12;

/** Hours of work per percentage point of the grade, by kind, in a course of middling difficulty. */
const HOURS_PER_POINT: Record<string, number> = {
  project: 0.8,
  essay: 0.5,
  assignment: 0.5,
  presentation: 0.4,
  exam: 0.4,
  quiz: 0.25,
  lab: 0.3,
};

/**
 * Roughly how much prep an item deserves: hours by weight and kind, scaled by the course's
 * difficulty (in a course of difficulty 3, a 20% project built from scratch is about 17 hours, a
 * 25% midterm about 11, a 5% quiz about an hour and a half), in sittings of about one and a half
 * focus sessions, at most MAX_STEPS. A budget for the plan, not a quota.
 */
export function prepBudget(a: Pick<Assessment, "kind" | "weight">, difficulty = 3, sessionMin = 60): { minutes: number; steps: number } {
  const weight = a.weight ?? (a.kind === "exam" ? 20 : 5);
  const factor = 0.8 + 0.1 * Math.min(5, Math.max(1, difficulty));
  const minutes = Math.max(30, Math.round((weight * (HOURS_PER_POINT[a.kind] ?? 0.5) * factor * 60) / 30) * 30);
  return { minutes, steps: Math.min(MAX_STEPS, Math.max(1, Math.ceil(minutes / (Math.max(30, sessionMin) * 1.5)))) };
}

/** Work already toward an item: open tasks linked to it, finished ones, and steps still waiting. */
type Existing = { open: Pick<Task, "title" | "estimate_min" | "scheduled_for">[]; done: string[]; waiting: string[] };

function existingWork(assessmentId: number): Existing {
  const tasks = repo.list<Task>("tasks", "assessment_id = ? AND status != 'cancelled'", [assessmentId], "COALESCE(scheduled_for, '9999') ASC, id ASC");
  const waiting = db().prepare(`SELECT title FROM prep_steps WHERE assessment_id = ? AND scheduled_at IS NULL ORDER BY position, id`).all(assessmentId) as { title: string }[];
  return {
    open: tasks.filter((t) => t.status === "todo" || t.status === "in_progress"),
    done: tasks.filter((t) => t.status === "done").map((t) => t.title),
    waiting: waiting.map((s) => s.title),
  };
}

const hours = (min: number) => `${Math.round((min / 60) * 2) / 2} ${min === 60 ? "hour" : "hours"}`;

type Budget = {
  minutes: number;
  /** The steps asked for. */
  steps: number;
  /** Days left when they cap the steps asked for, with the steps the weight alone would ask (what a plan may keep). */
  days?: number;
  full?: number;
};

/**
 * The budget within the days left (today through the day before it's due, LATE_PER_DAY steps a
 * day at most): an item planned late is asked for fewer, longer sittings, never for steps no day
 * can hold. What the model sends anyway is kept to the weight's own limit, and planDates drops none.
 */
function withinDays(budget: Budget, a: Assessment, today: string): Budget {
  const due = dayOfDate(a.due_at);
  const days = due ? daysBetween(today, shift(due, -1)) + 1 : null;
  return days != null && days >= 1 && days * LATE_PER_DAY < budget.steps ? { ...budget, steps: days * LATE_PER_DAY, days, full: budget.steps } : budget;
}

function describeItem(a: Assessment, budget: Budget, existing: Existing): string {
  const bits = [`id ${a.id}`, a.kind, `“${a.title}”`, `due ${a.due_at!.replace("T", " ")}`];
  if (a.weight != null) bits.push(`${a.weight}% of the grade`);
  let line = `- ${bits.join(", ")}`;
  if (a.topics) line += `\n  Covers: ${a.topics}`;
  if (a.notes) line += `\n  Notes: ${a.notes}`;
  line += `\n  Budget: about ${hours(budget.minutes)} in all, in about ${budget.steps} ${budget.steps === 1 ? "step" : "steps"}`;
  if (budget.days)
    line += ` (only ${budget.days} ${budget.days === 1 ? "day" : "days"} left before it's due: fewer, longer sittings, at most ${LATE_PER_DAY} a day, and keep the first steps the rest builds on)`;
  const listed = [
    ...existing.open.map((t) => `“${t.title}”${t.estimate_min ? `, ${t.estimate_min} min` : ""}${t.scheduled_for ? `, on ${t.scheduled_for.slice(0, 10)}` : ""}`),
    ...existing.waiting.map((title) => `“${title}”`),
  ];
  if (listed.length) line += `\n  Already on the list (don't repeat these; they count toward the budget): ${listed.join("; ")}`;
  if (existing.done.length) line += `\n  Already done: ${existing.done.map((title) => `“${title}”`).join("; ")}`;
  return line;
}

/** Minutes of open work already scheduled on each of the next two weeks, every course and area. */
function plannedLoad(today: string): string {
  const rows = db()
    .prepare(
      `SELECT substr(scheduled_for, 1, 10) AS day, SUM(COALESCE(estimate_min, 30)) AS minutes FROM tasks
        WHERE status IN ('todo','in_progress') AND scheduled_for IS NOT NULL AND substr(scheduled_for, 1, 10) BETWEEN ? AND ?
        GROUP BY day ORDER BY day`,
    )
    .all(today, shift(today, PREP_HORIZON_DAYS)) as { day: string; minutes: number }[];
  return rows.length ? rows.map((r) => `${r.day} ${r.minutes} min`).join(", ") : "nothing yet";
}

function prepPrompt(course: Course, items: { a: Assessment; budget: Budget; existing: Existing }[], today: string): string {
  const p = getProfile();
  const label = courseTitle(course);
  return `You're planning how a student prepares for graded work in one course. Today is ${today}.
The student does deep work best in the ${p.deep_work}; their focus sessions run about ${p.session_min} minutes.${p.about ? `\nAbout them: ${p.about}` : ""}

Course: ${label}${course.difficulty ? ` (difficulty ${course.difficulty} of 5)` : ""}
<course_notes>
${course.notes ?? "(none)"}
</course_notes>

Plan the prep for each item below. Return every item's assessment_id with its steps:
- Size each plan to its budget: about that many hours in all, in about that many steps. It's a guide, not a quota: go lighter when the notes say the work is small or class time covers it. Exams and anything worth 15% or more get a real plan. Quizzes and items under 5% get one short step or none. Labs done in class need none; a take-home lab gets one short step to finish and submit it.
- Exams: spread review over the one to two weeks before, weakest or hardest topics first, then practice questions or a past test, then a light review the day before. Name the weeks, chapters or topics it covers, from the schedule in the notes.
- Assignments, essays and projects: start early, big ones three to six weeks ahead. Read the brief and outline it, then work sessions on named parts, then finish and check it against the requirements a day or two before it's due. Unless the list below shows work done, assume nothing is built or written yet.
- A step is one sitting: about their session length for review, up to two or three hours for building or writing. It starts with a verb and is specific to this course: "Draft the essay proposal outline", never just "Study".
- Work already on the list or done counts toward the budget. Never repeat it; plan what's still missing around it.
- days_before counts back from the due date (1 = the day before). Use the time that's actually left before each due date, and keep steps off days that are already full.

Work already scheduled by day, across everything: ${plannedLoad(today)}

Items:
${items.map((i) => describeItem(i.a, i.budget, i.existing)).join("\n")}`;
}

/** Titles compared loosely: case, punctuation and spacing aside. */
const sameTitle = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const running = new Set<number>();

/**
 * Asks the assistant to plan prep for a course's upcoming dated work that has no plan yet (or just
 * `assessmentIds`), saves the steps and schedules the ones that are near. The prompt carries the
 * work already listed for each item, so the plan adds to it, and a budget sized by weight and kind.
 * An item counts as planned once the assistant answered for it: with steps that are waiting or
 * scheduled, or with none because it needs none or the listed work covers it. An item it left out,
 * or whose steps were all too late to schedule, stays unplanned so University keeps offering it.
 */
export async function planCoursePrep(
  courseId: number,
  opts: { assessmentIds?: readonly number[]; now?: Date } = {},
): Promise<{ assessments: number[]; steps: number[]; tasks: number[]; left: number }> {
  const course = repo.get<Course>("courses", courseId);
  const now = opts.now ?? new Date();
  const empty = { assessments: [], steps: [], tasks: [], left: 0 };
  if (!course || running.has(courseId)) return empty;
  let items = unplannedAssessments(courseId, now);
  if (opts.assessmentIds) items = items.filter((a) => opts.assessmentIds!.includes(a.id));
  if (!items.length) return empty;

  running.add(courseId);
  try {
    const today = isoDate(now);
    const session = getProfile().session_min;
    const context = items.map((a) => ({ a, budget: withinDays(prepBudget(a, course.difficulty, session), a, today), existing: existingWork(a.id) }));
    const response = await anthropic().beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(PrepPlan) },
      messages: [{ role: "user", content: prepPrompt(course, context, today) }],
    });
    recordUsage("prep", response);
    if (response.stop_reason === "refusal") throw new Error("The assistant declined to plan this course.");
    if (response.stop_reason === "max_tokens") throw new Error("The prep plan was too long to write in one pass.");
    const plan = response.parsed_output;
    if (!plan) throw new Error("Couldn't read the prep plan.");

    const wanted = new Map(context.map((c) => [c.a.id, c]));
    const answered: number[] = [];
    const saved = new Map<number, number[]>();
    db().transaction(() => {
      const insert = db().prepare(
        `INSERT INTO prep_steps (assessment_id, position, title, days_before, estimate_min, energy) VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const p of plan.plans) {
        const item = wanted.get(p.assessment_id);
        if (!item || answered.includes(p.assessment_id)) continue;
        answered.push(p.assessment_id);
        // A big item may take more steps and start further out; a small one keeps the old limits.
        const big = item.budget.minutes >= 600;
        const limit = Math.min(MAX_STEPS, Math.max(6, (item.budget.full ?? item.budget.steps) + 2));
        // Never a second copy of work already listed for it, or of a step earlier in this plan.
        const seen = new Set([...item.existing.open.map((t) => t.title), ...item.existing.done, ...item.existing.waiting].map(sameTitle));
        const ordered = [...p.steps]
          .filter((s) => {
            const key = sameTitle(s.title);
            if (!key || seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .map((s) => ({ ...s, days_before: Math.min(big ? 42 : 28, Math.max(1, Math.round(s.days_before))) }))
          .sort((a, b) => b.days_before - a.days_before)
          .slice(0, limit);
        const ids = ordered.map(
          (s, i) => Number(insert.run(p.assessment_id, i, s.title.trim().slice(0, 160), s.days_before, Math.min(240, Math.max(10, Math.round(s.estimate_min))), s.energy).lastInsertRowid),
        );
        saved.set(p.assessment_id, ids);
      }
    })();
    const tasks = materializePrep(now, answered);

    const planned: number[] = [];
    const steps: number[] = [];
    db().transaction(() => {
      const mark = db().prepare(`UPDATE assessments SET prep_planned_at = ? WHERE id = ?`);
      for (const id of answered) {
        const ids = saved.get(id) ?? [];
        const live = ids.length
          ? (db()
              .prepare(`SELECT COUNT(*) AS n FROM prep_steps WHERE id IN (${ids.map(() => "?").join(", ")}) AND (scheduled_at IS NULL OR task_id IS NOT NULL)`)
              .get(...ids) as { n: number }).n
          : 0;
        if (ids.length && !live) {
          // Every step was too late to schedule: take them back and leave the item unplanned.
          db().prepare(`DELETE FROM prep_steps WHERE id IN (${ids.map(() => "?").join(", ")})`).run(...ids);
          continue;
        }
        mark.run(sqlNow(), id);
        planned.push(id);
        steps.push(...ids);
      }
    }).immediate(); // reads, then writes (see reconcilePrep)
    const label = course.code ?? course.name;
    repo.logActivity({ kind: "prep_planned", summary: `${label}: ${steps.length} prep steps for ${planned.length} items, ${tasks.length} scheduled now` });
    return { assessments: planned, steps, tasks, left: items.length - planned.length };
  } finally {
    running.delete(courseId);
  }
}

/** Why planning failed, as a sentence for the UI (§6.7): what happened and what to do. */
export function prepErrorSentence(e: unknown): string {
  // The person stopped the turn running plan_prep (model.ts underStop): nothing went wrong.
  if (e instanceof Anthropic.APIUserAbortError) return STOPPED_SENTENCE;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return "The API key was rejected. Check it in Settings under Assistant.";
  if (e instanceof Anthropic.RateLimitError) return "The assistant is busy right now. Try again in a minute.";
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach the assistant. Check your connection and try again.";
  if (e instanceof Anthropic.APIError && (e.status === 529 || /overloaded/i.test(e.message))) return "The assistant is busy right now. Try again in a few minutes.";
  return "Couldn't plan prep. Try again.";
}

/** One course's planning run. `left`: items sent that still have no plan (left out of the answer). */
export type PrepRun = { course_id: number; steps: number; tasks: number; left?: number; error?: string };

/**
 * Plans every course that has unplanned upcoming work, one after another. A Stop ends the run at
 * the course it reached: every later request would end the same way before it was sent.
 */
export async function planAllPrep(now = new Date()): Promise<PrepRun[]> {
  const courses = [...new Set(unplannedAssessments(undefined, now).map((a) => a.course_id))];
  const out: PrepRun[] = [];
  for (const id of courses) {
    try {
      const r = await planCoursePrep(id, { now });
      out.push({ course_id: id, steps: r.steps.length, tasks: r.tasks.length, left: r.left });
    } catch (e) {
      const stopped = e instanceof Anthropic.APIUserAbortError;
      if (!stopped) console.error("[prep]", e);
      out.push({ course_id: id, steps: 0, tasks: 0, error: prepErrorSentence(e) });
      if (stopped) break;
    }
  }
  return out;
}

