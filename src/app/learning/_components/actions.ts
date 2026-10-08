"use client";

// Skill and resource writes for /learning: optimistic on the page's /api/learning response, with
// Undo toasts for status moves and deferred deletes (§3.11).

import { toast } from "@/components/ui/Toast";
import { quoted } from "@/components/ui/utils";
import { deferCommit, mutate, readCache, type CacheDraft } from "@/lib/client";
import type { Resource, Skill } from "@/lib/types";
import { LEARNING_URL, type LearningData, type ResourceStatus } from "./learning";

type Table = "skills" | "resources";
type Row = Skill | Resource;

function patchLearning<T extends Row>(draft: CacheDraft, table: Table, id: number, fn: (row: T) => T | null) {
  draft.update<LearningData>(LEARNING_URL, (d) => {
    if (!d || !Array.isArray(d[table])) return d;
    const list = (d[table] as T[]).flatMap((row) => {
      if (row.id !== id) return [row];
      const next = fn(row);
      return next ? [next] : [];
    });
    return { ...d, [table]: list };
  });
  draft.update<T[]>(`/api/data/${table}`, (list) =>
    Array.isArray(list) ? list.flatMap((row) => (row.id !== id ? [row] : (fn(row) ?? []) as T[])) : list,
  );
}

/** Steps a skill's level by `delta` from its latest value (pending steps included), clamped 0–5. */
export function stepSkill(skill: Skill, delta: number) {
  const latest = readCache<LearningData>(LEARNING_URL)?.skills.find((s) => s.id === skill.id)?.level ?? skill.level;
  const level = Math.max(0, Math.min(5, latest + delta));
  if (level === latest) return;
  void mutate(`/api/data/skills/${skill.id}`, "PATCH", { level }, {
    optimistic: (draft) => patchLearning<Skill>(draft, "skills", skill.id, (s) => ({ ...s, level })),
    toast: `Couldn't change ${quoted(skill.name)}.`,
  }).catch(() => undefined);
}

const MOVED: Record<ResourceStatus, (name: string) => string> = {
  active: (n) => `Started ${n}`,
  done: (n) => `Finished ${n}`,
  dropped: (n) => `Dropped ${n}`,
  queued: (n) => `Moved ${n} back to the queue`,
};

/** Moves a resource to another status; Done also logs it as finished. The toast offers Undo. */
export function moveResource(r: Resource, status: ResourceStatus) {
  const from = r.status;
  const send = (to: string) =>
    mutate(`/api/data/resources/${r.id}`, "PATCH", { status: to }, {
      optimistic: (draft) => patchLearning<Resource>(draft, "resources", r.id, (x) => ({ ...x, status: to })),
      toast: `Couldn't move ${quoted(r.title)}.`,
    }).catch(() => undefined);
  void send(status);
  toast(MOVED[status](quoted(r.title)), { actions: [{ label: "Undo", onClick: () => void send(from) }] });
}

/** Hides the record now and deletes it when the Undo toast closes. */
export function deleteRecord(table: Table, row: Row, name: string) {
  deferCommit(`/api/data/${table}/${row.id}`, "DELETE", undefined, {
    optimistic: (draft) => patchLearning(draft, table, row.id, () => null),
    toast: `Deleted ${quoted(name)}`,
    error: `Couldn't delete ${quoted(name)}.`,
  });
}
