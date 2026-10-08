// Life-area identity colors (docs/DESIGN.md §2.3). Area is identity, never state; no area is blue.
// The class helpers return full literal class names so Tailwind generates them.

import type { Goal, Project, Task } from "./types";

export const AREAS = ["sea", "copper", "violet", "rose", "moss", "slate"] as const;
export type Area = (typeof AREAS)[number];

/** Project kinds, goal areas, event and plan-block kinds share one vocabulary without collisions. */
const AREA_BY_KEY = new Map<string, Area>(
  Object.entries({
    university: "sea",
    education: "sea",
    course: "sea",
    class: "sea",
    startup: "copper",
    business: "copper",
    learning: "violet",
    career: "violet",
    content: "rose",
    brand: "rose",
    fitness: "moss",
    health: "moss",
    workout: "moss",
    gym: "moss",
    personal: "slate",
  } as const),
);

/**
 * The area for a project kind, goal area, event kind or plan-block kind ("startup", "health",
 * "class", "gym"). Anything else, including synced calendar events, is slate.
 */
export function areaOf(key: string | null | undefined): Area {
  return (key && AREA_BY_KEY.get(key.toLowerCase())) || "slate";
}

/** A task takes its project's area, else sea for course work, else its goal's area, else slate. */
export function areaOfTask(
  task: Pick<Task, "project_id" | "course_id" | "goal_id">,
  lookup: { projects?: readonly Pick<Project, "id" | "kind">[]; goals?: readonly Pick<Goal, "id" | "area">[] } = {},
): Area {
  const project = task.project_id ? lookup.projects?.find((p) => p.id === task.project_id) : undefined;
  if (project) return areaOf(project.kind);
  if (task.course_id) return "sea";
  const goal = task.goal_id ? lookup.goals?.find((g) => g.id === task.goal_id) : undefined;
  return areaOf(goal?.area);
}

const BAR: Record<Area, string> = {
  sea: "bg-area-sea-bar",
  copper: "bg-area-copper-bar",
  violet: "bg-area-violet-bar",
  rose: "bg-area-rose-bar",
  moss: "bg-area-moss-bar",
  slate: "bg-area-slate-bar",
};

const FILL: Record<Area, string> = {
  sea: "bg-area-sea-fill",
  copper: "bg-area-copper-fill",
  violet: "bg-area-violet-fill",
  rose: "bg-area-rose-fill",
  moss: "bg-area-moss-fill",
  slate: "bg-area-slate-fill",
};

const TEXT: Record<Area, string> = {
  sea: "text-area-sea-text",
  copper: "text-area-copper-text",
  violet: "text-area-violet-text",
  rose: "text-area-rose-text",
  moss: "text-area-moss-text",
  slate: "text-area-slate-text",
};

/** The 3px bar on calendar blocks and the fit strip's commitment segment, and "Time by project" bars. */
export const areaBar = (area: Area) => BAR[area];
/** The tinted fill behind calendar blocks and the commitment segment. */
export const areaFill = (area: Area) => FILL[area];
/** Text that sits on an area fill (calendar block titles). Never list text. */
export const areaText = (area: Area) => TEXT[area];
/** The 6px or 8px identity dot; it uses the bar color. */
export const areaDot = (area: Area) => BAR[area];
