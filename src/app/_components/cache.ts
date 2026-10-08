import { mapTask } from "@/components/task/actions";
import { mutate, type CacheDraft } from "@/lib/client";
import type { Task } from "@/lib/types";

/** Cached responses that can hold tasks (task lists, the dashboard, workspaces), as taskActions patches them. */
export const holdsTasks = (url: string) =>
  url.startsWith("/api/data/") ? url.startsWith("/api/data/tasks") : !/^\/api\/(?:shell|chat|notifications|profile|status)\b/.test(url);

/** Every cached copy of task `id`, changed by `fn`. */
export function patchTask(draft: CacheDraft, id: number, fn: (t: Task) => Task) {
  draft.update<unknown>(holdsTasks, (data) => mapTask(data, id, fn));
}

/** PATCHes a task's fields optimistically everywhere it is cached; resolves false on failure (the error toast shows). */
export function saveTaskFields(task: Pick<Task, "id">, fields: Partial<Task>, error: string, bump = 0): Promise<boolean> {
  return mutate(`/api/data/tasks/${task.id}`, "PATCH", fields, {
    optimistic: (draft) => patchTask(draft, task.id, (x) => ({ ...x, ...fields, reschedule_count: (fields.reschedule_count ?? x.reschedule_count) + bump })),
    toast: error,
  }).then(
    () => true,
    () => false,
  );
}

/**
 * Moves a task to tomorrow as a deferral, like Not today everywhere else (POST defer): the server
 * bumps reschedule_count and logs it, even for a task that had no Do on day. No toast; the caller
 * confirms. Resolves false on failure (the error toast shows).
 */
export function deferQuietly(task: Pick<Task, "id">, tomorrow: string, error: string): Promise<boolean> {
  return mutate(`/api/tasks/${task.id}/action`, "POST", { action: "defer", days: 1 }, {
    optimistic: (draft) => patchTask(draft, task.id, (x) => ({ ...x, scheduled_for: tomorrow, reschedule_count: x.reschedule_count + 1 })),
    toast: error,
  }).then(
    () => true,
    () => false,
  );
}
