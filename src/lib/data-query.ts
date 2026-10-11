import { db } from "./db";
import { toId } from "./http";
import { COLUMNS, type Table } from "./repo";
import { holdsWords, searchText, searchWords } from "./task-search";

/*
 * The query string of GET /api/data/<table> as SQL, so a page asks for the rows it shows instead of
 * the whole table (§3.11). After a year of use the task table is well over a megabyte, and a page
 * that loads all of it pays that again after every change.
 *
 *   status=todo,in_progress      one value, or any of a comma list (status and *_id columns)
 *   course_id=3  course_id=any   a link to that row, or to any row; course_id=none: no link
 *   <column>=<value>             any other writable column, compared as written
 *   ids=4,9,12                   those rows
 *   limit=50                     at most this many, in the table's usual order
 *
 * Tasks only:
 *   done_since=2026-10-02        leaves out tasks finished (done, or cancelled) before this day
 *                                or time (UTC, as completed_at is stored); open ones stay
 *   done_before=2026-10-02       only tasks finished before it (with limit=1: is there anything
 *                                older than the Logbook shows)
 *   latest_done=goal|project     adds back each goal's (or project's) last done task, so a page
 *                                that loads recent work can still say when a goal last moved; a
 *                                task's goal is its own, else its project's, else its course's
 *                                (lib/alignment)
 *   done_prep=live               adds back the done tasks that prepare for an assessment still to
 *                                come (upcoming, no grade): University's "2 of 5 prep" without
 *                                every course task ever done
 *   q=draft essay                tasks whose title, project or course holds every word, as the
 *                                Tasks search matches them (lib/task-search): a search reads its
 *                                matches, not every finished task
 *
 * Filters combine with AND; latest_done and done_prep add their rows to what they select. Unknown
 * parameters are ignored, as before. A value that can't mean anything is the caller's mistake: an
 * error sentence.
 */

export type ListQuery = { where: string; values: unknown[]; limit: number | null };

const ORDER: Partial<Record<Table, string>> = {
  tasks: "CASE status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 ELSE 2 END, COALESCE(deadline, '9999') ASC, priority ASC, id DESC",
  goals: "CASE status WHEN 'active' THEN 0 ELSE 1 END, priority ASC, id ASC",
  projects: "CASE status WHEN 'active' THEN 0 ELSE 1 END, priority ASC, id ASC",
  courses: "name ASC",
  assessments: "COALESCE(due_at, '9999') ASC",
  events: "start_at ASC",
  memories: "importance DESC, id DESC",
};

/** The table's usual order, as GET /api/data/<table> lists it (and capture reads projects and courses in it). */
export const listOrder = (table: Table): string => ORDER[table] ?? "id DESC";

const MAX_LIMIT = 10_000;
const MAX_IDS = 1_000;
const LISTABLE = /^(?:status|.+_id)$/;
const STAMP = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/;

/**
 * Each goal's (or project's) most recently done task, by completed_at. A task's goal is the one
 * lib/alignment gives it: its own, its project's, its course's project's, or for course work the
 * one active education goal (the rule priority.ts neglectedGoals reads too).
 */
const LATEST_DONE = {
  goal: `SELECT id FROM (
      SELECT id, ROW_NUMBER() OVER (PARTITION BY goal ORDER BY completed_at DESC, id DESC) AS n FROM (
        SELECT t.id, t.completed_at, COALESCE(t.goal_id, p.goal_id, CASE WHEN c.id IS NOT NULL THEN (
          SELECT MIN(e.id) FROM goals e WHERE e.area = 'education' AND e.status = 'active' HAVING COUNT(*) = 1
        ) END) AS goal
        FROM tasks t
        LEFT JOIN courses c ON c.id = t.course_id
        LEFT JOIN projects p ON p.id = COALESCE(t.project_id, c.project_id)
        WHERE t.status = 'done' AND t.completed_at IS NOT NULL
      ) WHERE goal IS NOT NULL
    ) WHERE n = 1`,
  project: `SELECT id FROM (
      SELECT id, ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY completed_at DESC, id DESC) AS n
      FROM tasks WHERE status = 'done' AND completed_at IS NOT NULL AND project_id IS NOT NULL
    ) WHERE n = 1`,
} as const;

/** Done prep for the items Up next still shows as coming (university data groupUpNext's `live`). */
const DONE_PREP = {
  live: `SELECT t.id FROM tasks t JOIN assessments a ON a.id = t.assessment_id
    WHERE t.status = 'done' AND a.status = 'upcoming' AND a.grade IS NULL`,
} as const;

/**
 * task_search(q, title, project, course code, course name): 1 when the task holds every word of q,
 * the Tasks page's own match (lib/task-search) run where the rows are, so the two always agree.
 * Registered once per connection, the first time a search asks for it.
 */
const searchable = new WeakSet<object>();
function taskSearch(): string {
  const conn = db();
  if (!searchable.has(conn)) {
    conn.function("task_search", { deterministic: true, varargs: true }, (q: unknown, ...parts: unknown[]) =>
      holdsWords(searchText(parts.map((p) => (p == null ? null : String(p)))), searchWords(String(q ?? ""))) ? 1 : 0,
    );
    searchable.add(conn);
  }
  return `task_search(?, title,
    (SELECT name FROM projects WHERE id = tasks.project_id),
    (SELECT code FROM courses WHERE id = tasks.course_id),
    (SELECT name FROM courses WHERE id = tasks.course_id)) = 1`;
}

const list = (value: string) => value.split(",").map((v) => v.trim()).filter(Boolean);

/** The WHERE clause, its values and the limit for `params`, or an error sentence. */
export function listQuery(table: Table, params: URLSearchParams): ListQuery | { error: string } {
  const columns = COLUMNS[table] as readonly string[];
  const where: string[] = [];
  const values: unknown[] = [];
  let limit: number | null = null;
  let latest: keyof typeof LATEST_DONE | null = null;
  let prep: keyof typeof DONE_PREP | null = null;

  for (const [key, raw] of params) {
    if (key === "ids") {
      const ids = list(raw).map(toId);
      if (!ids.length || ids.length > MAX_IDS || ids.some((id) => id === null)) return { error: "ids must be row ids separated by commas." };
      where.push(`id IN (${ids.map(() => "?").join(",")})`);
      values.push(...ids);
    } else if (key === "limit") {
      const n = toId(raw);
      if (n === null || n > MAX_LIMIT) return { error: `limit must be a whole number from 1 to ${MAX_LIMIT}.` };
      limit = n;
    } else if ((key === "done_since" || key === "done_before") && table === "tasks") {
      if (!STAMP.test(raw.trim())) return { error: `${key} must be a date (YYYY-MM-DD).` };
      // Stamps are stored both ways ("2026-10-02 14:05:00" by SQLite, "2026-10-02T14:05:00.000Z" by
      // the app): compared with a space on both sides, a time on the day sorts where it should.
      const finishedBefore = `status IN ('done', 'cancelled') AND replace(COALESCE(completed_at, updated_at), 'T', ' ') < ?`;
      where.push(key === "done_since" ? `NOT (${finishedBefore})` : `(${finishedBefore})`);
      values.push(raw.trim().replace("T", " "));
    } else if (key === "latest_done" && table === "tasks") {
      if (raw !== "goal" && raw !== "project") return { error: "latest_done must be goal or project." };
      latest = raw;
    } else if (key === "done_prep" && table === "tasks") {
      if (raw !== "live") return { error: "done_prep must be live." };
      prep = raw;
    } else if (key === "q" && table === "tasks") {
      if (!searchWords(raw).length) return { error: "q needs a word to look for." };
      where.push(taskSearch());
      values.push(raw);
    } else if (columns.includes(key)) {
      if (!LISTABLE.test(key)) {
        where.push(`${key} = ?`);
        values.push(raw);
      } else if (key.endsWith("_id") && (raw === "any" || raw === "none")) {
        where.push(`${key} IS ${raw === "any" ? "NOT " : ""}NULL`);
      } else {
        const options = list(raw);
        if (!options.length) return { error: `${key} needs a value.` };
        if (key.endsWith("_id") && options.some((v) => toId(v) === null)) return { error: `${key} must be row ids, any or none.` };
        where.push(options.length === 1 ? `${key} = ?` : `${key} IN (${options.map(() => "?").join(",")})`);
        values.push(...options.map((v) => (key.endsWith("_id") ? Number(v) : v)));
      }
    }
  }

  const filtered = where.length ? where.join(" AND ") : "1=1";
  const added = [latest && LATEST_DONE[latest], prep && DONE_PREP[prep]].filter(Boolean);
  return { where: added.length ? [`(${filtered})`, ...added.map((sql) => `id IN (${sql})`)].join(" OR ") : filtered, values, limit };
}

