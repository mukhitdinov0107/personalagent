// Course rules that syllabus imports filed before they stopped copying items into rules. Server
// only; it reads the database directly (not through repo, which calls it).

import { dayOfDate } from "./assessmentDates";
import { db } from "./db";
import { repeatsItems } from "./syllabus-match";
import { isoDate } from "./time";
import type { Assessment, Memory } from "./types";

/** The settings row that says past items were reopened, holding their ids: {at, ids}. */
const REOPENED = "syllabus_past_reopened";

/**
 * Every one-time tidy of what earlier syllabus imports left behind, each once per database. Run
 * before anything shows or edits courses, items or memories (the snapshot, the data API's lists,
 * an item's edit), so no page shows the state before it and a person's own change never comes
 * before it.
 */
export function tidyImports(): void {
  reopenImportedPast();
  tidySyllabusRules();
}

/**
 * Once per database: the items earlier imports marked done only because their date had passed
 * before the upload (an import now leaves them upcoming, lib/syllabus) go back to upcoming. So
 * University's Past due asks about each, "handed in or sat?", as it does after an import now,
 * rather than filing a Literature Review still accepted late under Waiting for a grade unasked.
 * Only rows an import created (its result's assessments_created) that are done, ungraded and due
 * before the day they were made. The settings row keeps their ids, and the activity log says so.
 * Returns the ids it reopened.
 */
export function reopenImportedPast(): number[] {
  const d = db();
  if (d.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(REOPENED)) return [];
  // Immediate, and checked again inside: a second server on this database may run it at the same moment.
  return d.transaction(() => {
    if (d.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(REOPENED)) return [];
    const created = new Set<number>();
    for (const doc of d.prepare(`SELECT result FROM documents WHERE status = 'imported' AND result IS NOT NULL`).all() as { result: string }[]) {
      try {
        const ids: unknown = JSON.parse(doc.result)?.assessments_created;
        if (Array.isArray(ids)) for (const id of ids) if (Number.isInteger(id)) created.add(id as number);
      } catch {
        // A result that isn't JSON names nothing.
      }
    }
    const rows = d
      .prepare(`SELECT id, due_at, created_at FROM assessments WHERE status = 'done' AND grade IS NULL AND due_at IS NOT NULL`)
      .all() as Pick<Assessment, "id" | "due_at" | "created_at">[];
    // created_at is SQLite's UTC; the import compared the due day with its own local day.
    const madeOn = (at: string) => isoDate(new Date(`${at.trim().replace(" ", "T")}Z`));
    const ids = rows.filter((r) => created.has(r.id) && (dayOfDate(r.due_at) ?? "9999") < madeOn(r.created_at)).map((r) => r.id);
    const reopen = d.prepare(`UPDATE assessments SET status = 'upcoming' WHERE id = ?`);
    for (const id of ids) reopen.run(id);
    d.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)`).run(REOPENED, JSON.stringify({ at: new Date().toISOString(), ids }));
    if (ids.length)
      d.prepare(`INSERT INTO activity (kind, summary) VALUES ('syllabus_past_reopened', ?)`).run(
        `Moved ${ids.length} ${ids.length === 1 ? "item" : "items"} an earlier syllabus import had marked done to Past due on University, to confirm each was handed in or sat`,
      );
    return ids;
  }).immediate();
}

/** The line under a syllabus block's heading in a course's notes (lib/syllabus notesBlock). */
export const NOTES_PRECEDENCE = "Dates and weights here are as the syllabus gave them. The course's assessments hold the current ones.";

/** The settings row that says the tidy ran, holding what it removed: {at, removed: Memory[]}. */
const TIDIED = "syllabus_rules_tidied";

/** Adds NOTES_PRECEDENCE under every syllabus block heading that lacks it. */
export function withPrecedence(notes: string): string {
  return notes.replace(/(--- Syllabus \([^\n]*\) ---\n)(?!Dates and weights here)/g, `$1${NOTES_PRECEDENCE}\n`);
}

/**
 * Once per database: removes the course rules earlier syllabus imports filed that only repeat an
 * item's date or the grading breakdown (syllabus-match repeatsItems, judged against the course's
 * items as they stand). The items hold those facts, and a copy goes stale when a date moves: the
 * assistant then quotes the old date against the person's own correction. Imports no longer file
 * them (lib/syllabus). The syllabus blocks in course notes gain the line saying the items hold the
 * current dates. The removed rows are kept in the settings row and the activity log counts them.
 * Runs before anything reads memories or moves a date (the snapshot, assessment edits), so a rule
 * is judged against the date it copied. Returns what this call removed.
 */
export function tidySyllabusRules(): Memory[] {
  const d = db();
  if (d.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(TIDIED)) return [];
  // Immediate and checked again: it now also runs from the data API's lists, so two servers on one
  // database can reach it at once (a deferred transaction would fail with SQLITE_BUSY_SNAPSHOT).
  return d.transaction(() => {
    if (d.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(TIDIED)) return [];
    const items = new Map<number, Pick<Assessment, "title" | "due_at" | "weight">[]>();
    for (const a of d.prepare(`SELECT course_id, title, due_at, weight FROM assessments`).all() as Assessment[])
      items.set(a.course_id, [...(items.get(a.course_id) ?? []), a]);
    const rules = d.prepare(`SELECT * FROM memories WHERE source = 'syllabus' AND course_id IS NOT NULL ORDER BY id`).all() as Memory[];
    const removed = rules.filter((m) => repeatsItems(m.content, items.get(m.course_id!) ?? []));
    const drop = d.prepare(`DELETE FROM memories WHERE id = ?`);
    for (const m of removed) drop.run(m.id);

    const setNotes = d.prepare(`UPDATE courses SET notes = ? WHERE id = ?`);
    for (const c of d.prepare(`SELECT id, notes FROM courses WHERE notes LIKE '%--- Syllabus (%'`).all() as { id: number; notes: string }[]) {
      const notes = withPrecedence(c.notes);
      if (notes !== c.notes) setNotes.run(notes, c.id);
    }

    d.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)`).run(TIDIED, JSON.stringify({ at: new Date().toISOString(), removed }));
    if (removed.length)
      d.prepare(`INSERT INTO activity (kind, summary) VALUES ('syllabus_rules_tidied', ?)`).run(
        `Removed ${removed.length} course ${removed.length === 1 ? "rule" : "rules"} from syllabus imports that only repeated an item's date or weight`,
      );
    return removed;
  }).immediate();
}
