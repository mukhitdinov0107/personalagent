// Classes as commitments (docs/DESIGN.md §5.4, classes): a course's weekly meetings (lib/timetable,
// from its schedule and the dates in its syllabus notes) become class events for the term, so the
// free window, the nudges, Plan my day, the spine and the calendar all see the student in class.
// They are local events (source_id NULL, so calendar sync never touches them) of kind 'class',
// linked to the course, marked origin 'syllabus' and keyed by uid: writing them again updates the
// same rows and nothing else. A class a connected calendar (or the person) already has at that time
// isn't added twice. The syllabus's dated to-dos become the course's tasks here too. Server only.

import { createHash } from "crypto";
import { courseCodesOf, eventCourse } from "./calendar";
import { db } from "./db";
import { normalizeHm, shiftDay } from "./day";
import * as repo from "./repo";
import { norm } from "./syllabus-match";
import { isoDate } from "./time";
import {
  chosenSection,
  classDates,
  classLabel,
  classOccurrences,
  meetingLabel,
  meetingLocation,
  notesTodos,
  ownMeetings,
  parseSchedule,
  sameTodo,
  sectionChoices,
  sectionCode,
  sectionCodes,
  withSection,
  type ClassDates,
  type Meeting,
  type MeetingKind,
} from "./timetable";
import type { Task } from "./types";

/** events.origin of a class made from a course's schedule. */
export const CLASS_ORIGIN = "syllabus";
/** The settings row holding, per course, what its classes were last made from: {courseId: key}. */
const MADE = "classes_made";

type CourseRow = { id: number; code: string | null; name: string; schedule: string | null; location: string | null; notes: string | null; section: string | null };
type Timed = { title: string; start_at: string; end_at: string | null; course_id: number | null };
type Row = { uid: string; title: string; start_at: string; end_at: string; location: string | null; notes: string };

/** A course's classes as they stand, for University (GET /api/classes). */
export type CourseClasses = {
  course_id: number;
  /** Classes on the calendar made from the course's schedule. */
  count: number;
  /** The first and last of them, local "YYYY-MM-DDTHH:MM". */
  first: string | null;
  last: string | null;
  /** Classes of this course the calendar already has from elsewhere in the term (a connected timetable), left as they are. */
  covered: number;
  /** Kinds the course offers several sections of: the options, and the one chosen (null until it is). */
  choices: { kind: MeetingKind; chosen: string | null; options: { code: string; label: string }[] }[];
  /** Why there are none: no meeting times in the schedule it can read, or no term dates in the syllabus notes. */
  missing: "times" | "dates" | null;
};

type Plan = { meetings: Meeting[]; all: Meeting[]; dates: ClassDates | null; taken: Timed[] };

const COURSE_COLUMNS = "id, code, name, schedule, location, notes, section";

/** The course's classes from elsewhere in the term (a connected timetable, or added by hand): linked to it, or naming its code. */
function takenTimes(c: CourseRow, dates: ClassDates): Timed[] {
  const codes = courseCodesOf([c]);
  const rows = db()
    .prepare(
      `SELECT title, start_at, end_at, course_id FROM events
        WHERE kind = 'class' AND (origin IS NULL OR origin != ?) AND length(start_at) > 10 AND start_at >= ? AND start_at < ?
          AND (course_id = ? OR course_id IS NULL)`,
    )
    .all(CLASS_ORIGIN, dates.first, shiftDay(dates.last, 1), c.id) as Timed[];
  return rows.filter((e) => e.course_id === c.id || eventCourse(e.title, codes) === c.id);
}

function planOf(c: CourseRow): Plan {
  const all = parseSchedule(c.schedule);
  const dates = all.length ? classDates(c.notes) : null;
  const meetings = ownMeetings(all, c.section).meetings;
  return { all, meetings, dates, taken: dates && meetings.length ? takenTimes(c, dates) : [] };
}

/** What the classes are made from; a change means they are written again. */
const keyOf = (c: CourseRow, p: Plan) =>
  createHash("sha1")
    .update(JSON.stringify([classLabel(c), c.location, p.meetings, p.dates, p.taken.map((e) => [e.start_at, e.end_at])]))
    .digest("hex");

function rowsOf(c: CourseRow, p: Plan): Row[] {
  if (!p.dates || !p.meetings.length) return [];
  const label = classLabel(c);
  return classOccurrences(p.meetings, p.dates, p.taken).map((o) => ({
    uid: `class:${c.id}:${o.key}`,
    title: `${label} ${o.meeting.kind}`,
    start_at: o.start,
    end_at: o.end,
    location: meetingLocation(o.meeting, c.location),
    notes: `${o.meeting.section ? `Section ${o.meeting.section}. ` : ""}From the course schedule in University, where you can change it.`,
  }));
}

/** Writes a course's classes: the same uid updates its row, a new one is added, one no longer made is removed. */
function writeRows(courseId: number, rows: readonly Row[]) {
  const d = db();
  const existing = new Map(
    (d.prepare(`SELECT id, uid, title, start_at, end_at, location, notes FROM events WHERE origin = ? AND course_id = ?`).all(CLASS_ORIGIN, courseId) as (Row & { id: number })[]).map(
      (r) => [r.uid, r],
    ),
  );
  const insert = d.prepare(
    `INSERT INTO events (title, start_at, end_at, location, kind, notes, course_id, uid, origin) VALUES (?, ?, ?, ?, 'class', ?, ?, ?, ?)`,
  );
  const update = d.prepare(`UPDATE events SET title = ?, start_at = ?, end_at = ?, location = ?, notes = ?, kind = 'class' WHERE id = ?`);
  for (const r of rows) {
    const old = existing.get(r.uid);
    existing.delete(r.uid);
    if (!old) insert.run(r.title, r.start_at, r.end_at, r.location, r.notes, courseId, r.uid, CLASS_ORIGIN);
    else if (old.title !== r.title || old.start_at !== r.start_at || old.end_at !== r.end_at || old.location !== r.location || old.notes !== r.notes)
      update.run(r.title, r.start_at, r.end_at, r.location, r.notes, old.id);
  }
  const drop = d.prepare(`DELETE FROM events WHERE id = ?`);
  for (const old of existing.values()) drop.run(old.id);
}

function readMade(): Record<string, string> {
  const raw = (db().prepare(`SELECT value FROM settings WHERE key = ?`).get(MADE) as { value: string } | undefined)?.value;
  try {
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}
const saveMade = (made: Record<string, string>) =>
  db().prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(MADE, JSON.stringify(made));

/**
 * The sections a course's syllabus file names ("…_CCT260H5_F_PRA_0103.pdf" is PRA0103) while its
 * sections are still to choose: one of each kind, from the newest file that names one, however many
 * files name others. Null when there is nothing to take. Read only.
 */
function sectionInFiles(c: CourseRow): string | null {
  if (c.section) return null;
  const pending = ownMeetings(parseSchedule(c.schedule), null).pending;
  if (!pending.length) return null;
  const files = db().prepare(`SELECT filename FROM documents WHERE course_id = ? AND status = 'imported' ORDER BY id DESC`).all(c.id) as { filename: string }[];
  const named = pending.flatMap((p) => {
    for (const f of files) {
      const code = sectionCodes(f.filename).find((x) => p.sections.some((s) => s.code === x));
      if (code) return [code];
    }
    return [];
  });
  return named.length ? named.join(" ") : null;
}

/** A course whose sections are still to choose takes the ones its syllabus file names (sectionInFiles), once: University's section picker changes it. */
function sectionFromFiles(c: CourseRow): CourseRow {
  const section = sectionInFiles(c);
  if (!section) return c;
  db().prepare(`UPDATE courses SET section = ? WHERE id = ?`).run(section, c.id);
  return { ...c, section };
}

// ---------- Syllabus to-dos ----------

/** The settings row that says the to-dos in syllabus notes imported earlier were read: {at, tasks}. */
const TODOS_READ = "syllabus_todos_read";

/**
 * A syllabus's dated to-dos as the course's tasks (created_by 'syllabus'), due when it says. Past
 * ones, one on a day that doesn't exist ("Nov 31", which the database would refuse), and one the
 * course already has a task for (the same words for that day, from an earlier import or the
 * student's own, in any state), are skipped. Returns the new tasks' ids.
 */
export function addCourseTodos(
  courseId: number,
  label: string,
  todos: readonly { title: string; date: string; time: string | null; notes?: string | null }[],
): number[] {
  const today = isoDate();
  const have = repo.list<Task>("tasks", "course_id = ?", [courseId]).map((t) => ({ title: t.title, day: t.deadline?.slice(0, 10) ?? null }));
  const created: number[] = [];
  for (const t of todos) {
    const title = t.title.trim();
    const time = normalizeHm(t.time);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date) || !repo.isDateValue(t.date) || t.date < today || !title) continue;
    if (have.some((h) => norm(h.title) === norm(title) || sameTodo(h, { title, day: t.date }))) continue;
    const task = repo.createTask({ title, course_id: courseId, deadline: time ? `${t.date}T${time}` : t.date, description: t.notes?.trim() || `From the ${label} syllabus.` });
    db().prepare(`UPDATE tasks SET created_by = 'syllabus' WHERE id = ?`).run(task.id);
    have.push({ title, day: t.date });
    created.push(task.id);
  }
  return created;
}

/**
 * Once per database: the dated to-dos in syllabus notes imported before the importer read them
 * (lib/timetable notesTodos, "complete class SurveyMonkey survey before noon Oct 14") become the
 * course's tasks, as an import makes them now. The settings row keeps the tasks it added.
 */
function readNotesTodos() {
  const d = db();
  if (d.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(TODOS_READ)) return;
  const tasks: number[] = [];
  for (const c of d.prepare(`SELECT ${COURSE_COLUMNS} FROM courses ORDER BY id`).all() as CourseRow[]) {
    const todos = notesTodos(c.notes);
    if (todos.length) tasks.push(...addCourseTodos(c.id, classLabel(c), todos));
  }
  d.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`).run(TODOS_READ, JSON.stringify({ at: new Date().toISOString(), tasks }));
}

// ---------- Keeping classes current ----------

/**
 * Keeps every course's classes in step with its schedule, section and syllabus dates: a course
 * whose inputs changed since its classes were made gets them written again, and classes of a
 * deleted course go. Cheap when nothing changed (the inputs are compared, not the classes), so
 * the free window, the calendar and University call it on read; a class the person deleted stays
 * deleted until the course's schedule changes. The first call also reads the to-dos in syllabus
 * notes imported before to-dos were (readNotesTodos).
 *
 * When nothing changed it only reads, so a read never takes the write lock; a change is written in
 * an immediate transaction, which waits its turn behind a second server on this database (next
 * dev beside next start) where a deferred one, reading first, would fail with "database is locked".
 */
export function ensureClasses(): void {
  const d = db();
  if (d.transaction(classesCurrent)()) return;
  d.transaction(() => {
    readNotesTodos();
    d.prepare(`DELETE FROM events WHERE origin = ? AND (course_id IS NULL OR course_id NOT IN (SELECT id FROM courses))`).run(CLASS_ORIGIN);
    const made = readMade();
    const next: Record<string, string> = {};
    for (const row of d.prepare(`SELECT ${COURSE_COLUMNS} FROM courses`).all() as CourseRow[]) {
      const c = sectionFromFiles(row);
      const p = planOf(c);
      const key = keyOf(c, p);
      next[c.id] = key;
      if (made[c.id] !== key) writeRows(c.id, rowsOf(c, p));
    }
    if (JSON.stringify(next) !== JSON.stringify(made)) saveMade(next);
  }).immediate();
}

/**
 * Whether ensureClasses would leave everything as it is: the old notes' to-dos read, no classes of
 * a deleted course, no section to take from a file, and every course's classes made from its
 * inputs as they stand. Read only.
 */
function classesCurrent(): boolean {
  const d = db();
  if (!d.prepare(`SELECT 1 FROM settings WHERE key = ?`).get(TODOS_READ)) return false;
  if (d.prepare(`SELECT 1 FROM events WHERE origin = ? AND (course_id IS NULL OR course_id NOT IN (SELECT id FROM courses)) LIMIT 1`).get(CLASS_ORIGIN)) return false;
  const made = readMade();
  const courses = d.prepare(`SELECT ${COURSE_COLUMNS} FROM courses`).all() as CourseRow[];
  return Object.keys(made).length === courses.length && courses.every((c) => !sectionInFiles(c) && made[c.id] === keyOf(c, planOf(c)));
}

/**
 * Writes one course's classes now (after an import, its undo, or a section change), whatever was
 * made before, and returns where they stand. A course that is gone has its classes removed.
 */
export function syncCourseClasses(courseId: number): CourseClasses | null {
  const d = db();
  return d.transaction(() => {
    const row = d.prepare(`SELECT ${COURSE_COLUMNS} FROM courses WHERE id = ?`).get(courseId) as CourseRow | undefined;
    const made = readMade();
    if (!row) {
      d.prepare(`DELETE FROM events WHERE origin = ? AND (course_id = ? OR course_id IS NULL)`).run(CLASS_ORIGIN, courseId);
      delete made[courseId];
      saveMade(made);
      return null;
    }
    const c = sectionFromFiles(row);
    const p = planOf(c);
    writeRows(c.id, rowsOf(c, p));
    made[c.id] = keyOf(c, p);
    saveMade(made);
    return statusOf(c, p);
  }).immediate(); // reads, then writes (see ensureClasses)
}

function statusOf(c: CourseRow, p: Plan): CourseClasses {
  const span = db()
    .prepare(`SELECT COUNT(*) AS n, MIN(start_at) AS first, MAX(start_at) AS last FROM events WHERE origin = ? AND course_id = ?`)
    .get(CLASS_ORIGIN, c.id) as { n: number; first: string | null; last: string | null };
  return {
    course_id: c.id,
    count: span.n,
    first: span.first,
    last: span.last,
    covered: p.taken.length,
    choices: sectionChoices(p.all).map((choice) => ({
      kind: choice.kind,
      chosen: chosenSection(choice, c.section),
      options: choice.sections.map((s) => ({ code: s.code, label: s.meetings.map((m) => meetingLabel(m, { kind: false })).join(", ") })),
    })),
    missing: !p.all.length ? "times" : !p.dates ? "dates" : null,
  };
}

/** Every course's classes as they stand, after bringing them up to date. */
export function courseClasses(): CourseClasses[] {
  ensureClasses();
  return (db().prepare(`SELECT ${COURSE_COLUMNS} FROM courses ORDER BY id`).all() as CourseRow[]).map((c) => statusOf(c, planOf(c)));
}

/**
 * Puts the student in section `code` of its kind ("PRA0102" replaces PRA0101) and writes the
 * course's classes for it. Null when the course is gone; an error sentence when the course has no
 * such section.
 */
export function chooseSection(courseId: number, code: string): CourseClasses | { error: string } | null {
  const row = db().prepare(`SELECT ${COURSE_COLUMNS} FROM courses WHERE id = ?`).get(courseId) as CourseRow | undefined;
  if (!row) return null;
  const wanted = sectionCode(code);
  const all = parseSchedule(row.schedule);
  if (!wanted || !sectionChoices(all).some((c) => c.sections.some((s) => s.code === wanted))) return { error: `${code} isn't one of this course's sections.` };
  db().prepare(`UPDATE courses SET section = ? WHERE id = ?`).run(withSection(row.section, wanted, all), courseId);
  return syncCourseClasses(courseId);
}

