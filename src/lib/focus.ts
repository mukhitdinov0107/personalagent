import { db } from "./db";
import { get, logActivity, spawnedCopy, updateTask } from "./repo";
import type { FocusSession, Task } from "./types";

/**
 * The most a session counts (minutes). A timer left running (overnight, a closed laptop) would
 * otherwise log its whole run, so a session counts at most twice its plan (at least the plan plus
 * half an hour), and no more than 3 hours unless the plan itself was longer. Sessions without a
 * plan count up to 3 hours.
 */
export function focusCap(plannedMin: number | null | undefined): number {
  if (!plannedMin || plannedMin <= 0) return 180;
  return Math.min(Math.max(plannedMin * 2, plannedMin + 30), Math.max(180, plannedMin + 30));
}

export function activeSession(): (FocusSession & { task_title: string | null }) | null {
  return (
    (db()
      .prepare(
        `SELECT f.*, t.title AS task_title FROM focus_sessions f LEFT JOIN tasks t ON t.id = f.task_id
         WHERE f.ended_at IS NULL ORDER BY f.id DESC LIMIT 1`,
      )
      .get() as (FocusSession & { task_title: string | null }) | undefined) ?? null
  );
}

/**
 * Start a timed focus session. A session already running is ended first and comes back as
 * `stopped` (with the minutes it logged), so the caller can say so.
 */
export function startSession(opts: { task_id?: number | null; planned_min?: number | null; label?: string | null }): FocusSession & {
  stopped: FocusSession | null;
} {
  const stopped = activeSession() ? stopSession({ complete: false }) : null;
  const task = opts.task_id ? get<Task>("tasks", opts.task_id) : undefined;
  const startedAt = new Date().toISOString();
  // A task this start begins gets the session's own start, so undoSwitch can tell and put it back.
  if (task && task.status === "todo") updateTask(task.id, { status: "in_progress", ...(task.started_at ? {} : { started_at: startedAt }) });
  const info = db()
    .prepare(`INSERT INTO focus_sessions (task_id, project_id, label, planned_min, started_at) VALUES (?, ?, ?, ?, ?)`)
    .run(task?.id ?? null, task?.project_id ?? null, opts.label ?? task?.title ?? "Focus session", opts.planned_min ?? task?.estimate_min ?? null, startedAt);
  return { ...(db().prepare(`SELECT * FROM focus_sessions WHERE id = ?`).get(info.lastInsertRowid) as FocusSession), stopped };
}

/**
 * Undo of a switch (focus started while another session ran, "Logged 20 min on “X”"): the new
 * session is taken back as if it never ran, its task back to to-do when this start began it, and
 * the session it stopped runs again from its original start with its logged time taken back
 * (resumeSession). Returns the running session, or an error sentence.
 */
export function undoSwitch(startedId: number, stoppedId: number): { session: ReturnType<typeof activeSession> } | { error: string } {
  const started = db().prepare(`SELECT * FROM focus_sessions WHERE id = ?`).get(startedId) as FocusSession | undefined;
  const stopped = db().prepare(`SELECT * FROM focus_sessions WHERE id = ?`).get(stoppedId) as FocusSession | undefined;
  if (!started || started.ended_at) return { error: "The new session already ended." };
  if (!stopped || stopped.outcome !== "stopped") return { error: "That session can't be resumed." };
  return db().transaction(() => {
    db().prepare(`DELETE FROM focus_sessions WHERE id = ?`).run(startedId);
    const task = started.task_id ? get<Task>("tasks", started.task_id) : undefined;
    if (task?.status === "in_progress" && task.started_at === started.started_at) updateTask(task.id, { status: "todo", started_at: null });
    return resumeSession(stoppedId);
  })();
}

/**
 * Stop the running session, logging the time; optionally complete its task. Only whole minutes
 * count (a session under half a minute logs nothing), and a forgotten timer counts up to focusCap,
 * with its real length kept in capped_from.
 */
export function stopSession({ complete }: { complete: boolean }, now = new Date()): FocusSession | null {
  const s = activeSession();
  if (!s) return null;
  const ran = Math.max(0, Math.round((now.getTime() - new Date(s.started_at).getTime()) / 60_000));
  const minutes = Math.min(ran, focusCap(s.planned_min));
  db()
    .prepare(`UPDATE focus_sessions SET ended_at = ?, minutes = ?, outcome = ?, capped_from = ? WHERE id = ?`)
    .run(now.toISOString(), minutes, complete ? "completed" : "stopped", ran > minutes ? ran : null, s.id);
  if (complete && s.task_id) {
    // Earlier stopped sessions on this task already logged their time; this one is logged on completion.
    updateTask(s.task_id, { status: "done", ...(minutes > 0 ? { minutes_spent: minutes } : {}) });
  } else if (minutes > 0) {
    logActivity({
      kind: "time_logged",
      summary: `Focus: ${s.task_title ?? s.label ?? "session"}`,
      task_id: s.task_id,
      project_id: s.project_id,
      minutes,
      ref_table: "focus_sessions",
      ref_id: s.id,
    });
  }
  return db().prepare(`SELECT * FROM focus_sessions WHERE id = ?`).get(s.id) as FocusSession;
}

/**
 * Undo of a stop: the stopped session runs again from its original start, and the time its stop
 * logged (the entry linked to this session) is taken back. Returns the running session, or an error
 * sentence when another session is running or this one was not stopped.
 */
export function resumeSession(id: number): { session: ReturnType<typeof activeSession> } | { error: string } {
  if (activeSession()) return { error: "Another session is running. End it first." };
  const s = db().prepare(`SELECT * FROM focus_sessions WHERE id = ?`).get(id) as FocusSession | undefined;
  if (!s) return { error: "That session no longer exists." };
  if (s.outcome !== "stopped") return { error: "That session can't be resumed." };
  db().prepare(`UPDATE focus_sessions SET ended_at = NULL, minutes = NULL, outcome = NULL, capped_from = NULL WHERE id = ?`).run(id);
  const taken = db().prepare(`DELETE FROM activity WHERE kind = 'time_logged' AND ref_table = 'focus_sessions' AND ref_id = ?`).run(id).changes;
  // A session stopped before stops were linked to their entry: its newest unlinked match.
  if (!taken && s.minutes)
    db()
      .prepare(
        `DELETE FROM activity WHERE id = (
           SELECT id FROM activity WHERE kind = 'time_logged' AND ref_id IS NULL AND task_id IS ? AND minutes IS ? ORDER BY id DESC LIMIT 1)`,
      )
      .run(s.task_id, s.minutes);
  return { session: activeSession() };
}

/**
 * Undo of a focus Done: the completed session runs again from its original start and its task is
 * back in progress, as it was a moment before. Reopening drops the completion's activity, which
 * carried the session's minutes, and the session's own minutes are cleared, so the task's
 * minutes_spent (derived from both) is what it was before. A recurring task's next occurrence,
 * spawned by the completion, is removed while it is still untouched (repo.updateTask reopening,
 * the same rule as every other reopen). Returns the running session and the removed copy's id, or
 * an error sentence when another session is running or this one was not completed.
 */
export function undoComplete(id: number): { session: ReturnType<typeof activeSession>; removed: number | null } | { error: string } {
  if (activeSession()) return { error: "Another session is running. End it first." };
  const s = db().prepare(`SELECT * FROM focus_sessions WHERE id = ?`).get(id) as FocusSession | undefined;
  if (!s) return { error: "That session no longer exists." };
  if (s.outcome !== "completed") return { error: "That session can't be undone." };
  const task = s.task_id ? get<Task>("tasks", s.task_id) : undefined;
  let removed: number | null = null;
  db().transaction(() => {
    db().prepare(`UPDATE focus_sessions SET ended_at = NULL, minutes = NULL, outcome = NULL, capped_from = NULL WHERE id = ?`).run(id);
    if (!task) return;
    const copy = task.recurrence && task.status === "done" ? spawnedCopy(task) : undefined;
    updateTask(task.id, { status: "in_progress", completed_at: null });
    if (copy && !get<Task>("tasks", copy.id)) removed = copy.id;
  })();
  return { session: activeSession(), removed };
}

