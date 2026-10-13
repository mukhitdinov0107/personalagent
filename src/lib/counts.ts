import { db } from "./db";
import { isoDate } from "./time";

export type ShellCounts = { tasks: number; dueTasks: number; unread: number; pending: number; doneToday: number };

/**
 * The plain counts the shell polls (/api/shell), in one statement: open tasks; the ones for today;
 * unread Inbox items; changes waiting for approval; tasks finished since midnight. The Today
 * readout, the Tasks › Today tab, the Mac app's menu bar (/api/glance) and Momentum's planned count
 * all read these, so none of them disagree. Stale nudges are the caller's to dismiss first.
 */
export function shellCounts(now = new Date()): ShellCounts {
  return db()
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM tasks WHERE status IN ('todo','in_progress')) AS tasks,
         (SELECT COUNT(*) FROM tasks WHERE status IN ('todo','in_progress')
            AND (substr(deadline, 1, 10) <= @today OR substr(scheduled_for, 1, 10) <= @today)
            AND (scheduled_for IS NULL OR substr(scheduled_for, 1, 10) <= @today)) AS dueTasks,
         (SELECT COUNT(*) FROM notifications WHERE dismissed = 0 AND read_at IS NULL) AS unread,
         (SELECT COUNT(*) FROM pending_actions WHERE status = 'pending') AS pending,
         (SELECT COUNT(*) FROM tasks WHERE status = 'done' AND datetime(completed_at) >= datetime(@midnight)) AS doneToday`,
    )
    .get({
      // For today: open tasks due or planned by today, unless moved to a later day (Not today on an
      // overdue task waits for its Do on day), as snapshot.isDueToday reads one task.
      today: isoDate(now),
      midnight: new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(),
    }) as ShellCounts;
}
