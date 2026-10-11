// How a course reads in one line, everywhere (University, the palette, setup, the assistant's
// context): its code, then its name only when the name says something the code doesn't. A course
// filed from its code alone (setup took "CCT203" as both) reads "CCT203", never "CCT203 CCT203".
// Pure, so client and server share it.

import type { Course } from "./types";

const letters = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** The name to show beside the code, or null when it would only repeat it. */
export const courseName = (c: Pick<Course, "code" | "name">): string | null =>
  c.code?.trim() && letters(c.name) !== letters(c.code) ? c.name : null;

/** "CSC 263 Data Structures", or the one of them a course has. */
export const courseTitle = (c: Pick<Course, "code" | "name">): string => [c.code?.trim() || c.name, courseName(c)].filter(Boolean).join(" ");
