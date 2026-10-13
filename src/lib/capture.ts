import { listOrder } from "./data-query";
import { addedSentence } from "./format";
import { contextLabel, parseCapture, type ParseContext, type ParsedFields } from "./parse";
import { createEntity, list } from "./repo";
import type { Course, Project, Task } from "./types";

/*
 * Quick add in one call (POST /api/capture), for the Mac app: the palette's New task, parsed on the
 * server with the palette's own parser (lib/parse) against the same projects and courses, and
 * created the way the palette's POST /api/data/tasks creates it (repo.createEntity), so the
 * activity log and everything after are the same. The summary is the palette's toast sentence.
 */

export type Capture = {
  title: string;
  fields: ParsedFields;
  /** Each parsed token's label ("Tomorrow", "15m", "CSC 263", "P1"), in the order they were typed. */
  labels: string[];
  /** "Added “Email TA” for tomorrow in CSC 263". */
  summary: string;
  /** The new task; left out on a dry run. */
  task?: Task;
};

/** What the palette parses against: every project and course, in the order /api/data lists them, since an equal match goes to the first. */
function lookups(now: Date): ParseContext {
  return { now, projects: list<Project>("projects", "1=1", [], listOrder("projects")), courses: list<Course>("courses", "1=1", [], listOrder("courses")) };
}

/**
 * Parses `text` as the palette does and, unless `dryRun`, adds the task. Returns an error sentence
 * when nothing is left for a title; throws repo's sentence when the task can't be saved.
 */
export function capture(text: string, { dryRun = false, now = new Date() } = {}): Capture | { error: string } {
  const ctx = lookups(now);
  const { title, tokens, fields } = parseCapture(text, ctx);
  if (!title) return { error: "There's nothing to add. Type what the task is, then any date, estimate or project." };
  const labels = tokens.map((t) => t.label);
  if (dryRun) return { title, fields, labels, summary: addedSentence(title, fields, contextLabel(fields, ctx), now) };
  const task = createEntity("tasks", { ...fields, title }) as Task;
  // Worded from the task as saved, as the palette's toast is.
  return { title, fields, labels, summary: addedSentence(task.title, task, contextLabel(task, ctx), now), task };
}
