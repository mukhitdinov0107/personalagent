import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import { materializePrep, planDates, prepSummaries, removePrep, unplannedAssessments } from "../src/lib/prep";
import * as repo from "../src/lib/repo";
import { addDays, isoDate } from "../src/lib/time";
import type { Assessment, Course, Task } from "../src/lib/types";

const NOW = new Date(2026, 9, 9, 10, 0); // Fri Oct 9 2026, 10:00 local
const day = (n: number) => isoDate(addDays(NOW, n));

function step(assessmentId: number, position: number, title: string, daysBefore: number) {
  const info = db()
    .prepare(`INSERT INTO prep_steps (assessment_id, position, title, days_before, estimate_min, energy) VALUES (?, ?, ?, ?, 60, 'high')`)
    .run(assessmentId, position, title, daysBefore);
  return Number(info.lastInsertRowid);
}

test("planDates: on-time steps land on due − days_before, never on the due day", () => {
  assert.deepEqual(planDates([10, 5, 1], "2026-10-30", "2026-10-09"), ["2026-10-20", "2026-10-25", "2026-10-29"]);
  assert.deepEqual(planDates([0], "2026-10-30", "2026-10-09"), ["2026-10-29"], "0 means the day before");
});

test("planDates: a plan made late squeezes its missed steps from today, two a day at most", () => {
  // Due in 4 days; steps 10, 7, 4 and 2 days before. 10 and 7 are already past.
  const out = planDates([10, 7, 4, 2], "2026-10-13", "2026-10-09");
  assert.deepEqual(out, ["2026-10-09", "2026-10-09", "2026-10-10", "2026-10-11"], "today's on-time step moves to tomorrow rather than make three today");
  // Due tomorrow: only today is left, and no step is dropped while a day is (final re-verification, value_real-8).
  const tight = planDates([14, 10, 7, 3, 2], "2026-10-10", "2026-10-09");
  assert.deepEqual(tight, ["2026-10-09", "2026-10-09", "2026-10-09", "2026-10-09", "2026-10-09"]);
  // Due today or already past: too late for any of it.
  assert.deepEqual(planDates([3, 1], "2026-10-09", "2026-10-09"), [null, null]);
});

test("planDates: missed steps spread over the free days before the first on-time step", () => {
  // Due in 20 days; steps 25, 24, 23 (missed) and 5 (on time on the 24th).
  const out = planDates([25, 24, 23, 5], "2026-10-29", "2026-10-09");
  assert.deepEqual(out, ["2026-10-09", "2026-10-14", "2026-10-19", "2026-10-24"], "15 free days (to the 23rd) split in thirds");
});

test("materializePrep: schedules steps within two weeks, waits on the rest, closes done work", () => {
  const course = repo.insert<Course>("courses", { code: "CCT 211", name: "UI Programming" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm", due_at: `${day(20)}T18:00`, weight: 20, status: "upcoming" });
  const quiz = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "quiz", title: "Quiz 3", due_at: day(5), weight: 2, status: "done" });
  const s1 = step(exam.id, 0, "Review weeks 1–3: layouts", 10);
  const s2 = step(exam.id, 1, "Practice the sample midterm", 2);
  const s3 = step(quiz.id, 0, "Skim week 5 slides", 1);

  const created = materializePrep(NOW);
  assert.equal(created.length, 1, "only the step 10 days before a midterm 20 days out is within two weeks");
  const t = repo.get<Task>("tasks", created[0])!;
  assert.equal(t.title, "Review weeks 1–3: layouts");
  assert.equal(t.scheduled_for, day(10));
  assert.equal(t.deadline, null, "a prep task is planned on its day and has no deadline; the item keeps its own date");
  assert.equal(t.assessment_id, exam.id);
  assert.equal(t.course_id, course.id);
  assert.equal(t.priority, 2, "an exam ranks High");
  assert.equal(t.ai_notes, "Prep step 1 of 2 for “Midterm”.");

  const row = (id: number) => db().prepare(`SELECT task_id, scheduled_at FROM prep_steps WHERE id = ?`).get(id) as { task_id: number | null; scheduled_at: string | null };
  assert.equal(row(s1).task_id, t.id);
  assert.equal(row(s2).scheduled_at, null, "the later step waits");
  assert.ok(row(s3).scheduled_at && row(s3).task_id === null, "a done item's steps close without a task");

  const kinds = db().prepare(`SELECT kind FROM activity WHERE task_id = ?`).all(t.id) as { kind: string }[];
  assert.deepEqual(kinds.map((k) => k.kind), ["prep_scheduled"], "planned prep never counts as tasks the person added");

  assert.deepEqual(materializePrep(NOW), [], "a second pass the same day creates nothing");
  const later = materializePrep(addDays(NOW, 10));
  assert.equal(later.length, 1, "ten days on, the practice step is within reach");
  assert.equal(repo.get<Task>("tasks", later[0])!.scheduled_for, day(18));

  // A deleted prep task doesn't come back: its step is already closed.
  repo.remove("tasks", later[0]);
  assert.deepEqual(materializePrep(addDays(NOW, 11)), []);

  const summary = prepSummaries(course.id, NOW).find((p) => p.assessment_id === exam.id)!;
  assert.equal(summary.steps, 2);
});

test("removePrep: takes back untouched prep tasks and keeps the ones already started", () => {
  const course = repo.insert<Course>("courses", { code: "CCT 219", name: "Media Economics" });
  const test2 = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Term Test 2", due_at: day(6), weight: 25, status: "upcoming" });
  const a = step(test2.id, 0, "Review chapters 4–6", 5);
  const b = step(test2.id, 1, "Do the practice questions", 2);
  const [ta, tb] = materializePrep(NOW, [test2.id]);
  repo.updateTask(tb, { status: "in_progress", started_at: new Date().toISOString() });

  removePrep([a, b]);
  assert.equal(repo.get("tasks", ta), undefined, "untouched prep task removed");
  assert.ok(repo.get("tasks", tb), "a started task stays");
  assert.equal((db().prepare(`SELECT COUNT(*) n FROM prep_steps WHERE assessment_id = ?`).get(test2.id) as { n: number }).n, 0);
});

test("unplannedAssessments: upcoming dated work from tomorrow on, until it has been planned", () => {
  const course = repo.insert<Course>("courses", { code: "CCT 224", name: "Org Studies" });
  const essay = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "project", title: "Essay proposal", due_at: day(14), weight: 15, status: "upcoming" });
  repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Final exam", due_at: null, weight: 35, status: "upcoming" });
  repo.insert<Assessment>("assessments", { course_id: course.id, kind: "quiz", title: "Quiz today", due_at: day(0), weight: 1, status: "upcoming" });
  const ids = () => unplannedAssessments(course.id, NOW).map((x) => x.title);
  assert.deepEqual(ids(), ["Essay proposal"], "undated and due-today items are left out");
  db().prepare(`UPDATE assessments SET prep_planned_at = datetime('now') WHERE id = ?`).run(essay.id);
  assert.deepEqual(ids(), []);
});

test("syllabus Undo takes back the prep it planned and unmarks matched items", async () => {
  const { applySyllabus, undoImport } = await import("../src/lib/syllabus");
  const r = applySyllabus(
    {
      course: { code: "CCT 203", name: "Research Methods", term: null, professor: null, professor_contact: null, office_hours: null, schedule: null, location: null, difficulty: 3 },
      grading: [],
      assessments: [{ kind: "exam", title: "Mid-Term Test", due_date: day(8), due_time: null, weight: 20, topics: "Weeks 1–5", notes: null }],
      schedule: [],
      policies: [],
      textbooks: [],
      memories: [],
      warnings: [],
    },
    "cct203.pdf",
    null,
  );
  const exam = r.assessments_created[0];
  const s = step(exam, 0, "Review weeks 1–5", 4);
  db().prepare(`UPDATE assessments SET prep_planned_at = datetime('now') WHERE id = ?`).run(exam);
  const tasks = materializePrep(NOW, [exam]);
  assert.equal(tasks.length, 1);
  const stored = { ...r, prep_steps_created: [s], prep_tasks_created: tasks, prep_planned: [exam] };
  const info = db().prepare(`INSERT INTO documents (filename, mime, size, path, status, result) VALUES ('cct203.pdf','application/pdf',1,'','imported',?)`).run(JSON.stringify(stored));
  undoImport(Number(info.lastInsertRowid));
  assert.equal(repo.get("tasks", tasks[0]), undefined, "prep task removed with the import");
  assert.equal(repo.get("courses", r.course_id), undefined, "and the course it created, now empty");
});
