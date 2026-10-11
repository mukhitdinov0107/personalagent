"use client";

import { toast } from "@/components/ui/Toast";
import { quoted } from "@/components/ui/utils";
import { deferCommit, mutate, type CacheDraft } from "@/lib/client";
import type { Experiment, Memory, Metric, Project, Task } from "@/lib/types";
import { secondPerson } from "@/lib/voice";
import { DECISION_WEIGHT, fmtMetric, metricLabel } from "./project";

/** GET /api/projects/[id] (lib/workspace.ts). */
export type WorkspaceData = {
  project: Project;
  tasks: Task[];
  metrics: { name: string; latest: number; date: string; change: number | null; points: { date: string; value: number }[] }[];
  experiments: Experiment[];
  memories: Memory[];
};

export const workspaceUrl = (id: number) => `/api/projects/${id}`;
export const readingsUrl = (id: number) => `/api/data/metrics?project_id=${id}`;

const local = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const todayIso = () => local(new Date());

const tableUrl = (table: string) => (url: string) => url === `/api/data/${table}` || url.startsWith(`/api/data/${table}?`);

/** Applies `fn` to one row of a workspace list (experiments, memories) and the matching /api/data lists. */
function patchRow<K extends "experiments" | "memories">(
  draft: CacheDraft,
  projectId: number,
  key: K,
  table: string,
  id: number,
  fn: (row: WorkspaceData[K][number]) => WorkspaceData[K][number] | null,
) {
  type Row = WorkspaceData[K][number];
  const apply = (list: Row[]) =>
    list.flatMap((r) => {
      if (r.id !== id) return [r];
      const next = fn(r);
      return next ? [next] : [];
    });
  draft.update<WorkspaceData>(workspaceUrl(projectId), (ws) => (ws?.[key] ? { ...ws, [key]: apply(ws[key] as Row[]) } : ws));
  draft.update<Row[]>(tableUrl(table), (list) => (Array.isArray(list) ? apply(list) : list));
}

/** Adds a row to the workspace list now (newest first); the server's copy replaces it on revalidate. */
function insertRow<K extends "experiments" | "memories">(
  draft: CacheDraft,
  projectId: number,
  key: K,
  row: WorkspaceData[K][number],
) {
  draft.update<WorkspaceData>(workspaceUrl(projectId), (ws) =>
    ws?.[key] ? { ...ws, [key]: [row, ...(ws[key] as unknown[])] } : ws,
  );
}

// ---------- Experiments ----------

export function updateExperiment(e: Experiment, patch: Partial<Experiment>, done?: string) {
  const before: Partial<Experiment> = Object.fromEntries(Object.keys(patch).map((k) => [k, e[k as keyof Experiment]]));
  void mutate(`/api/data/experiments/${e.id}`, "PATCH", patch, {
    optimistic: (d) => patchRow(d, e.project_id, "experiments", "experiments", e.id, (x) => ({ ...x, ...patch })),
    toast: "Couldn't save the experiment.",
  }).then(
    () => {
      if (done) toast(done, { actions: [{ label: "Undo", onClick: () => updateExperiment({ ...e, ...patch }, before) }] });
    },
    () => undefined,
  );
}

// ---------- Decisions (memories with a project) ----------

export function createMemory(projectId: number, fields: Pick<Memory, "type" | "content">) {
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  const body = { ...fields, importance: DECISION_WEIGHT, source: "user", project_id: projectId };
  const draftRow: Memory = { id: -Date.now(), course_id: null, created_at: now, last_confirmed: now, ...body };
  void mutate("/api/data/memories", "POST", body, {
    optimistic: (d) => insertRow(d, projectId, "memories", draftRow),
    toast: "Couldn't record that.",
  }).catch(() => undefined);
}

export function updateMemory(m: Memory, patch: Partial<Memory>) {
  void mutate(`/api/data/memories/${m.id}`, "PATCH", patch, {
    optimistic: (d) => patchRow(d, m.project_id!, "memories", "memories", m.id, (x) => ({ ...x, ...patch })),
    toast: "Couldn't save that.",
  }).catch(() => undefined);
}

export function removeMemory(m: Memory) {
  const shown = secondPerson(m.content);
  const text = shown.length > 40 ? `${shown.slice(0, 39)}…` : shown;
  deferCommit(`/api/data/memories/${m.id}`, "DELETE", undefined, {
    optimistic: (d) => patchRow(d, m.project_id!, "memories", "memories", m.id, () => null),
    toast: `Deleted ${quoted(text)}`,
    error: "Couldn't delete that.",
  });
}

// ---------- Metric readings ----------

/** POST a reading (name lowercased). It shows in the readings table and the workspace summary at once. */
export function logReading(projectId: number, reading: Pick<Metric, "name" | "value" | "date" | "note">) {
  const name = reading.name.trim().toLowerCase();
  const body = { project_id: projectId, ...reading, name };
  const draftRow: Metric = { id: -Date.now(), created_at: new Date().toISOString(), ...body };
  void mutate("/api/data/metrics", "POST", body, {
    optimistic: (d) => {
      d.update<Metric[]>(readingsUrl(projectId), (list) => (Array.isArray(list) ? [...list, draftRow] : list));
      d.update<WorkspaceData>(workspaceUrl(projectId), (ws) => {
        if (!ws?.metrics) return ws;
        const has = ws.metrics.some((m) => m.name === name);
        const metrics = has
          ? ws.metrics.map((m) =>
              m.name === name
                ? {
                    ...m,
                    points: [...m.points, { date: body.date, value: body.value }].sort((a, b) => a.date.localeCompare(b.date)),
                  }
                : m,
            )
          : [
              ...ws.metrics,
              { name, latest: body.value, date: body.date, change: null, points: [{ date: body.date, value: body.value }] },
            ];
        return { ...ws, metrics };
      });
    },
    toast: `Couldn't log ${metricLabel(name)}.`,
  }).then(
    () => toast(`Logged ${metricLabel(name)} at ${fmtMetric(name, body.value)}`),
    () => undefined,
  );
}

export function removeReading(m: Metric) {
  deferCommit(`/api/data/metrics/${m.id}`, "DELETE", undefined, {
    optimistic: (d) =>
      d.update<Metric[]>(readingsUrl(m.project_id), (list) => (Array.isArray(list) ? list.filter((x) => x.id !== m.id) : list)),
    toast: `Deleted the ${metricLabel(m.name)} reading`,
    error: "Couldn't delete that reading.",
  });
}
