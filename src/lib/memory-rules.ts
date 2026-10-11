import type { Memory } from "./types";

/*
 * Which memories the assistant reads on every turn. Shared by the retrieval (lib/memory), the
 * Memory page and the project Decisions log, so every Always mark and the "always considered"
 * count name exactly what the context carries. No database access here: the client imports it.
 */

/** Memories about the user weighted Always that ride along on every turn; past this the most important win. */
export const ALWAYS_LIMIT = 10;
/** The importance from which a memory is weighted Always. */
const ALWAYS_AT = 0.8;

/** A memory about the user rather than a course: no course, and not a syllabus fact left without one. */
export function aboutUser(m: Pick<Memory, "course_id" | "source">): boolean {
  return m.course_id == null && m.source !== "syllabus";
}

/**
 * Weighted to be in every turn's context: a memory about the user that is a preference or weighted
 * 0.8 and up. Course facts at the same weight come in only when the message or the coming days touch
 * them. Past ALWAYS_LIMIT such memories, alwaysIds says which ones make it.
 */
export function alwaysConsidered(m: Pick<Memory, "course_id" | "source" | "type" | "importance">): boolean {
  return aboutUser(m) && (m.type === "preference" || m.importance >= ALWAYS_AT);
}

/**
 * The memories read on every turn: those alwaysConsidered, the most important first (a preference
 * counts as Always whatever its stored weight), then the most recently confirmed, up to
 * ALWAYS_LIMIT. The same set whatever the message, so the Memory page marks exactly these Always;
 * one past the limit still comes in when a message touches it.
 */
export function alwaysIds(memories: readonly Pick<Memory, "id" | "course_id" | "source" | "type" | "importance" | "last_confirmed">[]): Set<number> {
  const weight = (m: Pick<Memory, "type" | "importance">) => (m.type === "preference" ? Math.max(m.importance, ALWAYS_AT) : m.importance);
  // A row still being saved may lack its stamp; it counts as the oldest.
  const stamp = (s: string | null | undefined) => s ?? "";
  return new Set(
    memories
      .filter(alwaysConsidered)
      .sort((a, b) => weight(b) - weight(a) || stamp(b.last_confirmed).localeCompare(stamp(a.last_confirmed)) || b.id - a.id)
      .slice(0, ALWAYS_LIMIT)
      .map((m) => m.id),
  );
}
