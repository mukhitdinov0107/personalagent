"use client";

import { closePanel, usePanel } from "@/components/shell/Inspector";
import { toast } from "@/components/ui/Toast";
import { quoted } from "@/components/ui/utils";
import { areaOf, type Area } from "@/lib/area";
import { deferCommit, mutate, useData, type CacheDraft } from "@/lib/client";
import { monthDay, parseUtc, pluralize, sqliteNow } from "@/lib/format";
import type { Course, Memory, MemoryType, Project } from "@/lib/types";
import { secondPerson } from "@/lib/voice";

/*
 * What the Memory page and its Inspector panel share (docs/DESIGN.md §5.13): human labels for
 * types, weights and sources, the grouping by what a memory is about, and the optimistic changes
 * (edit, Still true, Forget with a deferred Undo).
 */

export const MEMORIES_URL = "/api/data/memories";
export const COURSES_URL = "/api/data/courses";
export const PROJECTS_URL = "/api/data/projects";

export const TYPE_LABEL: Record<MemoryType, string> = {
  preference: "Preference",
  goal: "Goal",
  decision: "Decision",
  fact: "Fact",
  lesson: "Lesson",
  project_context: "Context",
  behavior_pattern: "Pattern",
  commitment: "Commitment",
};

/** "Lessons", "Patterns": the type's plural in a sentence. */
export const TYPE_PLURAL: Record<MemoryType, string> = {
  preference: "preferences",
  goal: "goals",
  decision: "decisions",
  fact: "facts",
  lesson: "lessons",
  project_context: "context notes",
  behavior_pattern: "patterns",
  commitment: "commitments",
};

/** Filtered-empty copy; the lesson line is the spec's, the rest follow its shape. */
export const TYPE_EMPTY: Record<MemoryType, string> = {
  preference: "No preferences yet. They are saved when you say how you like to work.",
  goal: "No goals remembered yet. They are saved when you say what you are working toward.",
  decision: "No decisions yet. They are saved when you settle a choice with the assistant.",
  fact: "No facts yet. They are saved from syllabi and from what you tell the assistant.",
  lesson: "No lessons yet. Lessons are saved when you reflect on something that went wrong.",
  project_context: "No context notes yet. They are saved as you talk about a project.",
  behavior_pattern: "No patterns yet. The assistant saves them when it notices a habit in your week.",
  commitment: "No commitments yet. Exams, deadlines and promises are saved as they come up.",
};

// ---------- Weight ----------

/**
 * How much the assistant leans on a memory, in one word everywhere (§6 rule 3): the list, the
 * header count, the Inspector and the Add memory form all say Minor, Useful or Always.
 */
export type Weight = "minor" | "useful" | "always";
export const WEIGHT_LABEL: Record<Weight, string> = { minor: "Minor", useful: "Useful", always: "Always" };
/** The stored importance each weight sets (§5.13): 0.3 / 0.6 / 0.9. */
export const WEIGHT_VALUE: Record<Weight, number> = { minor: 0.3, useful: 0.6, always: 0.9 };
export const WEIGHT_OPTIONS: { value: Weight; label: string }[] = (["minor", "useful", "always"] as const).map((value) => ({
  value,
  label: WEIGHT_LABEL[value],
}));

/** The weight importance alone sets: 0.8 and up is Always, 0.5 and up Useful, the rest Minor. */
export function levelOf(importance: number): Weight {
  return importance >= 0.8 ? "always" : importance >= 0.5 ? "useful" : "minor";
}

/**
 * The weight the assistant actually applies, the word a row shows. Always only for a memory in the
 * set read on every turn (`alwaysIds` in lib/memory-rules: about you, a preference at any importance,
 * up to the limit). A course fact, or one past the limit, is read when it comes up: Useful at most.
 */
export function weightOf(m: Pick<Memory, "importance">, always: boolean): Weight {
  if (always) return "always";
  const level = levelOf(m.importance);
  return level === "always" ? "useful" : level;
}

/** A course memory's choices in the Inspector: it is read when its course comes up, never on every turn. */
export const COURSE_WEIGHT_OPTIONS = WEIGHT_OPTIONS.filter((o) => o.value !== "always");

// ---------- Source ----------

export function sourceLabel(source: string): string {
  if (source === "user") return "You";
  if (source === "ai" || source === "assistant") return "Assistant";
  return source.charAt(0).toUpperCase() + source.slice(1);
}

/** "by you", "from the syllabus": how a memory came to be, for the Inspector's read-only line. */
export function sourcePhrase(source: string): string {
  if (source === "user") return "by you";
  if (source === "ai" || source === "assistant") return "by the assistant";
  return `from the ${source}`;
}


/**
 * The day a memory was last confirmed, for the list's meta column: "today", else "Oct 8" ("Oct 8,
 * 2025" in another year). Confirmation is a day-level fact, and beside text full of durations a
 * feed time like "54m" would read as one.
 */
export function confirmedDay(stamp: string | null | undefined, now: Date): string {
  const d = parseUtc(stamp);
  if (isNaN(d.getTime())) return "";
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return "today";
  return monthDay(d, now);
}

/**
 * A memory's text as the page shows it: in the second person, so a row saved before that rule
 * ("User does their best deep work…") reads "You do your best deep work…" (lib/voice, which leaves
 * anything it isn't sure of as written). Read-only displays only: an editable field keeps the
 * stored words, and new writes are already second person on the server.
 */
export const memoryText = (m: Pick<Memory, "content">): string => secondPerson(m.content);

/** A memory's text, cut for a toast or a breadcrumb. */
export function clipText(text: string, n = 48): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

// ---------- Groups ----------

export type GroupKey = "you" | `project:${number}` | `course:${number}`;

export type MemoryGroup = {
  key: GroupKey;
  label: string;
  area: Area | null;
  /** The course or project it points at no longer exists. */
  orphan: "course" | "project" | null;
  memories: Memory[];
};

export function groupKeyOf(m: Pick<Memory, "course_id" | "project_id">): GroupKey {
  if (m.course_id != null) return `course:${m.course_id}`;
  if (m.project_id != null) return `project:${m.project_id}`;
  return "you";
}

/**
 * A removed course has no name left; syllabus memories usually start with its code ("CSC 373
 * midterm…"), so the code most of them share labels the group.
 */
function codeFromContents(memories: readonly Memory[]): string | null {
  const counts = new Map<string, number>();
  for (const m of memories) {
    const code = /^([A-Z]{2,5} ?\d{2,4}[A-Z]?\d?)\b/.exec(m.content.trim())?.[1];
    if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return best && best[1] * 2 >= memories.length ? best[0] : null;
}

/** You first, then each project, then each course, then links to things that were removed. */
export function groupMemories(
  memories: readonly Memory[],
  courses: readonly Course[] | null,
  projects: readonly Project[] | null,
): MemoryGroup[] {
  const byKey = new Map<GroupKey, Memory[]>();
  for (const m of memories) {
    const key = groupKeyOf(m);
    byKey.set(key, [...(byKey.get(key) ?? []), m]);
  }
  const groups: MemoryGroup[] = [];
  const orphans: MemoryGroup[] = [];
  for (const [key, list] of byKey) {
    if (key === "you") {
      groups.push({ key, label: "You", area: null, orphan: null, memories: list });
      continue;
    }
    const [kind, raw] = key.split(":") as ["project" | "course", string];
    const id = Number(raw);
    if (kind === "project") {
      const p = projects?.find((x) => x.id === id);
      if (p) groups.push({ key, label: p.name, area: areaOf(p.kind), orphan: null, memories: list });
      else if (projects) orphans.push({ key, label: "Removed project", area: null, orphan: "project", memories: list });
      else groups.push({ key, label: "Project", area: null, orphan: null, memories: list });
    } else {
      const c = courses?.find((x) => x.id === id);
      if (c) groups.push({ key, label: c.code ?? c.name, area: "sea", orphan: null, memories: list });
      else if (courses) orphans.push({ key, label: codeFromContents(list) ?? "Removed course", area: null, orphan: "course", memories: list });
      else groups.push({ key, label: "Course", area: null, orphan: null, memories: list });
    }
  }
  const rank = (g: MemoryGroup) => (g.key === "you" ? 0 : g.key.startsWith("project") ? 1 : 2);
  groups.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
  return [...groups, ...orphans];
}

// ---------- Sorting ----------

export type SortKey = "important" | "confirmed" | "newest";
export const SORT_LABEL: Record<SortKey, string> = {
  important: "Most important",
  confirmed: "Recently confirmed",
  newest: "Newest",
};

export function sortMemories(list: readonly Memory[], by: SortKey): Memory[] {
  const out = [...list];
  // A row still being saved may lack a stamp; it sorts as the oldest instead of throwing.
  const stamp = (s: string | null | undefined) => s ?? "";
  if (by === "important")
    out.sort((a, b) => b.importance - a.importance || stamp(b.last_confirmed).localeCompare(stamp(a.last_confirmed)) || b.id - a.id);
  if (by === "confirmed") out.sort((a, b) => stamp(b.last_confirmed).localeCompare(stamp(a.last_confirmed)) || b.id - a.id);
  if (by === "newest") out.sort((a, b) => stamp(b.created_at).localeCompare(stamp(a.created_at)) || b.id - a.id);
  return out;
}

// ---------- Changes ----------

const patchList = (draft: CacheDraft, fn: (list: Memory[]) => Memory[]) =>
  draft.update<Memory[]>(
    (url) => url === MEMORIES_URL || url.startsWith(`${MEMORIES_URL}?`),
    (list) => (Array.isArray(list) ? fn(list) : list),
  );

/** Saves fields on one memory, optimistically; resolves false when the save failed (a toast says so). */
export function updateMemory(m: Memory, patch: Partial<Memory>): Promise<boolean> {
  return mutate(`${MEMORIES_URL}/${m.id}`, "PATCH", patch, {
    optimistic: (draft) => patchList(draft, (list) => list.map((x) => (x.id === m.id ? { ...x, ...patch } : x))),
    toast: `Couldn't save ${quoted(clipText(memoryText(m)))}.`,
  }).then(
    () => true,
    () => false,
  );
}

/** Still true: the assistant keeps trusting it, and it reads as freshly confirmed. */
export function confirmMemory(m: Memory): Promise<boolean> {
  return updateMemory(m, { last_confirmed: sqliteNow() }).then((ok) => {
    if (ok) toast("Marked as still true", { detail: clipText(memoryText(m), 40) });
    return ok;
  });
}

/** Forget: hidden now, deleted when the Undo toast closes. Closes its Inspector panel. */
export function forgetMemory(m: Memory, panelId: number | null) {
  if (panelId === m.id) closePanel();
  deferCommit(`${MEMORIES_URL}/${m.id}`, "DELETE", undefined, {
    optimistic: (draft) => patchList(draft, (list) => list.filter((x) => x.id !== m.id)),
    toast: `Forgot ${quoted(clipText(memoryText(m), 40))}`,
    error: `Couldn't forget ${quoted(clipText(memoryText(m), 40))}.`,
  });
}

/** Forget all N in a group, behind one Undo. */
export function forgetMemories(list: readonly Memory[], label: string, panelId: number | null) {
  if (panelId !== null && list.some((m) => m.id === panelId)) closePanel();
  const commits = list.map((m) =>
    deferCommit(`${MEMORIES_URL}/${m.id}`, "DELETE", undefined, {
      optimistic: (draft) => patchList(draft, (all) => all.filter((x) => x.id !== m.id)),
      error: `Couldn't forget ${quoted(clipText(memoryText(m), 40))}.`,
    }),
  );
  toast(`Forgot ${pluralize(list.length, "memory", "memories")} about ${label}`, {
    // Each hide saved the list as it was before it, so undoing newest first restores the original.
    actions: [{ label: "Undo", onClick: () => [...commits].reverse().forEach((c) => c.undo()) }],
    onClose: (reason) => {
      if (reason !== "action") commits.forEach((c) => c.commit());
    },
  });
}

/** Re-link every memory in a group to a course or project; a null label unlinks them (You). */
export function relinkMemories(list: readonly Memory[], target: { course_id: number | null; project_id: number | null }, label: string | null) {
  void Promise.all(list.map((m) => updateMemory(m, target))).then((oks) => {
    const done = oks.filter(Boolean).length;
    const n = pluralize(done, "memory", "memories");
    if (done) toast(label ? `Linked ${n} to ${label}` : `Unlinked ${n}`);
  });
}

/** The lists every Memory view reads, from the shared cache. */
export function useMemoryData() {
  const memories = useData<Memory[]>(MEMORIES_URL);
  const courses = useData<Course[]>(COURSES_URL);
  const projects = useData<Project[]>(PROJECTS_URL);
  return { memories, courses: courses.data, projects: projects.data };
}

/** The id of the memory open in the Inspector, if any. */
export function useOpenMemory(): number | null {
  const panel = usePanel();
  return panel.kind === "memory" ? panel.id : null;
}

