// Which goal a task moves, and through which project (docs/DESIGN.md §4.9 Goal row). Pure and
// isomorphic: the priority engine and the task Inspector read the same answer.

import type { Course, Goal, Project, Task } from "./types";

export type AlignmentLookups<G, P, C> = {
  goals: readonly G[];
  projects: readonly P[];
  courses: readonly C[];
};

export type Alignment<G, P> = {
  goal: G | null;
  /** The project the task works through: its own, else its course's. */
  project: P | null;
  /**
   * How the goal was reached: set on the task, its project's, its course's project's, or the one
   * active education goal for a course task whose course has no goal of its own. Null without a goal.
   */
  via: "task" | "project" | "course" | "education" | null;
};

/**
 * A task's goal: its own, else its project's, else (for a course task) its course's project's, so a
 * "#CSC263" capture or a prep step lines up with the same goal as a task filed under University.
 * A course task with no project goal falls back to the education goal when exactly one is active.
 */
export function taskAlignment<
  G extends Pick<Goal, "id" | "area" | "status">,
  P extends Pick<Project, "id"> & { goal_id?: Project["goal_id"] },
  C extends Pick<Course, "id"> & { project_id?: Course["project_id"] },
>(task: Pick<Task, "goal_id" | "project_id" | "course_id">, lookups: AlignmentLookups<G, P, C>): Alignment<G, P> {
  const goalById = (id: number | null | undefined) => (id ? lookups.goals.find((g) => g.id === id) : undefined);
  const projectById = (id: number | null | undefined) => (id ? lookups.projects.find((p) => p.id === id) : undefined);
  const course = task.course_id ? lookups.courses.find((c) => c.id === task.course_id) : undefined;
  const own = projectById(task.project_id);
  const project = own ?? projectById(course?.project_id) ?? null;

  const goal = goalById(task.goal_id);
  if (goal) return { goal, project, via: "task" };
  const inherited = goalById(project?.goal_id);
  if (inherited) return { goal: inherited, project, via: own ? "project" : "course" };
  if (course) {
    const education = lookups.goals.filter((g) => g.area === "education" && g.status === "active");
    if (education.length === 1) return { goal: education[0], project, via: "education" };
  }
  return { goal: null, project, via: null };
}
