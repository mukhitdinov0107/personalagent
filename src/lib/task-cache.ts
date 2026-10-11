import type { CacheDraft } from "./client";
import type { ShellData, Task } from "./types";

/*
 * Optimistic edits to cached tasks, shared by the task actions (components/task/actions) and the
 * focus player (components/shell/FocusPlayer), so both change the same caches the same way and
 * neither has to import the other.
 */

const REMOVED = Symbol("removed");

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype;
const isTask = (v: Record<string, unknown>) =>
  typeof v.id === "number" && "reschedule_count" in v && "status" in v && "title" in v;

/**
 * `data` with every task object of this id replaced by `fn(task)`, or removed when it returns null
 * (dropped from arrays, null as a property). Branches without the task keep their identity.
 */
export function mapTask<T>(data: T, id: number, fn: (t: Task) => Task | null): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      let changed = false;
      const out: unknown[] = [];
      for (const item of v) {
        const next = walk(item);
        if (next !== item) changed = true;
        if (next !== REMOVED) out.push(next);
      }
      return changed ? out : v;
    }
    if (!isPlain(v)) return v;
    if (isTask(v) && v.id === id) return fn(v as unknown as Task) ?? REMOVED;
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(v)) {
      const next = walk(value);
      if (next !== value) changed = true;
      out[key] = next === REMOVED ? null : next;
    }
    return changed ? out : v;
  };
  const result = walk(data);
  return (result === REMOVED ? null : result) as T;
}

// ---------- Scoped task lists ----------

export const TASKS_URL = "/api/data/tasks";

type Filter = string | number | readonly (string | number)[] | null | undefined;

/**
 * A /api/data/tasks URL with these filters (lib/data-query), in a fixed order so every page that
 * asks for the same rows shares one cache entry. Null and undefined filters are left out.
 */
export function tasksUrl(filters: Record<string, Filter>): string {
  const parts = Object.entries(filters)
    .filter((e): e is [string, Exclude<Filter, null | undefined>] => e[1] != null)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${encodeURIComponent(Array.isArray(v) ? v.join(",") : String(v)).replace(/%2C/g, ",")}`);
  return parts.length ? `${TASKS_URL}?${parts.join("&")}` : TASKS_URL;
}

/** Open tasks: what most pages count and list. */
export const OPEN_TASKS_URL = tasksUrl({ status: ["todo", "in_progress"] });

const pad = (n: number) => String(n).padStart(2, "0");
/** The local day `days` from `now`'s ("2026-10-02"), as done_since takes it. */
export function dayFromNow(now: Date, days: number): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Finished work that progress counts: "On track, 3 done" is the last 7 days, so 8 local days back
 * (completed_at is UTC) covers them in any time zone.
 */
const RECENT_DAYS = 8;

/**
 * Goals (the page and the goal Inspector share it): open tasks, tasks finished lately, and each
 * goal's last done task, for "Stalled, 12 days". Not the whole history.
 */
export const goalWorkUrl = (now: Date) => tasksUrl({ done_since: dayFromNow(now, -RECENT_DAYS), latest_done: "goal" });

/** Projects (open tasks come from the ranked list): tasks done lately, and each project's last one. */
export const projectDoneUrl = (now: Date) => tasksUrl({ status: "done", done_since: dayFromNow(now, -RECENT_DAYS), latest_done: "project" });

/**
 * University (the page and its panels share it): open course work, and the done prep of items
 * still to come, for "2 of 5 prep". Not every course task ever done, which for a student whose work
 * is all course work is nearly the whole table.
 */
export const COURSE_WORK_URL = tasksUrl({ course_id: "any", status: ["todo", "in_progress"], done_prep: "live" });

/**
 * Whether a task belongs in the cached task list at `url`, judged by its filters, so an optimistic
 * new task joins the lists it will be in once the server answers. False for a list it can't judge
 * (a limit, a search), and for anything that isn't a /api/data/tasks list. Lists that add rows
 * back (latest_done, done_prep) add only done ones, so a new task is judged by the rest.
 */
export function listTakes(url: string, task: Task): boolean {
  if (url !== TASKS_URL && !url.startsWith(`${TASKS_URL}?`)) return false;
  const query = new URL(url, "http://x").searchParams;
  for (const [key, value] of query) {
    const options = value.split(",");
    if (key === "status") {
      if (!options.includes(task.status)) return false;
    } else if (key === "ids") {
      if (!options.map(Number).includes(task.id)) return false;
    } else if (key === "done_since") {
      if (task.status === "done" || task.status === "cancelled") return false;
    } else if (key.endsWith("_id")) {
      const linked = (task as unknown as Record<string, unknown>)[key];
      if (value === "any" ? linked == null : value === "none" ? linked != null : !options.map(Number).includes(Number(linked))) return false;
    } else if (key !== "latest_done" && key !== "done_prep") return false;
  }
  return true;
}

/** URLs whose responses can hold tasks: task lists, the dashboard, project workspaces. */
export const holdsTasks = (url: string) =>
  url.startsWith("/api/data/") ? url.startsWith("/api/data/tasks") : !/^\/api\/(?:shell|chat|notifications|profile|status)\b/.test(url);

/** Applies `fn` to this task in every cached response that can hold it. */
export function patchTask(draft: CacheDraft, id: number, fn: (t: Task) => Task | null) {
  draft.update<unknown>(holdsTasks, (data) => mapTask(data, id, fn));
}

/** Applies `fn` to the shell's counts and focus (/api/shell). */
export function patchShell(draft: CacheDraft, fn: (s: ShellData) => ShellData) {
  draft.update<ShellData>("/api/shell", fn);
}

