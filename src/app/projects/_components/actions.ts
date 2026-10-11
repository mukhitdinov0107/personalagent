"use client";

import { toast, type ToastCloseReason } from "@/components/ui/Toast";
import { quoted } from "@/components/ui/utils";
import { api, deferCommit, mutate, type CacheDraft } from "@/lib/client";
import { pluralize } from "@/lib/format";
import { patchTask } from "@/lib/task-cache";
import type { Project, Task } from "@/lib/types";
import { STATUS_LABEL } from "./project";
import { workspaceUrl, type WorkspaceData } from "./workspace";

/*
 * Project changes from the list's ⋯, the workspace properties and its ⋯: optimistic, with an Undo
 * toast where a change is easy to make by accident (status, archive) and a deferred delete.
 */

const isProjectList = (url: string) => url === "/api/data/projects" || url.startsWith("/api/data/projects?");

/** Applies `fn` to the project in the cached lists and in its workspace; null removes it from lists. */
export function patchProject(draft: CacheDraft, id: number, fn: (p: Project) => Project | null) {
  draft.update<Project[]>(isProjectList, (list) =>
    Array.isArray(list)
      ? list.flatMap((p) => {
          if (p.id !== id) return [p];
          const next = fn(p);
          return next ? [next] : [];
        })
      : list,
  );
  draft.update<{ project?: Project }>(`/api/projects/${id}`, (ws) =>
    ws?.project ? { ...ws, project: fn(ws.project) ?? ws.project } : ws,
  );
}

/** Saves fields. Resolves true once the server has them. */
export function updateProject(p: Project, patch: Partial<Project>): Promise<boolean> {
  return mutate<Project>(`/api/data/projects/${p.id}`, "PATCH", patch, {
    optimistic: (draft) => patchProject(draft, p.id, (x) => ({ ...x, ...patch })),
    toast: `Couldn't save ${quoted(p.name)}.`,
  }).then(
    () => true,
    () => false,
  );
}

const STATUS_VERB: Record<string, string> = { active: "Resumed", paused: "Paused", done: "Marked done", archived: "Archived" };

/** Status changes say what happened and offer Undo ("Paused “ZamonPrep”"). */
export function setProjectStatus(p: Project, status: string) {
  if (status === p.status) return;
  const before = p.status;
  void updateProject(p, { status }).then((ok) => {
    if (!ok) return;
    toast(`${STATUS_VERB[status] ?? STATUS_LABEL[status]} ${quoted(p.name)}`, {
      actions: [{ label: "Undo", onClick: () => void updateProject({ ...p, status }, { status: before }) }],
    });
  });
}

const isOpen = (t: Pick<Task, "status">) => t.status === "todo" || t.status === "in_progress";

/**
 * What a project's delete takes and leaves, for its toast: "and its 10 metric readings and 2
 * experiments. 3 open tasks moved to No project." Readings and experiments are deleted with it;
 * its tasks stay, unlinked (lib/undo deleteImpact). Null when it takes and leaves nothing to say.
 */
export function deleteDetail({ readings, experiments, openTasks }: { readings: number; experiments: number; openTasks: number }): string | null {
  const gone = [readings ? pluralize(readings, "metric reading") : null, experiments ? pluralize(experiments, "experiment") : null].filter(Boolean);
  const parts = [
    gone.length ? `and its ${gone.join(" and ")}.` : null,
    openTasks ? `${pluralize(openTasks, "open task")} moved to No project.` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

/**
 * Cancels a deleted project's open tasks, in every cached list at once. The returned Undo puts each
 * back to the status it had (to do or in progress), once the cancels have landed so a reopen never
 * reaches the server first.
 */
export function cancelOpenTasks(open: readonly Pick<Task, "id" | "status">[], name: string): () => Promise<boolean> {
  const cancelled = setStatuses(open, () => "cancelled", `Couldn't cancel the tasks of ${name}.`);
  return () => cancelled.then(() => setStatuses(open, (t) => t.status, `Couldn't reopen the tasks of ${name}.`));
}

/** Sets each task's status, in every cached list at once; resolves true once the server has them all. */
function setStatuses(tasks: readonly Pick<Task, "id" | "status">[], status: (t: Pick<Task, "id" | "status">) => Task["status"], error: string) {
  return Promise.all(
    tasks.map((t) =>
      mutate(`/api/data/tasks/${t.id}`, "PATCH", { status: status(t) }, {
        optimistic: (draft) => patchTask(draft, t.id, (x) => ({ ...x, status: status(t) })),
        toast: error,
      }),
    ),
  ).then(
    () => true,
    () => false,
  );
}

/**
 * Deletes after the Undo toast closes; the project leaves every list now. Once the server has
 * counted what goes with it, the toast says so ("and its 10 metric readings and 2 experiments. 3
 * open tasks moved to No project.") and offers to cancel those open tasks. Cancelling them keeps
 * the delete waiting: the next toast's Undo brings back the project and reopens the tasks.
 */
export function removeProject(p: Project) {
  const name = quoted(p.name);
  const pending = deferCommit(`/api/data/projects/${p.id}`, "DELETE", undefined, {
    optimistic: (draft) =>
      draft.update<Project[]>(isProjectList, (list) => (Array.isArray(list) ? list.filter((x) => x.id !== p.id) : list)),
    error: `Couldn't delete ${name}.`,
  });
  const commitOnClose = (reason: ToastCloseReason) => {
    if (reason !== "action") pending.commit();
  };
  const undo = { label: "Undo", onClick: () => void pending.undo() };
  const id = toast(`Deleted ${name}`, { actions: [undo], onClose: commitOnClose });

  // The DELETE waits for the toast, so the workspace still holds what goes with the project.
  api<WorkspaceData>(workspaceUrl(p.id)).then(
    (ws) => {
      const open = ws.tasks.filter(isOpen).map((t) => ({ id: t.id, status: t.status }));
      const detail = deleteDetail({
        readings: ws.metrics.reduce((n, m) => n + m.points.length, 0),
        experiments: ws.experiments.length,
        openTasks: open.length,
      });
      if (!detail) return;
      const cancelTasks = {
        label: "Cancel tasks",
        onClick: () => {
          const reopen = cancelOpenTasks(open, name);
          toast(`Deleted ${name}`, {
            detail: `and cancelled its ${pluralize(open.length, "open task")}.`,
            actions: [
              {
                label: "Undo",
                onClick: () => {
                  pending.undo();
                  void reopen();
                },
              },
            ],
            onClose: commitOnClose,
          });
        },
      };
      toast.update(id, { detail, actions: open.length ? [undo, cancelTasks] : [undo] });
    },
    () => undefined,
  );
}

