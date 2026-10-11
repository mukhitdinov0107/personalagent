import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import * as repo from "../src/lib/repo";
import { applySyllabus, type SyllabusData } from "../src/lib/syllabus";
import { addDays, isoDate } from "../src/lib/time";
import type { Assessment, Course, Memory } from "../src/lib/types";

const future = isoDate(addDays(new Date(), 20));
const past = isoDate(addDays(new Date(), -10));

const data = (over: Partial<SyllabusData> = {}): SyllabusData => ({
  course: { code: "CSC 373H1", name: "Algorithm Design", term: "Fall", professor: "Prof. Okafor", professor_contact: null, office_hours: "Tue 14:00", schedule: "Mon/Wed 15:00", location: "MS 2158", difficulty: 4 },
  grading: [{ component: "Midterm", weight: 25, details: null }],
  assessments: [
    { kind: "exam", title: "Midterm test", due_date: future, due_time: "15:00", weight: 25, topics: "Weeks 1–6", notes: null },
    { kind: "assignment", title: "Problem Set 1", due_date: past, due_time: "23:59", weight: 6, topics: null, notes: null },
    { kind: "exam", title: "Final exam", due_date: null, due_time: null, weight: 45, topics: null, notes: null },
  ],
  schedule: [{ when: "Week 1", topics: "Divide and conquer", readings: null }],
  policies: [{ topic: "Late work", rule: "−10% per day" }],
  textbooks: ["Kleinberg & Tardos"],
  memories: [
    { type: "fact", content: "CSC 373 late policy: problem sets lose 10% per day up to 2 days.", importance: 0.9 },
    { type: "fact", content: "Office hours are Tuesdays 14:00–15:30.", importance: 0.6 },
  ],
  warnings: ["Final exam date TBA"],
  ...over,
});

test("syllabus import: creates course, assessments, memories; handles past and undated items", () => {
  const r = applySyllabus(data(), "syllabus.pdf", null);
  assert.ok(r.course_created);
  const course = repo.get<Course>("courses", r.course_id)!;
  assert.equal(course.code, "CSC 373H1");
  assert.match(course.notes!, /--- Syllabus[\s\S]*Late work: −10% per day[\s\S]*--- end syllabus ---/);
  const as = repo.list<Assessment>("assessments", "course_id = ?", [course.id]);
  assert.equal(as.length, 3);
  assert.equal(as.find((a) => a.title === "Midterm test")!.due_at, `${future}T15:00`);
  assert.equal(as.find((a) => a.title === "Problem Set 1")!.status, "upcoming", "already-past work isn't assumed done: University asks under Past due");
  assert.deepEqual(r.undated, ["Final exam"]);
  const mems = repo.list<Memory>("memories", "course_id = ?", [course.id]);
  assert.equal(mems.length, 2);
  assert.ok(mems.some((m) => m.content === "CSC 373 late policy: problem sets lose 10% per day up to 2 days."), "no doubled prefix when the short code is present");
  assert.ok(mems.some((m) => m.content.startsWith("CSC 373H1: Office hours")), "prefix added when the course isn't named");
});

test("syllabus re-import: matches the course, skips rephrased facts, keeps user edits, undo restores", async () => {
  const { undoImport } = await import("../src/lib/syllabus");
  const course = repo.list<Course>("courses")[0];
  repo.update("courses", course.id, { location: "My own note", notes: "My notes\n\n" + course.notes });
  const r = applySyllabus(
    data({
      course: { ...data().course, code: "csc373h1", location: "Somewhere else" },
      memories: [{ type: "fact", content: "CSC 373 late policy: problem sets lose 10% per day, up to 2 days max.", importance: 0.9 }],
    }),
    "v2.pdf",
    null,
  );
  assert.equal(r.course_id, course.id, "matched by normalized code");
  assert.equal(r.assessments_created.length, 0);
  assert.equal(r.memories_created.length, 0, "rephrased duplicate skipped");
  const after = repo.get<Course>("courses", course.id)!;
  assert.equal(after.location, "My own note", "never overwrites user values");
  assert.ok(after.notes!.startsWith("My notes"));
  assert.equal(after.notes!.match(/--- Syllabus/g)!.length, 1, "old syllabus block replaced, not duplicated");

  // Undo the first import entirely via a stored document row
  const r1 = applySyllabus(data({ course: { ...data().course, code: "MAT 223", name: "Linear Algebra" }, memories: [{ type: "fact", content: "MAT 223 has weekly problem sets.", importance: 0.6 }] }), "mat.pdf", null);
  const info = db().prepare(`INSERT INTO documents (filename, mime, size, path, status, result) VALUES ('mat.pdf','application/pdf',1,'','imported',?)`).run(JSON.stringify(r1));
  undoImport(Number(info.lastInsertRowid));
  assert.equal(repo.get("courses", r1.course_id), undefined, "created course removed");
  assert.equal(repo.list("memories", "course_id = ?", [r1.course_id]).length, 0);
});
