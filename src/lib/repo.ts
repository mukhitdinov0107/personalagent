import { db } from "./db";
import { habitDay } from "./habits";
import { reconcilePrep } from "./prep";
import { getProfile } from "./profile";
import { nextTaskDates, seriesOf, validateRecurrence, type Series } from "./recurrence";
import { tidyImports } from "./syllabus-rules";
import { addDays, isoDate, parseDate } from "./time";
import { isWorkoutTask, WORKOUT_KINDS, WORKOUT_WORDS } from "./workout";
import type {
  Activity,
  Assessment,
  CalendarEvent,
  ChatMessage,
  Course,
  Goal,
  Memory,
  PendingAction,
  Plan,
  PlanBlock,
  Project,
  Task,
} from "./types";

/** Writable columns per table. Anything else in an input object is ignored. */
export const COLUMNS = {
  goals: ["title", "description", "area", "priority", "target_date", "progress", "status", "parent_id"],
  projects: ["name", "kind", "description", "status", "priority", "goal_id", "current_focus", "next_action", "notes"],
  courses: ["code", "name", "professor", "schedule", "location", "difficulty", "target_grade", "notes", "project_id", "section"],
  assessments: ["course_id", "kind", "title", "due_at", "weight", "grade", "topics", "status", "notes", "due_window"],
  tasks: [
    "title", "description", "project_id", "goal_id", "course_id", "assessment_id", "category", "priority",
    "deadline", "scheduled_for", "estimate_min", "difficulty", "energy", "status", "depends_on", "recurrence",
    "ai_notes", "reschedule_count", "started_at", "completed_at",
  ],
  events: ["title", "start_at", "end_at", "location", "kind", "notes", "course_id"],
  memories: ["type", "content", "importance", "source", "last_confirmed", "project_id", "course_id"],
  habits: ["name", "cadence", "target_per_week", "goal_id", "active"],
  calendar_sources: ["name", "url"],
  metrics: ["project_id", "name", "value", "date", "note"],
  experiments: ["project_id", "hypothesis", "kind", "channel", "metric", "status", "result", "learning", "started_at", "ended_at"],
  content_items: ["title", "hook", "topic", "script", "platform", "status", "publish_date", "url", "views", "likes", "comments", "notes", "project_id"],
  skills: ["name", "area", "level", "target_level", "notes", "project_id"],
  resources: ["title", "url", "kind", "status", "skill_id", "project_id", "notes"],
  workouts: ["date", "kind", "title", "duration_min", "intensity", "exercises", "notes"],
  body_metrics: ["date", "weight", "body_fat", "waist", "chest", "arms", "notes"],
  nutrition_logs: ["date", "calories", "protein", "water_l", "notes"],
} as const;

export type Table = keyof typeof COLUMNS;
export const TABLES = Object.keys(COLUMNS) as Table[];
const HAS_UPDATED_AT: Table[] = ["goals", "projects", "tasks", "content_items"];

type Row = Record<string, unknown>;

// ---------- Dates ----------
// Every reader parses these as dates (ranking, prep, the calendar, nudges), so a write that would
// put "next week" or "2026-13-01" in one is refused with a sentence: the data API answers 400 with
// it, and the assistant's tool call gets it back as its error.

/** Columns that hold a day or a date and time. */
const DATE_COLUMNS: Partial<Record<Table, readonly string[]>> = {
  goals: ["target_date"],
  assessments: ["due_at"],
  tasks: ["deadline", "scheduled_for", "started_at", "completed_at"],
  events: ["start_at", "end_at"],
  memories: ["last_confirmed"],
  metrics: ["date"],
  experiments: ["started_at", "ended_at"],
  content_items: ["publish_date"],
  workouts: ["date"],
  body_metrics: ["date"],
  nutrition_logs: ["date"],
};

/**
 * A day ("2026-10-14") or a date and time ("2026-10-14T09:30"), with optional seconds, fraction and
 * zone (an ISO instant) or SQLite's "2026-10-14 09:30:00"; the day and time must exist.
 */
export function isDateValue(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(value);
  if (!m) return false;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map((x) => Number(x ?? 0));
  const day = new Date(y, mo - 1, d);
  return day.getFullYear() === y && day.getMonth() === mo - 1 && day.getDate() === d && h < 24 && mi < 60 && s < 60;
}

/** A provisional date's range, "2026-10-19/2026-10-23": two real days, in order. */
const isDayRange = (value: unknown) => {
  const m = typeof value === "string" ? /^(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/.exec(value) : null;
  return !!m && isDateValue(m[1]) && isDateValue(m[2]) && m[1] <= m[2];
};

/**
 * Throws a plain sentence when `input` would put something that isn't a date in a date column of
 * `table`. Null and "" clear the column and are fine.
 */
export function checkDates(table: Table, input: Row): void {
  for (const c of DATE_COLUMNS[table] ?? []) {
    const v = input[c];
    if (v === undefined || v === null || v === "" || isDateValue(v)) continue;
    throw new Error(`${c} must be a date like 2026-10-14 or 2026-10-14T09:30, not ${JSON.stringify(v)}.`);
  }
  if (table === "assessments") {
    const w = input.due_window;
    if (w !== undefined && w !== null && w !== "" && !isDayRange(w))
      throw new Error(`due_window must be two dates like 2026-10-19/2026-10-23, not ${JSON.stringify(w)}.`);
  }
}

function pick(table: Table, input: Row): Row {
  checkDates(table, input);
  const out: Row = {};
  for (const c of COLUMNS[table] as readonly string[]) {
    if (c in input && input[c] !== undefined) {
      const v = input[c];
      out[c] = v === "" ? null : typeof v === "boolean" ? (v ? 1 : 0) : v;
    }
  }
  return out;
}

/**
 * Minutes spent on a finished task (§8.3), read with every task row: the focus time logged on it,
 * else the minutes its completion reported ("took 40 min"). Null when no time was tracked (an
 * estimate is not time spent) and for open and cancelled tasks; the CASE keeps the subqueries off
 * open rows, and idx_focus_task / idx_activity_task keep them to an index lookup.
 */
const MINUTES_SPENT = `CASE WHEN status = 'done' THEN COALESCE(
    (SELECT NULLIF(SUM(f.minutes), 0) FROM focus_sessions f WHERE f.task_id = tasks.id),
    (SELECT a.minutes FROM activity a WHERE a.task_id = tasks.id AND a.kind = 'task_completed' ORDER BY a.id DESC LIMIT 1)
  ) END AS minutes_spent`;

export function list<T>(table: Table, where = "1=1", params: unknown[] = [], order = "id DESC"): T[] {
  const columns = table === "tasks" ? `*, ${MINUTES_SPENT}` : "*";
  return db().prepare(`SELECT ${columns} FROM ${table} WHERE ${where} ORDER BY ${order}`).all(...params) as T[];
}

export function get<T>(table: Table, id: number): T | undefined {
  return db().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as T | undefined;
}

export function insert<T>(table: Table, input: Row): T {
  // On a new row a null is the same as leaving the column out, except that a NOT NULL column then
  // takes its default (a skill's level 0, a habit's 7 a week) instead of failing the insert.
  const data = Object.fromEntries(Object.entries(pick(table, input)).filter(([, v]) => v !== null));
  const keys = Object.keys(data);
  if (keys.length === 0) throw new Error(`No valid fields for ${table}`);
  const info = db()
    .prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`)
    .run(...keys.map((k) => data[k]));
  return get<T>(table, Number(info.lastInsertRowid))!;
}

export function update<T>(table: Table, id: number, input: Row): T | undefined {
  const data = pick(table, input);
  const keys = Object.keys(data);
  if (keys.length) {
    const sets = keys.map((k) => `${k} = ?`);
    if (HAS_UPDATED_AT.includes(table)) sets.push("updated_at = datetime('now')");
    db().prepare(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = ?`).run(...keys.map((k) => data[k]), id);
  }
  return get<T>(table, id);
}

/** Records whose activity rows describe them (a workout's minutes, a finished resource): the rows go when they do. */
const OWNS_ACTIVITY: readonly Table[] = ["workouts", "resources"];

export function remove(table: Table, id: number): boolean {
  const removed = db().prepare(`DELETE FROM ${table} WHERE id = ?`).run(id).changes > 0;
  if (removed && OWNS_ACTIVITY.includes(table)) db().prepare(`DELETE FROM activity WHERE ref_table = ? AND ref_id = ?`).run(table, id);
  return removed;
}

// ---------- Domain helpers ----------

/**
 * Adds an activity row, now or at `at` (any shape SQLite reads: ISO instants or "YYYY-MM-DD
 * HH:MM:SS" UTC). `minutes` is tracked time only; `ref_table`/`ref_id` name the record it is about.
 * Returns the row's id.
 */
export function logActivity(a: Partial<Activity> & { kind: string; summary: string }, at?: string | null): number {
  const info = db()
    .prepare(
      `INSERT INTO activity (kind, summary, task_id, project_id, minutes, estimate_min, ref_table, ref_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(datetime(?), datetime('now')))`,
    )
    .run(a.kind, a.summary, a.task_id ?? null, a.project_id ?? null, a.minutes ?? null, a.estimate_min ?? null, a.ref_table ?? null, a.ref_id ?? null, at ?? null);
  return Number(info.lastInsertRowid);
}

export function recentActivity(days = 7, limit = 200): Activity[] {
  return db()
    .prepare(`SELECT * FROM activity WHERE created_at >= datetime('now', ?) ORDER BY id DESC LIMIT ?`)
    .all(`-${days} days`, limit) as Activity[];
}

/**
 * A copy of the input with its repeat rule in canonical form ("every monday" is stored as
 * "weekly:mon"); throws a sentence for a rule that can't be read.
 */
function withRule(input: Row): Row {
  if (input.recurrence === undefined) return { ...input };
  const checked = validateRecurrence(input.recurrence);
  if ("error" in checked) throw new Error(checked.error);
  return { ...input, recurrence: checked.rule };
}

/** Stores a repeating task's rhythm and the date it stands for. Leaves updated_at alone, so a new copy still reads as untouched. */
function setSeries(id: number, s: Series) {
  db()
    .prepare(`UPDATE tasks SET recurrence_anchor = ?, recurrence_due_offset = ?, recurrence_slot = ? WHERE id = ?`)
    .run(s.recurrence_anchor, s.recurrence_due_offset, s.recurrence_slot, id);
}

const NO_SERIES: Series = { recurrence_anchor: null, recurrence_due_offset: null, recurrence_slot: null };

/**
 * Repeat from here: a repeating task moved by hand (a new Do on day or deadline) makes its dates the
 * series' rhythm, so its next copies follow the new weekday, day of the month or deadline distance.
 */
export function restartSeries(id: number): Task | undefined {
  const t = get<Task>("tasks", id);
  if (t?.recurrence) setSeries(id, seriesOf(t));
  return t && get<Task>("tasks", id);
}

/**
 * Adds a task. A repeating one starts its rhythm from its dates (or carries the series it was
 * spawned in); `spawnedFrom` links a next occurrence to the one whose completion created it.
 */
export function createTask(input: Row, opts: { spawnedFrom?: number; series?: Series } = {}): Task {
  const t = insert<Task>("tasks", withRule(input));
  if (t.recurrence) setSeries(t.id, opts.series ?? seriesOf(t));
  logActivity({
    kind: "task_created",
    summary: t.title,
    task_id: t.id,
    project_id: t.project_id,
    ...(opts.spawnedFrom ? { ref_table: "tasks", ref_id: opts.spawnedFrom } : {}),
  });
  return t.recurrence ? get<Task>("tasks", t.id)! : t;
}

/** Deletes the newest activity row of a kind for a task (an Undo takes its log entry back too). */
function dropLatestActivity(taskId: number, kind: string) {
  db()
    .prepare(`DELETE FROM activity WHERE id = (SELECT id FROM activity WHERE task_id = ? AND kind = ? ORDER BY id DESC LIMIT 1)`)
    .run(taskId, kind);
}

/** The local calendar day of a stored date, so dates compare as days ("2026-10-15" and "2026-10-15T17:00" are one day). */
function dayOf(s: unknown): string | null {
  if (s == null || s === "") return null;
  const d = parseDate(String(s));
  return d ? isoDate(d) : null;
}

const minutesOf = (hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + (m || 0);
};
const heldOf = (json: string | null): Record<string, PlanBlock[]> => {
  try {
    return json ? (JSON.parse(json) as Record<string, PlanBlock[]>) : {};
  } catch {
    return {};
  }
};

/**
 * Takes a task's blocks off today's plan: a task moved to a later day no longer holds time today, so
 * neither the Now block nor the day spine shows it in the old slot. The plan keeps them aside
 * (held_blocks), so moving the task back today (Undo) returns its slot; a new plan drops them.
 */
function holdPlanSlot(taskId: number, today = isoDate(new Date())) {
  const row = db().prepare(`SELECT blocks, held_blocks FROM plans WHERE date = ?`).get(today) as { blocks: string; held_blocks: string | null } | undefined;
  if (!row) return;
  const blocks = JSON.parse(row.blocks) as PlanBlock[];
  const mine = blocks.filter((b) => b.task_id === taskId);
  if (!mine.length) return;
  const held = { ...heldOf(row.held_blocks), [taskId]: mine };
  db()
    .prepare(`UPDATE plans SET blocks = ?, held_blocks = ? WHERE date = ?`)
    .run(JSON.stringify(blocks.filter((b) => b.task_id !== taskId)), JSON.stringify(held), today);
}

/** Puts a task's held blocks back in today's plan, each before the first block that starts later. */
function returnPlanSlot(taskId: number, today = isoDate(new Date())) {
  const row = db().prepare(`SELECT blocks, held_blocks FROM plans WHERE date = ?`).get(today) as { blocks: string; held_blocks: string | null } | undefined;
  const held = heldOf(row?.held_blocks ?? null);
  const mine = held[taskId];
  if (!row || !mine?.length) return;
  delete held[taskId];
  const blocks = (JSON.parse(row.blocks) as PlanBlock[]).filter((b) => b.task_id !== taskId);
  for (const b of mine) {
    const at = blocks.findIndex((x) => minutesOf(x.start) > minutesOf(b.start));
    blocks.splice(at < 0 ? blocks.length : at, 0, b);
  }
  db()
    .prepare(`UPDATE plans SET blocks = ?, held_blocks = ? WHERE date = ?`)
    .run(JSON.stringify(blocks), Object.keys(held).length ? JSON.stringify(held) : null, today);
}

/**
 * Who asked for a change. The assistant moving a date while planning (a recovery day, a re-plan) is
 * a planned change, logged as task_rescheduled; only the person's own moves count as deferrals.
 */
export type ChangeOrigin = "user" | "assistant";

/**
 * Update a task; moving its deadline or Do on day to a later day counts as a deferral
 * (procrastination signal) unless the assistant planned it. The activity log follows every Undo:
 * reopening a done task takes its completion back (and a repeating task's untouched next copy;
 * cancelling it takes only the completion, so the series goes on), putting the completion back (an explicit completed_at) logs it again at that time, and lowering
 * reschedule_count (Undo of Not today, Reschedule, Review today) takes the deferral back. A task
 * moved back to today gets back the plan slot its move took.
 */
export function updateTask(id: number, input: Row, opts: { origin?: ChangeOrigin } = {}): Task | undefined {
  const before = get<Task>("tasks", id);
  if (!before) return undefined;
  // Before anything is logged: a date that isn't one ("2026-13-01" reads as a later day) is no deferral.
  checkDates("tasks", input);
  const patch = withRule(input);
  if (patch.depends_on != null) assertNoDependencyLoop(id, Number(patch.depends_on));
  // Days, not strings: giving a due day a time ("2026-10-15" to "2026-10-15T17:00") moves nothing later.
  const later = (field: "deadline" | "scheduled_for") => {
    const next = dayOf(patch[field]);
    const prev = dayOf(before[field]);
    return next != null && prev != null && next > prev;
  };
  const moved = later("deadline") || later("scheduled_for");
  if (moved && opts.origin === "assistant") {
    logActivity({ kind: "task_rescheduled", summary: before.title, task_id: id, project_id: before.project_id });
  } else if (moved) {
    patch.reschedule_count = before.reschedule_count + 1;
    logActivity({ kind: "task_deferred", summary: before.title, task_id: id, project_id: before.project_id });
  } else if (patch.reschedule_count != null && Number(patch.reschedule_count) < before.reschedule_count) {
    dropLatestActivity(id, "task_deferred");
  }
  if (patch.priority !== undefined && Number(patch.priority) !== before.priority) {
    logActivity({ kind: "priority_changed", summary: `${before.title}: P${before.priority} to P${patch.priority}`, task_id: id, project_id: before.project_id });
  }
  // A caller may name the start (focus gives the session's own start, so its Undo can tell it began the task).
  if (patch.status === "in_progress" && !before.started_at) patch.started_at = patch.started_at ?? new Date().toISOString();
  const completing = patch.status === "done" && before.status !== "done";
  const undoing = before.status === "done" && patch.status != null && patch.status !== "done";
  // Reopening (to do or in progress) takes the occurrence back, and with it the next copy its
  // completion made. Cancelling a finished task only takes the completion back: the series goes on.
  const reopening = undoing && (patch.status === "todo" || patch.status === "in_progress");
  // An explicit completed_at puts a completion back (Undo of a reopen): it keeps that time.
  const restoring = completing && patch.completed_at != null;
  if (completing && !restoring) patch.completed_at = new Date().toISOString();
  const after = update<Task>("tasks", id, patch);
  if (!after) return after;
  if (undoing) dropLatestActivity(id, "task_completed");
  if (reopening) dropSpawnedCopy(before);
  if (completing) {
    // Tracked time is time measured (focus) or reported (minutes_spent); focus time already logged
    // isn't counted twice. Without either, the estimate rides along as estimate_min, never as minutes.
    const tracked = (db().prepare(`SELECT COALESCE(SUM(minutes),0) AS m FROM focus_sessions WHERE task_id = ?`).get(id) as { m: number }).m;
    const reported = typeof input.minutes_spent === "number" ? input.minutes_spent : null;
    const untracked = reported == null && tracked === 0;
    const entry = {
      kind: "task_completed",
      summary: after.title,
      task_id: id,
      project_id: after.project_id,
      minutes: reported ?? (tracked > 0 ? 0 : null),
      estimate_min: untracked ? after.estimate_min : null,
    };
    logActivity(entry, restoring ? String(patch.completed_at) : null);
    // One next occurrence per completion: none while the copy an earlier completion made still exists
    // (reopened, then finished again), and one again when reopening took it back (Undo of a reopen).
    if (after.recurrence && !spawnedCopy(after)) spawnNextOccurrence(after);
  }
  // The rhythm restarts when the rule changes or the dates change shape (a first date, a deadline
  // added or cleared); moving a date the task already had moves only this occurrence (its slot
  // stays), until Repeat from here (restartSeries) makes the new dates the rhythm.
  const shape = (t: Pick<Task, "scheduled_for" | "deadline">) => `${t.scheduled_for != null}:${t.deadline != null}`;
  if (after.recurrence !== before.recurrence || (after.recurrence && shape(after) !== shape(before))) {
    setSeries(id, after.recurrence ? seriesOf(after) : NO_SERIES);
  }
  const today = isoDate(new Date());
  const day = dayOf(after.scheduled_for);
  if (day && day > today && patch.scheduled_for !== undefined) holdPlanSlot(id, today);
  else if ((!day || day <= today) && (dayOf(before.scheduled_for) ?? "") > today) returnPlanSlot(id, today);
  return get<Task>("tasks", id);
}

/**
 * A task can't wait on itself, directly or through a chain ("Blocked by" in the Inspector walks the
 * same way): such a loop would block every task in it for good. Throws a sentence the caller shows.
 */
function assertNoDependencyLoop(id: number, dependsOn: number) {
  if (dependsOn === id) throw new Error("A task can't wait on itself.");
  const next = db().prepare(`SELECT depends_on FROM tasks WHERE id = ?`);
  const seen = new Set<number>();
  for (let cur: number | null = dependsOn; cur != null && !seen.has(cur); cur = (next.get(cur) as { depends_on: number | null } | undefined)?.depends_on ?? null) {
    if (cur === id) throw new Error("These tasks would wait on each other. Pick a task that doesn't wait on this one.");
    seen.add(cur);
  }
}

/**
 * Recurring tasks: completing one creates the next occurrence, on the series' rhythm, measured from
 * the app's day for the profile's hours (lib/recurrence.ts nextTaskDates).
 */
function spawnNextOccurrence(t: Task) {
  const next = nextTaskDates(t.recurrence!, t, new Date(), getProfile());
  if (!next) return;
  const { recurrence_anchor, recurrence_due_offset, recurrence_slot, ...dates } = next;
  const copy: Row = {};
  for (const k of ["title", "description", "project_id", "goal_id", "course_id", "category", "priority", "estimate_min", "difficulty", "energy", "recurrence", "ai_notes"] as const) copy[k] = t[k];
  createTask({ ...copy, ...dates, status: "todo" }, { spawnedFrom: t.id, series: { recurrence_anchor, recurrence_due_offset, recurrence_slot } });
}

/**
 * The next occurrence a repeating task's completion created: the task whose "created" entry links
 * back to it. Copies made before that link (and the series fields) existed: same title and rule,
 * no series anchor, created since the completion.
 */
export function spawnedCopy(parent: Pick<Task, "id" | "title" | "recurrence" | "completed_at">): Task | undefined {
  const linked = db()
    .prepare(
      `SELECT t.* FROM activity a JOIN tasks t ON t.id = a.task_id
       WHERE a.kind = 'task_created' AND a.ref_table = 'tasks' AND a.ref_id = ? ORDER BY t.id DESC LIMIT 1`,
    )
    .get(parent.id) as Task | undefined;
  if (linked || !parent.recurrence || !parent.completed_at) return linked;
  return db()
    .prepare(
      `SELECT t.* FROM tasks t
       WHERE t.id > ? AND t.title = ? AND t.recurrence = ? AND t.recurrence_anchor IS NULL
         AND datetime(t.created_at) >= datetime(?, '-5 seconds')
         AND NOT EXISTS (SELECT 1 FROM activity a WHERE a.task_id = t.id AND a.kind = 'task_created' AND a.ref_table = 'tasks')
       ORDER BY t.id ASC LIMIT 1`,
    )
    .get(parent.id, parent.title, parent.recurrence, parent.completed_at) as Task | undefined;
}

/** A copy nobody has started, edited, moved or tracked time on yet. */
function untouched(t: Task): boolean {
  if (t.status !== "todo" || t.started_at || t.reschedule_count > 0 || t.updated_at !== t.created_at) return false;
  return !db().prepare(`SELECT 1 FROM focus_sessions WHERE task_id = ? LIMIT 1`).get(t.id);
}

/**
 * Reopening a finished repeating task takes back the next occurrence its completion created, while
 * that copy is untouched, with its "created" entry, so the copy leaves no trace. Returns its id.
 */
export function dropSpawnedCopy(parent: Pick<Task, "id" | "title" | "recurrence" | "completed_at">): number | null {
  const copy = spawnedCopy(parent);
  if (!copy || !untouched(copy)) return null;
  db().transaction(() => {
    db().prepare(`DELETE FROM activity WHERE task_id = ? AND kind = 'task_created'`).run(copy.id);
    db().prepare(`DELETE FROM tasks WHERE id = ?`).run(copy.id);
  })();
  return copy.id;
}

/** Habit names that a logged workout satisfies: the training words lib/workout.ts reads task titles by. */
const WORKOUT_HABIT = WORKOUT_WORDS;

/**
 * The active habits a workout counts toward: habits linked to an active health goal (the goal a
 * workout serves). When several are, the ones whose name is about training ("Gym", "Run 3×"); a
 * lone linked habit counts whatever its name. The habit list marks the same ones `training`
 * (lib/habits), so ticking one offers to log the workout and quiets the workout gap.
 */
export function workoutHabits(): { id: number; name: string }[] {
  const linked = db()
    .prepare(
      `SELECT h.id, h.name FROM habits h JOIN goals g ON g.id = h.goal_id
       WHERE h.active = 1 AND g.area = 'health' AND g.status = 'active' ORDER BY h.id`,
    )
    .all() as { id: number; name: string }[];
  const named = linked.filter((h) => WORKOUT_HABIT.test(h.name));
  return named.length ? named : linked.length === 1 ? linked : [];
}

/**
 * The open task a workout on `date` stands for, by the rule the workout gap reads (lib/workout.ts
 * isWorkoutTask, with the active projects and goals): a task on a gym or workout plan block that
 * day, else a workout task scheduled for that day, else one due that day. "Run payroll" or "Train
 * new hire" is never offered. The client offers to complete it.
 */
function workoutTask(date: string): { id: number; title: string } | null {
  const links = {
    projects: db().prepare(`SELECT id, kind, goal_id FROM projects WHERE status = 'active'`).all() as { id: number; kind: string | null; goal_id: number | null }[],
    goals: db().prepare(`SELECT id, area FROM goals WHERE status = 'active'`).all() as { id: number; area: string | null }[],
  };
  const open = (t: Task | undefined): t is Task => !!t && (t.status === "todo" || t.status === "in_progress");
  for (const b of getPlan(date)?.blocks ?? []) {
    if (b.task_id == null) continue;
    const t = get<Task>("tasks", b.task_id);
    if (open(t) && (WORKOUT_KINDS.has((b.kind ?? "").toLowerCase()) || isWorkoutTask(t, links))) return { id: t.id, title: t.title };
  }
  const onDay = db()
    .prepare(
      `SELECT * FROM tasks WHERE status IN ('todo','in_progress')
         AND (substr(scheduled_for, 1, 10) = ? OR (substr(deadline, 1, 10) = ? AND (scheduled_for IS NULL OR substr(scheduled_for, 1, 10) <= ?)))
       ORDER BY CASE WHEN substr(scheduled_for, 1, 10) = ? THEN 0 ELSE 1 END, id`,
    )
    .all(date, date, date, date) as Task[];
  const t = onDay.find((x) => isWorkoutTask(x, links));
  return t ? { id: t.id, title: t.title } : null;
}

/** Fitness logs dated by the day they belong to (lib/habits habitDay) when they name none. */
const DAY_DATED = new Set<Table>(["workouts", "body_metrics", "nutrition_logs"]);

/**
 * Generic create used by the REST API, with side effects that keep the activity log honest. A
 * workout also checks off the training habits on its date and comes back with `habits_logged` (the
 * habits it checked, {id, name}) and `also_complete` (the open task it stands for, {id, title} or null).
 */
export function createEntity(table: Table, input: Row): unknown {
  if (table === "tasks") return createTask(input);
  // A workout given no day is the habit day's (lib/habits habitDay), so a session logged at 01:30,
  // before the day rolls over, checks off the evening it belongs to, as a habit check-in does. A
  // weigh-in or a meal log given no day is the habit day's too, as Fitness and the assistant date them.
  if (DAY_DATED.has(table) && (input.date == null || input.date === "")) input = { ...input, date: habitDay() };
  const row = insert<Record<string, unknown>>(table, input);
  if (table === "resources" && row.status === "done") logResourceDone(row);
  if (table === "workouts") {
    logActivity(workoutEntry(row), workoutAt(row.date));
    const date = String(row.date ?? "").slice(0, 10);
    const habits = date ? workoutHabits() : [];
    const log = db().prepare(`INSERT OR IGNORE INTO habit_logs (habit_id, date) VALUES (?, ?)`);
    const logged = habits.filter((h) => log.run(h.id, date).changes > 0);
    return { ...row, habits_logged: logged, also_complete: date ? workoutTask(date) : null };
  }
  return row;
}

/** Generic update used by the REST API (see createEntity). */
export function updateEntity(table: Table, id: number, input: Row): unknown {
  if (table === "tasks") return updateTask(id, input);
  // Once per database, before a date moves under them: old syllabus rules that only copied an item's
  // date go, and past items an old import marked done reopen, before the person's own Done (syllabus-rules).
  if (table === "assessments") tidyImports();
  const before = get<Record<string, unknown>>(table, id);
  // A due date someone sets is no longer the syllabus's provisional day inside a range.
  if (table === "assessments" && before && "due_at" in input && !("due_window" in input) && input.due_at !== before.due_at) input = { ...input, due_window: null };
  const after = update<Record<string, unknown>>(table, id, input);
  if (table === "resources" && after && before) resourceMoved(before, after);
  if (table === "workouts" && after && before) workoutChanged(before, after);
  // Prep follows its item: a new due date moves it, done or graded retires it (prep.ts).
  if (table === "assessments" && after) reconcilePrep(before as unknown as Assessment, after as unknown as Assessment);
  return after;
}

// ---------- Activity that follows its record ----------

type Entity = Record<string, unknown>;

function logResourceDone(r: Entity) {
  logActivity({ kind: "resource_done", summary: String(r.title), project_id: (r.project_id as number) ?? null, ref_table: "resources", ref_id: Number(r.id) });
}

/**
 * A resource counts as finished once, however often it moves: Done logs it, leaving Done (the Undo
 * toast, or a move back to Active) takes that entry back.
 */
export function resourceMoved(before: Entity, after: Entity) {
  if (after.status === "done" && before.status !== "done") logResourceDone(after);
  else if (before.status === "done" && after.status !== "done") {
    const taken = db().prepare(`DELETE FROM activity WHERE kind = 'resource_done' AND ref_table = 'resources' AND ref_id = ?`).run(after.id).changes;
    // Finished before entries named their resource: its newest entry by title.
    if (!taken)
      db()
        .prepare(`DELETE FROM activity WHERE id = (SELECT id FROM activity WHERE kind = 'resource_done' AND ref_id IS NULL AND summary = ? ORDER BY id DESC LIMIT 1)`)
        .run(String(before.title));
  }
}

const workoutEntry = (w: Entity) => ({
  kind: "workout",
  summary: `${w.title ?? w.kind} workout`,
  minutes: (w.duration_min as number) ?? null,
  ref_table: "workouts",
  ref_id: Number(w.id),
});

/** A workout's activity is dated by the workout: now for today's, local noon of its day for a backfill. */
function workoutAt(date: unknown): string | null {
  const day = dayOf(date);
  if (!day || day === isoDate(new Date())) return null;
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12).toISOString();
}

/** An edited workout's activity follows it: its minutes, title and day (Review reads all three). */
function workoutChanged(before: Entity, after: Entity) {
  const e = workoutEntry(after);
  const at = dayOf(after.date) !== dayOf(before.date) ? (workoutAt(after.date) ?? new Date().toISOString()) : null;
  db()
    .prepare(`UPDATE activity SET summary = ?, minutes = ?, created_at = COALESCE(datetime(?), created_at) WHERE kind = 'workout' AND ref_table = 'workouts' AND ref_id = ?`)
    .run(e.summary, e.minutes, at, e.ref_id);
}

/**
 * Not today: moves an open task to `days` from today, as a deferral. A task already set for that day
 * or later keeps its date and its count: Not today never pulls a task forward. Its blocks leave
 * today's plan, and come back if the move is undone (updateTask).
 */
export function deferTask(id: number, days = 1, now = new Date()): Task | undefined {
  const t = get<Task>("tasks", id);
  if (!t) return undefined;
  const today = isoDate(now);
  const target = isoDate(addDays(now, days));
  const current = dayOf(t.scheduled_for);
  if (current && current >= target) return t;
  // reschedule_count increments even when the task had no scheduled date yet
  db().prepare(`UPDATE tasks SET scheduled_for = ?, reschedule_count = reschedule_count + 1, updated_at = datetime('now') WHERE id = ?`).run(target, id);
  logActivity({ kind: "task_deferred", summary: t.title, task_id: id, project_id: t.project_id });
  if (days >= 1) holdPlanSlot(id, today);
  return get<Task>("tasks", id);
}

export function openTasks(): Task[] {
  return list<Task>("tasks", "status IN ('todo','in_progress')", [], "id ASC");
}

export function getPlan(date: string): Plan | undefined {
  const row = db().prepare(`SELECT * FROM plans WHERE date = ?`).get(date) as
    | (Omit<Plan, "blocks"> & { blocks: string; held_blocks?: string | null })
    | undefined;
  if (!row) return undefined;
  // Blocks held aside for moved tasks (holdPlanSlot) are bookkeeping, not part of the plan.
  delete row.held_blocks;
  return { ...row, blocks: JSON.parse(row.blocks) as PlanBlock[] };
}

export function savePlan(date: string, blocks: PlanBlock[], summary?: string | null): Plan {
  db()
    .prepare(
      `INSERT INTO plans (date, blocks, summary) VALUES (?, ?, ?)
       ON CONFLICT(date) DO UPDATE SET blocks = excluded.blocks, summary = excluded.summary, held_blocks = NULL, created_at = datetime('now')`,
    )
    .run(date, JSON.stringify(blocks), summary ?? null);
  logActivity({ kind: "plan", summary: `Plan for ${date} (${blocks.length} blocks)` });
  return getPlan(date)!;
}

export function eventsBetween(fromIso: string, toIso: string): CalendarEvent[] {
  return list<CalendarEvent>("events", "start_at >= ? AND start_at < ?", [fromIso, toIso], "start_at ASC");
}

// ---------- Chat + pending actions ----------

export function chatHistory(limit = 40): ChatMessage[] {
  const rows = db().prepare(`SELECT * FROM chat_messages ORDER BY id DESC LIMIT ?`).all(limit) as ChatMessage[];
  return rows.reverse();
}

export function addChatMessage(role: "user" | "assistant", content: string, actions?: unknown) {
  db()
    .prepare(`INSERT INTO chat_messages (role, content, actions) VALUES (?, ?, ?)`)
    .run(role, content, actions ? JSON.stringify(actions) : null);
}

export function clearChat() {
  db().prepare(`DELETE FROM chat_messages`).run();
}

export function createPendingAction(tool: string, input: unknown, description: string): PendingAction {
  const info = db()
    .prepare(`INSERT INTO pending_actions (tool, input, description) VALUES (?, ?, ?)`)
    .run(tool, JSON.stringify(input), description);
  return db().prepare(`SELECT * FROM pending_actions WHERE id = ?`).get(info.lastInsertRowid) as PendingAction;
}

export function pendingActions(): PendingAction[] {
  return db().prepare(`SELECT * FROM pending_actions WHERE status = 'pending' ORDER BY id ASC`).all() as PendingAction[];
}

export function getPendingAction(id: number): PendingAction | undefined {
  return db().prepare(`SELECT * FROM pending_actions WHERE id = ?`).get(id) as PendingAction | undefined;
}

/** A decision on a queued change; "failed" is an approved one whose tool failed as it ran. */
export function setPendingStatus(id: number, status: "approved" | "rejected" | "failed") {
  db().prepare(`UPDATE pending_actions SET status = ? WHERE id = ?`).run(status, id);
}

// ---------- Settings ----------

export function getSetting(key: string): string | undefined {
  return (db().prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as { value: string } | undefined)?.value;
}

export function setSetting(key: string, value: string) {
  db()
    .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(key, value);
}

// Re-export row types for convenience
export type { Goal, Project, Course, Assessment, Task, Memory, CalendarEvent };

