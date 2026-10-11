"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ComboboxOption } from "@/components/ui/Combobox";
import { AreaDot } from "@/components/ui/glyphs";
import { taskAlignment } from "@/lib/alignment";
import { areaOf, areaOfTask, type Area } from "@/lib/area";
import { useData } from "@/lib/client";
import { PRIORITY_WORDS, priorityLabel } from "@/lib/format";
import { recurrenceLabel } from "@/lib/recurrence";
import type { Assessment, Course, Goal, Project, ScoredTask, Task } from "@/lib/types";

// Words for every task enum (docs/DESIGN.md §4.9: enums render as words) and the lookups that turn
// ids into names and areas. Shared by TaskRow, TaskInspector, TaskComposer and AddTaskRow.

export type AnyTask = Task | ScoredTask;

// ---------- Enums as words ----------

// The words live in lib/format (isomorphic), so approval lines (assistant/humanize) say the same.
export { priorityLabel };

/** P1–P5 as words, with the P number as a quiet hint for people who type "p2". */
export const PRIORITY_OPTIONS: ComboboxOption<number>[] = [1, 2, 3, 4, 5].map((n) => ({
  value: n,
  label: PRIORITY_WORDS[n],
  hint: `P${n}`,
  keywords: `p${n}`,
}));

export const STATUS_LABEL: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
  cancelled: "Cancelled",
};
export const STATUS_OPTIONS: ComboboxOption<string>[] = Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }));

export type Energy = "low" | "medium" | "high";
export const ENERGY_OPTIONS: { value: Energy; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];
export const energyLabel = (e: string | null | undefined) => ENERGY_OPTIONS.find((o) => o.value === e)?.label ?? "Not set";

export const DIFFICULTY_OPTIONS = (["1", "2", "3", "4", "5"] as const).map((value) => ({ value, label: value }));

const REPEATS: [string, string][] = [
  ["daily", "Every day"],
  ["weekdays", "Weekdays"],
  ["weekly", "Every week"],
  ["biweekly", "Every 2 weeks"],
  ["monthly", "Every month"],
];

/** "Never", "Every day", "Weekdays", "Every Mon, Wed", "Every 3 days" (lib/recurrence recurrenceLabel). */
export function repeatLabel(rule: string | null | undefined): string {
  return REPEATS.find(([value]) => value === rule)?.[1] ?? recurrenceLabel(rule);
}

/** Repeat rules, keeping an unusual current rule selectable so the picker can show it. */
export function repeatOptions(current?: string | null): ComboboxOption<string | null>[] {
  const options: ComboboxOption<string | null>[] = [{ value: null, label: "Never" }, ...REPEATS.map(([value, label]) => ({ value, label }))];
  if (current && !REPEATS.some(([value]) => value === current)) options.push({ value: current, label: repeatLabel(current) });
  return options;
}

const CATEGORIES = ["feature", "bug", "roadmap", "growth", "marketing", "validation", "study", "admin", "health", "content"];
export const categoryLabel = (c: string | null | undefined) => (c ? c[0].toUpperCase() + c.slice(1) : "None");
export function categoryOptions(current?: string | null): ComboboxOption<string | null>[] {
  const values = current && !CATEGORIES.includes(current) ? [...CATEGORIES, current] : CATEGORIES;
  return [{ value: null, label: "None" }, ...values.map((c) => ({ value: c, label: categoryLabel(c) }))];
}

/** Minutes offered by the estimate pickers. */
export const ESTIMATE_PRESETS = [10, 15, 25, 30, 45, 50, 60, 90, 120, 180, 240];

// ---------- Lookups (ids to names and areas) ----------

export type TaskLookups = {
  projects: readonly Pick<Project, "id" | "name" | "kind" | "goal_id" | "status">[];
  courses: readonly (Pick<Course, "id" | "code" | "name"> & { project_id?: Course["project_id"] })[];
  goals: readonly Pick<Goal, "id" | "title" | "area" | "status">[];
};

const LookupsContext = createContext<TaskLookups | null>(null);

/**
 * Hands rows the projects, courses and goals a page already loaded, so they don't fetch their own.
 * Specimens pass mocked lookups here.
 */
export function TaskLookupsProvider({ value, children }: { value: TaskLookups; children: ReactNode }) {
  return <LookupsContext.Provider value={value}>{children}</LookupsContext.Provider>;
}

const NONE: TaskLookups = { projects: [], courses: [], goals: [] };

/** The provided lookups, or the shared cached /api/data lists (one request each, however many rows ask). */
export function useTaskLookups(): TaskLookups {
  const provided = useContext(LookupsContext);
  const projects = useData<Project[]>(provided ? null : "/api/data/projects").data;
  const courses = useData<Course[]>(provided ? null : "/api/data/courses").data;
  const goals = useData<Goal[]>(provided ? null : "/api/data/goals").data;
  if (provided) return provided;
  return projects || courses || goals
    ? { projects: projects ?? NONE.projects, courses: courses ?? NONE.courses, goals: goals ?? NONE.goals }
    : NONE;
}

/** The context a row shows (§4.7 c4): course code first, else project name, with its area. */
export function taskContext(task: AnyTask, lookups: TaskLookups): { area: Area; label: string | null } {
  const scored = task as Partial<ScoredTask>;
  const course = task.course_id ? lookups.courses.find((c) => c.id === task.course_id) : undefined;
  const project = task.project_id ? lookups.projects.find((p) => p.id === task.project_id) : undefined;
  const label = (course ? (course.code ?? course.name) : scored.course_name) || (project?.name ?? scored.project_name) || null;
  return { area: areaOfTask(task, lookups), label };
}

/**
 * Shelved (lib/priority): its own project is done or archived, so what it left open is not up next
 * and is never offered as a focus session (§5.1, §5.5). The project's status as the page knows it
 * decides; without it, the ranked copy's flag.
 */
export function isShelved(task: AnyTask, lookups: TaskLookups): boolean {
  const project = task.project_id ? lookups.projects.find((p) => p.id === task.project_id) : undefined;
  if (project) return project.status === "done" || project.status === "archived";
  return Boolean((task as Partial<ScoredTask>).shelved);
}

/**
 * The goal a task moves: its own, else its project's, else its course's (shown as inherited), the
 * same answer the ranking uses (lib/alignment.ts).
 */
export function taskGoal(task: AnyTask, lookups: TaskLookups) {
  const { goal, via } = taskAlignment(task, lookups);
  return { goal, inherited: via !== null && via !== "task", via };
}

// ---------- Picker options ----------

export function projectOptions(lookups: TaskLookups, current?: number | null): ComboboxOption<number | null>[] {
  const shown = lookups.projects.filter((p) => p.status === "active" || p.id === current);
  return [
    { value: null, label: "No project" },
    ...shown.map((p) => ({ value: p.id, label: p.name, leading: <AreaDot area={areaOf(p.kind)} size={8} /> })),
  ];
}

export function courseOptions(lookups: TaskLookups): ComboboxOption<number | null>[] {
  return [
    { value: null, label: "No course" },
    ...lookups.courses.map((c) => ({
      value: c.id,
      label: c.code ?? c.name,
      hint: c.code ? c.name : undefined,
      keywords: `${c.name} ${(c.code ?? "").replace(/\s+/g, "")}`,
      leading: <AreaDot area="sea" size={8} />,
    })),
  ];
}

export function goalOptions(lookups: TaskLookups, current?: number | null): ComboboxOption<number | null>[] {
  const shown = lookups.goals.filter((g) => g.status === "active" || g.id === current);
  return [
    { value: null, label: "No goal" },
    ...shown.map((g) => ({ value: g.id, label: g.title, leading: <AreaDot area={areaOf(g.area)} size={8} /> })),
  ];
}

export function assessmentOptions(assessments: readonly Assessment[]): ComboboxOption<number | null>[] {
  return [{ value: null, label: "None" }, ...assessments.map((a) => ({ value: a.id, label: a.title, hint: a.kind[0].toUpperCase() + a.kind.slice(1) }))];
}
