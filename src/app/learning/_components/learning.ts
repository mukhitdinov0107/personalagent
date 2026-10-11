// Shared shapes, forms and prompts for /learning (docs/DESIGN.md §5.8).

import type { Field } from "@/components/EntityForm";
import type { LearningBalance } from "@/lib/patterns";
import type { Goal, Project, Resource, Skill, Task } from "@/lib/types";

export type LearningData = {
  projects: Project[];
  tasks: Task[];
  skills: Skill[];
  resources: Resource[];
  /** Last 14 days: building (time on learning tasks) against consuming (time without a task, finished resources). */
  balance: LearningBalance;
};

export const LEARNING_URL = "/api/learning";

export const RESOURCE_KINDS = ["course", "book", "video", "article", "docs", "paper"] as const;
export const kindLabel = (k: string) => (k === "docs" ? "Docs" : k.charAt(0).toUpperCase() + k.slice(1));

export const RESOURCE_STATUS = ["active", "queued", "done", "dropped"] as const;
export type ResourceStatus = (typeof RESOURCE_STATUS)[number];
export const RESOURCE_STATUS_LABEL: Record<ResourceStatus, string> = { active: "Active", queued: "Queue", done: "Done", dropped: "Dropped" };

export const isOpen = (t: Pick<Task, "status">) => t.status === "todo" || t.status === "in_progress";

/**
 * The project's free-text next action, only while it still says something the task list doesn't.
 * With an open task, the first open task is the next action; a done task by the same name (any
 * case) means the note is stale. Either way, nothing.
 */
export function pendingNextAction(p: Pick<Project, "next_action">, tasks: readonly Pick<Task, "title" | "status">[]): string | null {
  const text = p.next_action?.trim();
  if (!text || tasks.some(isOpen)) return null;
  const key = text.toLowerCase();
  return tasks.some((t) => t.status === "done" && t.title.trim().toLowerCase() === key) ? null : text;
}

export const TURN_INTO_BUILD = {
  label: "Turn learning into a build",
  message:
    "Look at my learning goals, skills and resources. Turn the most important learning goal into one small, practical build project with 3–5 concrete tasks (not passive consumption), create them, and tell me the first step.",
  mode: "chat",
};

export function skillFields(projects: readonly Project[]): Field[] {
  return [
    { name: "name", label: "Skill", required: true, half: true },
    { name: "area", label: "Area", half: true },
    { name: "level", label: "Level now (0–5)", type: "number", half: true, min: 0, max: 5 },
    { name: "target_level", label: "Target (0–5)", type: "number", half: true, min: 0, max: 5 },
    { name: "project_id", label: "Learning project", type: "select", options: projects.map((p) => ({ value: p.id, label: p.name })) },
    { name: "notes", label: "Notes", type: "textarea" },
  ];
}

export function resourceFields(skills: readonly Skill[], projects: readonly Project[]): Field[] {
  return [
    { name: "title", label: "Title", required: true },
    { name: "url", label: "Link", placeholder: "https://" },
    { name: "kind", label: "Type", type: "select", required: true, half: true, options: RESOURCE_KINDS.map((k) => ({ value: k, label: kindLabel(k) })) },
    {
      name: "status",
      label: "Status",
      type: "select",
      required: true,
      half: true,
      options: [
        { value: "queued", label: "Queued" },
        { value: "active", label: "Active" },
        { value: "done", label: "Done" },
        { value: "dropped", label: "Dropped" },
      ],
    },
    { name: "skill_id", label: "Skill", type: "select", half: true, options: skills.map((s) => ({ value: s.id, label: s.name })) },
    { name: "project_id", label: "Project", type: "select", half: true, options: projects.map((p) => ({ value: p.id, label: p.name })) },
    { name: "notes", label: "Notes and takeaways", type: "textarea" },
  ];
}

export function learningProjectFields(goals: readonly Goal[]): Field[] {
  return [
    { name: "name", label: "Project", required: true, placeholder: "A small build that puts the skill to use" },
    { name: "goal_id", label: "Moves goal", type: "select", options: goals.map((g) => ({ value: g.id, label: g.title })) },
    { name: "current_focus", label: "Current focus", half: true, placeholder: "The one thing you're pushing on" },
    { name: "next_action", label: "Next action", half: true, placeholder: "The next concrete step" },
    { name: "description", label: "What it builds", type: "textarea" },
  ];
}

/** "docs.vllm.ai" from a link; null when it isn't one. */
export function domainOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
