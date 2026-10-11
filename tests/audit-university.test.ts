import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mock, test } from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UpNext } from "../src/app/university/_components/UpNext";
import { AssistantProvider } from "../src/components/assistant/store";
import { NowBlock } from "../src/components/today/NowBlock";
import { buildContext } from "../src/lib/ai/context";
import { intakeInstructions } from "../src/lib/onboarding";
import { buildSnapshot } from "../src/lib/snapshot";
import { tidySyllabusRules, withPrecedence } from "../src/lib/syllabus-rules";
import {
  assessmentsLeft,
  courseName,
  courseTitle,
  dueDay,
  dueWindowText,
  gradeSentence,
  gradeStatus,
  groupUpNext,
  parseGrade,
  pendingCreate,
  projectedSentence,
  studyWorthy,
  toReach,
  upNextAction,
} from "../src/app/university/_components/data";
import { anthropic } from "../src/lib/ai/model";
import { db } from "../src/lib/db";
import { monthDay } from "../src/lib/format";
import { gradePicture, gradeWeightNote } from "../src/lib/health";
import { unplannedAssessments } from "../src/lib/prep";
import * as repo from "../src/lib/repo";
import { applySyllabus, dueOf, getDocument, importSyllabus, undoImport, type SyllabusData } from "../src/lib/syllabus";
import { courseWords, itemScore, matchItems, repeatsItems, sameRule } from "../src/lib/syllabus-match";
import { addDays, isoDate, parseDate } from "../src/lib/time";
import type { Assessment, Course, Memory } from "../src/lib/types";

// Audit Oct 2026, University cluster: syllabus re-import, date windows, rules, past work, grades
// and copy (docs/DESIGN.md §5.4).

const day = (n: number) => isoDate(addDays(new Date(), n));
type Item = SyllabusData["assessments"][number];
const item = (over: Partial<Item> & Pick<Item, "title">): Item => ({
  kind: "assignment",
  due_date: null,
  due_time: null,
  due_window_start: null,
  due_window_end: null,
  weight: null,
  topics: null,
  notes: null,
  ...over,
});
const syllabus = (over: Partial<SyllabusData> = {}): SyllabusData => ({
  course: { code: "CCT260H5 F", name: "Web Development and Design I", term: "Fall 2026", professor: null, professor_contact: null, office_hours: null, schedule: null, location: null, difficulty: null },
  grading: [],
  assessments: [],
  schedule: [],
  policies: [],
  textbooks: [],
  memories: [],
  warnings: [],
  ...over,
});
const reset = () => {
  for (const t of ["tasks", "prep_steps", "assessments", "memories", "documents", "courses"]) db().prepare(`DELETE FROM ${t}`).run();
};
const items = (courseId: number) => repo.list<Assessment>("assessments", "course_id = ?", [courseId]);
const docRow = (result: unknown) =>
  Number(db().prepare(`INSERT INTO documents (filename, mime, size, path, status, result) VALUES ('x.pdf','application/pdf',1,'','imported',?)`).run(JSON.stringify(result)).lastInsertRowid);

/**
 * Stands in for the assistant: syllabus reads get `read()`, prep plans get `seen.plans` (none by
 * default). Counts both and keeps the reading prompts.
 */
function stubAssistant(read: () => SyllabusData) {
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  const messages = anthropic().beta.messages as unknown as { parse: (req: { messages: { content: unknown }[] }) => Promise<unknown> };
  const original = messages.parse;
  const seen = { reads: 0, prepCalls: 0, prompts: [] as string[], plans: [] as unknown[] };
  messages.parse = async (req) => {
    const content = req.messages[0].content;
    if (Array.isArray(content)) {
      seen.reads++;
      seen.prompts.push(String((content.at(-1) as { text: string }).text));
      return { stop_reason: "end_turn", parsed_output: read() };
    }
    seen.prepCalls++;
    return { stop_reason: "end_turn", parsed_output: { plans: seen.plans } };
  };
  return { seen, restore: () => (messages.parse = original) };
}

// ---------- calendar_university-1: re-import ----------

test("calendar_university-1: re-importing with retitled items updates them; weights stay at 100% and a stated date replaces a provisional one", () => {
  reset();
  const first = syllabus({
    assessments: [
      item({ title: "In Class Labs (Labs 1–8)", weight: 40 }),
      item({ kind: "exam", title: "Midterm Exam (in-class quiz, week 6)", weight: 20, due_window_start: day(9), due_window_end: day(13) }),
      item({ title: "Accessibility Audit", weight: 10, due_window_start: day(37), due_window_end: day(41) }),
      item({ kind: "exam", title: "Final Exam", weight: 30 }),
    ],
  });
  const r1 = applySyllabus(first, "cct260.pdf", null);
  assert.equal(r1.assessments_created.length, 4);
  const midterm = items(r1.course_id).find((a) => a.kind === "exam" && a.due_at)!;

  // The same syllabus read again: the model words every title differently, and the midterm's date is now stated.
  const second = syllabus({
    assessments: [
      item({ title: "In-class labs", weight: 40 }),
      item({ kind: "exam", title: "Midterm Exam", weight: 20, due_date: day(10), due_time: "18:00" }),
      item({ title: "Accessibility Audit & Improvements", weight: 10, due_window_start: day(37), due_window_end: day(41) }),
      item({ kind: "exam", title: "Final exam", weight: 30 }),
    ],
  });
  const r2 = applySyllabus(second, "cct260 v2.pdf", null);
  assert.equal(r2.course_id, r1.course_id);
  assert.deepEqual(r2.assessments_created, [], "no duplicates");
  assert.equal(items(r1.course_id).length, 4);
  assert.equal(gradePicture(items(r1.course_id), 80).listedWeight, 100, "weights still add up to 100%");
  assert.ok(!r2.warnings.some((w) => /add up to/.test(w)));
  const after = repo.get<Assessment>("assessments", midterm.id)!;
  assert.equal(after.due_at, `${day(10)}T18:00`, "the stated date replaces the provisional one");
  assert.equal(after.due_window, null, "and it is no longer provisional");
  assert.deepEqual(r2.undated, ["In Class Labs (Labs 1–8)", "Final Exam"], "undated names the items as they are stored");

  // Undo of the second import puts the provisional date back.
  undoImport(docRow(r2));
  const undone = repo.get<Assessment>("assessments", midterm.id)!;
  assert.equal(undone.due_at, midterm.due_at);
  assert.equal(undone.due_window, midterm.due_window);
});

test("calendar_university-1: matching keeps numbered items apart and pairs one to one", () => {
  const lab = (n: number, d: string) => ({ kind: "assignment", title: `Lab ${n}`, weight: 1.36, due_at: d });
  assert.equal(itemScore(lab(5, "2026-10-12"), lab(6, "2026-10-19")), -Infinity, "Lab 5 is not Lab 6");
  assert.equal(itemScore({ kind: "exam", title: "Term Test 1", weight: 30, due_at: null }, { kind: "exam", title: "Term Test 2", weight: 25, due_at: null }), -Infinity);
  assert.ok(itemScore({ kind: "exam", title: "Midterm Exam", weight: 20, due_at: null }, { kind: "exam", title: "Midterm Exam (in-class quiz, week 6)", weight: 20, due_at: null }) >= 2);
  // Different items that share a word and a weight stay apart.
  assert.ok(itemScore({ kind: "exam", title: "Final exam", weight: 30, due_at: null }, { kind: "project", title: "Final project", weight: 30, due_at: null }) < 2);
  const existing = [
    { id: 1, ...lab(5, "2026-10-12") },
    { id: 2, ...lab(6, "2026-10-19") },
    { id: 3, kind: "exam", title: "Midterm", weight: 20, due_at: "2026-10-20" },
  ];
  const m = matchItems([lab(6, "2026-10-19"), { kind: "exam", title: "Mid-term test", weight: 20, due_at: "2026-10-20" }, lab(7, "2026-11-02")], existing);
  assert.deepEqual([m.get(0)?.id, m.get(1)?.id, m.get(2)?.id], [2, 3, undefined]);
});

test("calendar_university-1: listed weights over 100% are flagged at import", () => {
  reset();
  const r = applySyllabus(
    syllabus({ assessments: [item({ kind: "exam", title: "Midterm", weight: 60 }), item({ kind: "exam", title: "Final", weight: 60 })] }),
    "over.pdf",
    null,
  );
  assert.ok(r.warnings.some((w) => /add up to 120%/.test(w)), r.warnings.join(" "));
  // One sentence for the fact, wherever it shows: the import, the Course Inspector, the assistant (health.ts).
  const note = gradeWeightNote(gradePicture(items(r.course_id), null));
  assert.equal(note, "The listed weights add up to 120%, so each counts a little less. A dropped lowest grade often explains it.");
  assert.ok(r.warnings.includes(note!));
});

// ---------- calendar_university-2: date windows ----------

test("calendar_university-2: a date window gives a provisional date that prep and the calendar can use", () => {
  reset();
  const [s, e] = [day(9), day(13)];
  assert.deepEqual(dueOf(item({ kind: "exam", title: "Midterm", due_window_start: s, due_window_end: e })), { due: s, window: `${s}/${e}` }, "a sitting takes the first day");
  assert.deepEqual(dueOf(item({ title: "Audit", due_window_start: s, due_window_end: e })), { due: e, window: `${s}/${e}` }, "work due in a window takes the last");
  assert.deepEqual(dueOf(item({ kind: "exam", title: "Midterm", due_date: day(10), due_time: "18:00", due_window_start: s, due_window_end: e })), {
    due: `${day(10)}T18:00`,
    window: `${s}/${e}`,
  }, "the student's own day inside the range is used, still provisional");
  assert.deepEqual(dueOf(item({ kind: "exam", title: "Midterm", due_date: day(30), due_window_start: s, due_window_end: e })).due, s, "a day outside the range is ignored");
  assert.deepEqual(dueOf(item({ title: "Essay", due_date: day(5) })), { due: day(5), window: null }, "a stated day is not provisional");

  const r = applySyllabus(syllabus({ assessments: [item({ kind: "exam", title: "Midterm Exam", weight: 20, due_window_start: s, due_window_end: e })] }), "w.pdf", null);
  const midterm = repo.get<Assessment>("assessments", r.assessments_created[0])!;
  assert.equal(midterm.due_at, s);
  assert.equal(midterm.due_window, `${s}/${e}`);
  assert.deepEqual(r.undated, [], "not undated");
  assert.deepEqual(unplannedAssessments(r.course_id).map((a) => a.id), [midterm.id], "Plan prep can plan it");
  const [ds, de] = [parseDate(s)!, parseDate(e)!];
  assert.equal(dueWindowText(midterm), ds.getMonth() === de.getMonth() ? `${monthDay(ds)}–${de.getDate()}` : `${monthDay(ds)} – ${monthDay(de)}`);

  // Setting the date confirms it; an edit that leaves the date alone doesn't.
  repo.updateEntity("assessments", midterm.id, { due_at: s, weight: 25 });
  assert.equal(repo.get<Assessment>("assessments", midterm.id)!.due_window, `${s}/${e}`);
  repo.updateEntity("assessments", midterm.id, { due_at: `${day(10)}T18:00` });
  assert.equal(repo.get<Assessment>("assessments", midterm.id)!.due_window, null);
});

// ---------- calendar_university-20: the same file again ----------

test("calendar_university-20: the same file again is not read twice unless asked", async () => {
  reset();
  const stub = stubAssistant(() => syllabus({ assessments: [item({ kind: "exam", title: "Final Exam", weight: 30 })] }));
  try {
    const file = { buf: Buffer.from("%PDF-1.7 the CCT260 syllabus"), mime: "application/pdf", filename: "cct260.pdf" };
    const first = await importSyllabus(file, null);
    assert.equal(first.status, "imported");
    assert.equal(stub.seen.reads, 1);
    assert.match(first.sha256 ?? "", /^[0-9a-f]{64}$/);

    const again = await importSyllabus(file, null);
    assert.equal(again.already_imported, true);
    assert.equal(again.id, first.id, "the earlier import comes back");
    assert.equal(stub.seen.reads, 1, "nothing was read");
    assert.equal((db().prepare(`SELECT COUNT(*) AS n FROM documents`).get() as { n: number }).n, 1, "and no second Files row");
    assert.equal(getDocument(first.id)?.already_imported, undefined, "the flag is never stored");

    // Named for another course, it is a different import.
    const other = repo.insert<Course>("courses", { code: "CCT 211", name: "UI Programming" });
    const elsewhere = await importSyllabus(file, other.id);
    assert.notEqual(elsewhere.already_imported, true);
    assert.equal(stub.seen.reads, 2);

    const forced = await importSyllabus(file, null, { force: true });
    assert.notEqual(forced.id, first.id);
    assert.equal(stub.seen.reads, 3, "Import again reads it");

    // Once undone, the same file imports again.
    for (const d of [first, elsewhere, forced]) undoImport(d.id);
    const fresh = await importSyllabus(file, null);
    assert.notEqual(fresh.already_imported, true);
    assert.equal(stub.seen.reads, 4);
  } finally {
    stub.restore();
  }
});

test("calendar_university-20: imports from before files were hashed are recognised from their stored file", async () => {
  reset();
  const stub = stubAssistant(() => syllabus());
  try {
    // The user's five imports have no hash: one whose file is kept, one whose file is gone.
    const uploads = path.join(path.dirname(process.env.PERSONAL_OS_DB!), "uploads");
    fs.mkdirSync(uploads, { recursive: true });
    const bytes = Buffer.from("%PDF-1.7 the CCT260 syllabus, imported before hashes");
    const course = repo.insert<Course>("courses", { code: "CCT260H5 F", name: "Web Development and Design I" });
    const old = (file: string) =>
      Number(
        db()
          .prepare(`INSERT INTO documents (kind, course_id, filename, mime, size, path, status, result) VALUES ('syllabus', ?, ?, 'application/pdf', 1, ?, 'imported', '{}')`)
          .run(course.id, path.basename(file), file).lastInsertRowid,
      );
    const kept = path.join(uploads, "4-cis_syllabus_20269_CCT260H5_F_PRA_0103.pdf");
    fs.writeFileSync(kept, bytes);
    const keptId = old(kept);
    const goneId = old(path.join(uploads, "5-gone.pdf"));

    const again = await importSyllabus({ buf: bytes, mime: "application/pdf", filename: "cis_syllabus_20269_CCT260H5_F_PRA_0103.pdf" }, null);
    assert.equal(again.already_imported, true, "the CCT260 PDF sent again is the earlier import");
    assert.equal(again.id, keptId);
    assert.equal(stub.seen.reads, 0, "and is not read");
    assert.match(getDocument(keptId)?.sha256 ?? "", /^[0-9a-f]{64}$/, "its hash is kept from now on");
    assert.equal(getDocument(goneId)?.sha256, "", "a file that's gone is marked, not looked for again");
  } finally {
    stub.restore();
  }
});

test("calendar_university-20: the same file again plans prep for dated items that have none, without reading it", async () => {
  reset();
  const stub = stubAssistant(() => syllabus({ assessments: [item({ kind: "exam", title: "Midterm Exam", weight: 20, due_date: day(10) })] }));
  try {
    const file = { buf: Buffer.from("%PDF-1.7 the CCT260 syllabus, prep"), mime: "application/pdf", filename: "cct260.pdf" };
    const first = await importSyllabus(file, null); // the assistant planned nothing then (a failed or empty plan)
    assert.equal(stub.seen.prepCalls, 1);
    const midterm = items(first.course_id!)[0];
    assert.equal(midterm.prep_planned_at, null);

    stub.seen.plans = [{ assessment_id: midterm.id, steps: [{ title: "Review weeks 1–5", days_before: 2, estimate_min: 60, energy: "medium" }] }];
    const again = await importSyllabus(file, null);
    assert.equal(again.already_imported, true);
    assert.equal(stub.seen.reads, 1, "not read again");
    assert.equal(stub.seen.prepCalls, 2, "but prep is planned");
    assert.deepEqual(again.prep_planned, { items: 1, tasks: 1 });
    assert.ok(repo.get<Assessment>("assessments", midterm.id)!.prep_planned_at);

    // With nothing left to plan, the assistant isn't asked at all.
    const third = await importSyllabus(file, null);
    assert.equal(third.already_imported, true);
    assert.equal(third.prep_planned, undefined);
    assert.equal(stub.seen.prepCalls, 2);
  } finally {
    stub.restore();
  }
});

// ---------- value_real-11, calendar_university-15: rules ----------

test("value_real-11: rules that repeat an item's date or the grading breakdown are not filed; policies are, at 0.6 at most", () => {
  reset();
  const r = applySyllabus(
    syllabus({
      course: { ...syllabus().course, code: "CCT224H5 F", name: "Organizational Studies I" },
      assessments: [
        item({ kind: "exam", title: "Mid-term (Term test 1)", weight: 25, due_date: day(6) }),
        item({ kind: "project", title: "Essay proposal (group)", weight: 15, due_date: day(13) }),
        item({ kind: "project", title: "Final essay (group)", weight: 25, due_date: day(55) }),
        item({ kind: "exam", title: "Final exam", weight: 35 }),
      ],
      memories: [
        { type: "fact", content: "CCT224H5 F grading: Midterm 25%, Essay proposal 15%, Final group essay 25%, Final exam 35%.", importance: 0.9 },
        { type: "commitment", content: `CCT224H5 F midterm (Term test 1) is on ${day(6)} in Week 6.`, importance: 0.9 },
        { type: "commitment", content: `CCT224H5 F group essay proposal (15%) is due ${day(13)}.`, importance: 0.9 },
        { type: "fact", content: "CCT224H5 F late policy: no late assignments accepted without prior written instructor approval.", importance: 0.9 },
        { type: "fact", content: "CCT224H5 F accommodation: use the SCR for items worth 20% or more; for the essay proposal (15%), email the instructor.", importance: 0.6 },
      ],
    }),
    "cct224.pdf",
    null,
  );
  const kept = repo.list<Memory>("memories", "course_id = ?", [r.course_id]);
  assert.deepEqual(kept.map((m) => m.content.slice(11, 24)).sort(), ["accommodation", "late policy: "].sort());
  assert.ok(kept.every((m) => m.importance <= 0.6 && m.course_id === r.course_id && m.source === "syllabus"));
});

test("value_real-11, calendar_university-15: re-import adds no rephrased rule and clears old copies of item dates; Undo brings them back", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CCT260H5 F", name: "Web Development and Design I" });
  repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm Exam", weight: 20, due_at: `${day(10)}T18:00` });
  const labs = "CCT260H5 in-class labs: 8 labs (40% total) between 2026-09-21 and 2026-12-07; come prepared, knowledge is evaluated in the lab.";
  repo.insert<Memory>("memories", { type: "fact", content: labs, importance: 0.8, source: "syllabus", course_id: course.id });
  const stale = repo.insert<Memory>("memories", {
    type: "fact",
    content: `CCT260H5 midterm is an in-class quiz on ${monthDay(parseDate(day(10))!)} covering Weeks 1–5.`,
    importance: 0.9,
    source: "syllabus",
    course_id: course.id,
  });
  const mine = repo.insert<Memory>("memories", { type: "fact", content: `My CCT260 midterm is ${day(10)}, study with Sam.`, importance: 0.5, source: "user", course_id: course.id });

  const r = applySyllabus(
    syllabus({
      assessments: [item({ kind: "exam", title: "Midterm Exam", weight: 20, due_date: day(10), due_time: "18:00" })],
      memories: [
        { type: "fact", content: "CCT260H5 has 8 labs worth 40% total (about 5% each), window 2026-09-21 to 2026-12-07.", importance: 0.8 },
        { type: "fact", content: "CCT260H5 late policy: -10% per day; work not accepted more than one week after due date.", importance: 0.9 },
      ],
    }),
    "cct260 v2.pdf",
    course.id,
  );
  const contents = repo.list<Memory>("memories", "course_id = ?", [course.id]).map((m) => m.content);
  assert.equal(r.memories_created.length, 1, "only the new rule");
  assert.ok(contents.some((c) => /late policy/.test(c)));
  assert.ok(contents.includes(labs) && !contents.some((c) => /about 5% each/.test(c)), "the rephrased labs rule is skipped");
  assert.deepEqual(r.memories_removed?.map((m) => m.id), [stale.id], "the old copy of the midterm date goes");
  assert.ok(repo.get("memories", mine.id), "the person's own note stays");

  undoImport(docRow(r));
  const back = repo.get<Memory>("memories", stale.id);
  assert.equal(back?.content, stale.content, "Undo restores it, same id");
  assert.equal(back?.importance, 0.9);
});

/** The user's CCT211 as imported before rules stopped copying items: the Pygame project, its copy (m54), the grading copy (m53). */
function oldImport() {
  db().prepare(`DELETE FROM settings WHERE key = 'syllabus_rules_tidied'`).run();
  const notes = "Bring a laptop.\n\n--- Syllabus (cct211.pdf, imported 2026-10-09) ---\nGrading:\n• Game Project — 20% (Due 2026-10-13.)\n--- end syllabus ---";
  const course = repo.insert<Course>("courses", { code: "CCT211H5 F", name: "UI Programming", notes });
  const add = (title: string, weight: number, due_at: string | null) => repo.insert<Assessment>("assessments", { course_id: course.id, kind: "project", title, weight, due_at });
  const project = add("Project 1 — Interactive System with Pygame (Game Project)", 20, "2026-10-13T23:59");
  add("Project 2 — Persistent Form (GUI Project)", 25, "2026-12-01T23:30");
  add("Final exam", 30, null);
  const rule = (content: string, source = "syllabus") => repo.insert<Memory>("memories", { type: "fact", content, importance: 0.9, source, course_id: course.id });
  return {
    course,
    project,
    copy: rule("CCT211H5 Project 1 (Pygame arcade/platformer game, 20%) is due Tue 2026-10-13 at 11:59pm on Quercus."),
    grading: rule("CCT211H5 grading: Game Project 20%, GUI Project 25%, Reading Quizzes 10%, Labs 15%, Final Exam 30%."),
    policy: rule("CCT211H5 late policy: −10% per day; work more than one week late is not accepted."),
    ai: rule("CCT211H5 strictly prohibits generative AI on all assignments and tests."),
    mine: rule("Project 1 is due 2026-10-13; I want it done a day early.", "user"),
  };
}

test("value_real-11: rules earlier imports filed as copies of item dates are tidied once, before a date moves under them", () => {
  reset();
  const o = oldImport();
  // The extension the verifier made: the copy is judged against the date it copied, so it goes first.
  repo.updateEntity("assessments", o.project.id, { due_at: "2026-10-15T23:59" });
  assert.equal(repo.get("memories", o.copy.id), undefined, "the Oct 13 copy is gone, so nothing contradicts Oct 15");
  assert.equal(repo.get("memories", o.grading.id), undefined, "and so is the grading breakdown");
  for (const m of [o.policy, o.ai, o.mine]) assert.ok(repo.get("memories", m.id), `kept: ${m.content}`);

  // Kept, so it can be put back; counted in the activity log; the notes say the items hold the dates.
  const record = JSON.parse(repo.getSetting("syllabus_rules_tidied")!) as { removed: Memory[] };
  assert.deepEqual(record.removed.map((m) => m.content), [o.copy.content, o.grading.content]);
  assert.match(
    (db().prepare(`SELECT summary FROM activity WHERE kind = 'syllabus_rules_tidied'`).get() as { summary: string }).summary,
    /Removed 2 course rules/,
  );
  const notes = repo.get<Course>("courses", o.course.id)!.notes!;
  assert.ok(notes.startsWith("Bring a laptop."), "the person's own notes stay");
  assert.match(notes, /imported 2026-10-09\) ---\nDates and weights here are as the syllabus gave them\. The course's assessments hold the current ones\.\nGrading:/);

  // Once only: a later edit deletes nothing, however it moves a date.
  const later = repo.insert<Memory>("memories", { type: "fact", content: "CCT211H5 Project 1 is due 2026-10-15.", importance: 0.6, source: "syllabus", course_id: o.course.id });
  repo.updateEntity("assessments", o.project.id, { due_at: "2026-10-16T23:59" });
  assert.ok(repo.get("memories", later.id));
  assert.deepEqual(tidySyllabusRules(), []);
  assert.equal(withPrecedence(notes), notes, "and the notes line is added once");
});

test("value_real-11: the snapshot tidies before the assistant reads memories", () => {
  reset();
  const o = oldImport();
  buildSnapshot(new Date(2026, 9, 10, 12));
  assert.equal(repo.get("memories", o.copy.id), undefined);
  assert.ok(repo.get("memories", o.policy.id));
  // A new import's notes carry the line from the start.
  const r = applySyllabus(syllabus({ grading: [{ component: "Midterm", weight: 20, details: "Oct 20" }] }), "cct260.pdf", null);
  assert.match(repo.get<Course>("courses", r.course_id)!.notes!, /^--- Syllabus \(cct260\.pdf, imported \d{4}-\d{2}-\d{2}\) ---\nDates and weights here are as the syllabus gave them/);
});

test("calendar_university-15: rules are compared on facts, not shared words", () => {
  const ig = courseWords({ code: "CCT224H5 F", name: "Org Studies" });
  assert.equal(sameRule("CCT224H5 F group essay proposal (15%) is due 2026-10-23.", "CCT224H5 F final group essay (25%, about 12 pages) is due 2026-12-04.", ig), false);
  assert.equal(
    sameRule(
      "CCT219H5 F term tests are non-cumulative: each covers only its block of sessions.",
      "CCT219H5 F Term Test 1 was on 2026-10-05 covering Sessions 1–3 (media economy, demand/supply, elasticity).",
      courseWords({ code: "CCT219H5 F", name: "Media Economics I" }),
    ),
    false,
    "a course code's digits are not facts",
  );
  assert.equal(sameRule("CSC 373 late policy: problem sets lose 10% per day up to 2 days.", "CSC 373 late policy: problem sets lose 10% per day, up to 2 days max."), true);
  assert.equal(repeatsItems("CCT203H5 missed work: items ≥20% need an SCR within 72 hours; items <20% contact the instructor.", [{ title: "Mid-Term Test", weight: 20, due_at: "2026-11-04" }, { title: "Research Proposal", weight: 20, due_at: "2026-12-03" }]), false);
});

test("calendar_university-15: a known course's titles and rules go into the prompt, found from the file name", async () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CCT260H5 F", name: "Web Development and Design I" });
  repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm Exam (in-class quiz, week 6)", weight: 20 });
  repo.insert<Memory>("memories", { type: "fact", content: "CCT260H5 late policy: -10% per day.", importance: 0.6, source: "syllabus", course_id: course.id });
  const stub = stubAssistant(() => syllabus());
  try {
    await importSyllabus({ buf: Buffer.from("cct260 text"), mime: "text/plain", filename: "cis_syllabus_20269_CCT260H5_F_PRA_0103.txt" }, null);
    const prompt = stub.seen.prompts[0];
    assert.match(prompt, /use its title exactly as written here:\n- Midterm Exam \(in-class quiz, week 6\) \(exam, 20%\)/);
    assert.match(prompt, /Add a memory only for a rule not covered here:\n- CCT260H5 late policy: -10% per day\./);
    assert.match(prompt, /Never restate the grading breakdown or an item's date or weight/);
    assert.match(prompt, /due_window_start and due_window_end/);
  } finally {
    stub.restore();
  }
});

// ---------- value_real-15: past work ----------

test("value_real-15: work already due at import stays upcoming; Up next asks under Past due, heaviest first, then waits for its grade", () => {
  reset();
  const r = applySyllabus(
    syllabus({
      assessments: [
        item({ title: "Lab 1", weight: 1.36, due_date: day(-20) }),
        item({ kind: "exam", title: "Term Test 1", weight: 30, due_date: day(-5) }),
        item({ title: "Literature Review", weight: 10, due_date: day(-3) }),
        item({ kind: "exam", title: "Term Test 2", weight: 25, due_date: day(30) }),
      ],
    }),
    "past.pdf",
    null,
  );
  const all = items(r.course_id);
  assert.ok(all.every((a) => a.status === "upcoming"), "nothing is assumed done");
  const now = new Date();
  const up = groupUpNext(all, now);
  const past = up.groups.find((g) => g.key === "overdue")!;
  assert.equal(past.title, "Past due");
  assert.deepEqual(past.items.map((a) => a.title), ["Term Test 1", "Literature Review", "Lab 1"]);
  assert.deepEqual(up.waiting, []);

  // Done (handed in or written) moves it to Waiting for a grade; a grade takes it off the page.
  const tt1 = all.find((a) => a.title === "Term Test 1")!;
  repo.updateEntity("assessments", tt1.id, { status: "done" });
  const later = groupUpNext(items(r.course_id), now);
  assert.deepEqual(later.waiting.map((a) => a.title), ["Term Test 1"]);
  repo.updateEntity("assessments", tt1.id, { grade: 84, status: "graded" });
  assert.deepEqual(groupUpNext(items(r.course_id), now).waiting, []);
});

// ---------- calendar_university-13, code_correctness-20: grade entry ----------

test("calendar_university-13: grades read 18/20 and 90%, and over 100% or unreadable is an error, never clamped", () => {
  assert.deepEqual(parseGrade("18/20"), { grade: 90 });
  assert.deepEqual(parseGrade(" 42 / 50 "), { grade: 84 });
  assert.deepEqual(parseGrade("17,5/20"), { grade: 87.5 });
  assert.deepEqual(parseGrade("90%"), { grade: 90 });
  assert.deepEqual(parseGrade("78.25"), { grade: 78.3 });
  assert.deepEqual(parseGrade(""), { grade: null });
  assert.match((parseGrade("105") as { error: string }).error, /105%, over 100%/);
  assert.match((parseGrade("21/20") as { error: string }).error, /over 100%/);
  assert.ok("error" in parseGrade("A-"));
  assert.ok("error" in parseGrade("18/0"));
  assert.ok("error" in parseGrade("-5"));
});

test("code_correctness-20: clearing a grade compares local dates; a date alone is due by the end of that day", () => {
  const evening = new Date(2026, 9, 9, 21, 0);
  assert.equal(gradeStatus({ due_at: "2026-10-10" }, null, evening), "upcoming", "due tomorrow is not done tonight");
  assert.equal(gradeStatus({ due_at: "2026-10-09" }, null, evening), "upcoming", "due today is open until the day ends");
  assert.equal(gradeStatus({ due_at: "2026-10-09T13:00" }, null, evening), "done");
  assert.equal(gradeStatus({ due_at: "2026-10-08" }, null, evening), "done");
  assert.equal(gradeStatus({ due_at: null }, null, evening), "upcoming");
  assert.equal(gradeStatus({ due_at: "2026-10-08" }, 80, evening), "graded");
});

test("code_correctness-20, ai_quality-15: the syllabus prompt and notes use the local date, not UTC's", async () => {
  reset();
  const tz = process.env.TZ;
  process.env.TZ = "America/Toronto";
  // 21:30 on Oct 9 in Toronto is already Oct 10 in UTC.
  mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 9, 10, 1, 30) });
  const stub = stubAssistant(() => syllabus({ course: { ...syllabus().course, code: "CCT 299", name: "Evening" } }));
  try {
    const doc = await importSyllabus({ buf: Buffer.from("late night syllabus"), mime: "text/plain", filename: "evening.txt" }, null);
    assert.match(stub.seen.prompts[0], /Today is 2026-10-09\./);
    const course = repo.get<Course>("courses", doc.course_id!)!;
    assert.match(course.notes!, /imported 2026-10-09\)/);
  } finally {
    stub.restore();
    mock.timers.reset();
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});

// ---------- calendar_university-17: copy ----------

test("calendar_university-17: all graded says the final; what-if says Projected and what the rest takes", () => {
  const missed = gradePicture([{ weight: 60, grade: 70 }, { weight: 40, grade: 72 }], 80);
  assert.deepEqual(toReach(missed), { text: "Final 70.8%. Target missed.", bad: true });
  assert.equal(gradeSentence(missed), "Final 70.8%. The 80% target was missed.");
  const reached = gradePicture([{ weight: 100, grade: 85 }], 80);
  assert.deepEqual(toReach(reached), { text: "Target reached", bad: false });
  assert.equal(gradeSentence(reached), "Final 85%. The 80% target was reached.");

  // CSC 263: A1 10% at 78, a hypothetical 90 on the 30% midterm, A2 ungraded, half not listed.
  const projected = gradePicture([{ weight: 10, grade: 78 }, { weight: 30, grade: 90 }, { weight: 10, grade: null }], 80);
  const text = projectedSentence(projected);
  assert.match(text, /^Projected: 87% average so far, with 60% still to come\./);
  assert.match(text, /You'd then need 75\.3% on the rest to reach 80%\./);
  assert.ok(!/final/i.test(text), "it is not a final while work remains");
  assert.match(projectedSentence(gradePicture([{ weight: 100, grade: 90 }], 80)), /^Projected final 90%\./);
  assert.equal(gradeSentence(gradePicture([{ weight: 10, grade: 78 }], 80)), "78% so far. You need 80.2% on the remaining 90% to reach 80%.");
});

// ---------- firstrun-7, firstrun-8, value_real-17 ----------

test("firstrun-7: /university?import=1 opens the import dialog, as ?new=syllabus does", () => {
  assert.equal(pendingCreate(new URLSearchParams("import=1")), "syllabus");
  assert.equal(pendingCreate(new URLSearchParams("new=syllabus")), "syllabus");
  assert.equal(pendingCreate(new URLSearchParams("new=course")), "course");
  assert.equal(pendingCreate(new URLSearchParams("panel=course:2")), null);
});

test("firstrun-8: a course filed from its code shows the code once, and its syllabus fills in the name", () => {
  reset();
  const bare = repo.insert<Course>("courses", { code: "CCT203", name: "CCT203" });
  assert.equal(courseName(bare), null);
  assert.equal(courseTitle(bare), "CCT203");
  assert.equal(courseTitle({ code: "CSC 263", name: "Data Structures" }), "CSC 263 Data Structures");
  assert.equal(courseName({ code: null, name: "Linear Algebra" }), null);

  const r = applySyllabus(syllabus({ course: { ...syllabus().course, code: "CCT203H5 F", name: "Business Research Methods" } }), "cct203.pdf", null);
  assert.equal(r.course_id, bare.id, "matched on subject and number, not filed as a second course");
  assert.equal(repo.get<Course>("courses", bare.id)!.name, "Business Research Methods");
  undoImport(docRow(r));
  assert.equal(repo.get<Course>("courses", bare.id)!.name, "CCT203", "Undo puts the name back");
});

test("value_real-17: Study plan is for exams and quizzes of 5% or more and anything of 10% or more", () => {
  assert.equal(studyWorthy({ kind: "quiz", weight: 1 }), false, "a 1% Kahoot quiz");
  assert.equal(studyWorthy({ kind: "assignment", weight: 1.36 }), false);
  assert.equal(studyWorthy({ kind: "project", weight: 20 }), true, "the 20% project");
  assert.equal(studyWorthy({ kind: "exam", weight: 20 }), true);
  assert.equal(studyWorthy({ kind: "exam", weight: null }), true);

  // Once prep exists (tasks, or steps the assistant planned that wait for their days) it is Open plan: no second call.
  const midterm = { kind: "exam", weight: 25, prep_planned_at: null };
  const up = { group: "upcoming" as const, hasCourse: true, prepTasks: 0 };
  assert.equal(upNextAction(midterm, up), "study");
  assert.equal(upNextAction(midterm, { ...up, prepTasks: 6 }), "open", "the CCT224 midterm with 0 of 6 prep");
  assert.equal(upNextAction({ ...midterm, prep_planned_at: "2026-10-01 10:00:00" }, up), "open", "planned, steps still waiting");
  assert.equal(upNextAction({ kind: "quiz", weight: 1, prep_planned_at: null }, up), null, "no action on a 1% quiz");
  assert.equal(upNextAction({ kind: "project", weight: 20, prep_planned_at: null }, up), "study", "the 20% project gets one");
  assert.equal(upNextAction(midterm, { ...up, group: "past" }), "done", "Past due asks whether it was done");
  assert.equal(upNextAction(midterm, { ...up, group: "waiting" }), "grade");
  assert.equal(upNextAction(midterm, { ...up, hasCourse: false }), "assign");
});

// ---------- Second pass: the verifier's gaps and regressions ----------

const section = (text: string, heading: string) => text.split(heading)[1]?.split("\n## ")[0] ?? "";

test("regression: past-dated open assessments reach the assistant apart, as not marked done; a provisional date says so", () => {
  reset();
  const now = new Date();
  const course = repo.insert<Course>("courses", { code: "CCT219H5 F", name: "Media Economics I" });
  const add = (title: string, kind: string, due_at: string, weight: number, due_window: string | null = null) =>
    repo.insert<Assessment>("assessments", { course_id: course.id, kind, title, due_at, weight, due_window, status: "upcoming" });
  const tt1 = add("Term Test 1", "exam", day(-5), 30);
  const lab = add("Lab 1", "assignment", day(-20), 1.36);
  const tt2 = add("Term Test 2", "exam", day(6), 25);
  // Its provisional first day has passed; the range it came from hasn't.
  const mid = add("Midterm Exam", "exam", day(-1), 20, `${day(-1)}/${day(3)}`);

  const text = buildContext("anything");
  const ahead = section(text, "## Academic deadlines");
  const behind = section(text, "## Assessments past their date, not marked done");
  assert.ok(behind.includes(`- [a${tt1.id}] CCT219H5 F Exam: Term Test 1 — ${day(-5)}, 30%`), behind);
  assert.ok(behind.includes(`[a${lab.id}]`));
  assert.doesNotMatch(behind.split("\n").slice(1).join("\n"), /overdue/, "no item line calls it overdue");
  assert.ok(!ahead.includes(`[a${tt1.id}]`) && ahead.includes(`[a${tt2.id}]`));
  assert.ok(ahead.includes(`[a${mid.id}]`) && ahead.includes(`provisional, not confirmed: the syllabus gives ${day(-1)} to ${day(3)}`), ahead);

  // University: the header's count leaves Past due out, and an open range reads as its last day.
  const all = items(course.id);
  assert.equal(assessmentsLeft(all, now), 2, "Term Test 2 and the midterm");
  assert.equal(dueDay(repo.get<Assessment>("assessments", mid.id)!, now), day(3));
  assert.deepEqual(groupUpNext(all, now).groups.find((g) => g.key === "overdue")!.items.map((a) => a.title), ["Term Test 1", "Lab 1"]);
});

test("regression: Waiting for a grade's cell is 64px wide: its box sets the width, since the field is w-full", () => {
  const now = new Date(2026, 9, 10, 12);
  const course = { id: 1, code: "CCT219H5 F", name: "Media Economics I" } as Course;
  const a = { id: 5, course_id: 1, kind: "exam", title: "Term Test 1", due_at: "2026-10-05", weight: 30, grade: null, status: "done", due_window: null, prep_planned_at: null } as Assessment;
  const html = renderToStaticMarkup(createElement(UpNext, { assessments: [a], courses: [course], tasks: [], now, onEdit: () => {} }));
  const cells = html.match(/<span class="[^"]*\bw-16\b[^"]*"><input[^>]*aria-label="Grade for Term Test 1"/g) ?? [];
  assert.equal(cells.length, 2, "the desktop and phone cells");
  assert.doesNotMatch(html, /<input[^>]*class="[^"]*\bw-16\b/, "never on the field itself, where w-full wins");
});

test("firstrun-8: a code-only course reads once in the assistant's context and in its import's hint and summary", async () => {
  reset();
  const bare = repo.insert<Course>("courses", { code: "CCT203", name: "CCT203" });
  const text = buildContext("anything");
  assert.ok(section(text, "## Courses").includes(`- [c${bare.id}] CCT203\n`) || section(text, "## Courses").endsWith(`- [c${bare.id}] CCT203`));
  assert.doesNotMatch(text, /CCT203 CCT203/);

  const stub = stubAssistant(() => syllabus({ course: { ...syllabus().course, code: "CCT203", name: null } }));
  try {
    const doc = await importSyllabus({ buf: Buffer.from("cct203 text"), mime: "text/plain", filename: "cct203.txt" }, bare.id);
    assert.match(stub.seen.prompts[0], /The student says this syllabus is for: CCT203\.\n/);
    assert.match(doc.summary ?? "", /^CCT203: /);
  } finally {
    stub.restore();
  }
});

test("firstrun-8, firstrun-7: setup files a stated grade target, leaves a code-only name to the syllabus, and offers the calendar", () => {
  const text = intakeInstructions();
  assert.match(text, /target_grade in percent when they state a grade goal, e\.g\. an A- average is 80/);
  assert.match(text, /else the code again, which a syllabus import replaces/);
  assert.match(text, /Calendar connects their school or Google calendar \(an ICS link\)/);
});

test("firstrun-7: the first run's Connect calendar opens Add calendar; without a key it offers Add course, not Import syllabus", () => {
  reset();
  const now = new Date(2026, 9, 12, 11, 0);
  const render = (offline: boolean) =>
    renderToStaticMarkup(
      createElement(
        AssistantProvider,
        { offline } as ComponentProps<typeof AssistantProvider>,
        createElement(NowBlock, { snapshot: buildSnapshot(now), shell: null, now, shortcuts: false }),
      ),
    );
  const online = render(false);
  assert.match(online, /href="\/calendar\?new=calendar"[^>]*>Connect calendar</);
  assert.match(online, /href="\/university\?import=1"/);
  assert.match(online, /Add a task, import a syllabus, or connect your calendar\./);
  const keyless = render(true);
  assert.match(keyless, /href="\/university\?new=course"[^>]*>Add course</);
  assert.doesNotMatch(keyless, /Import syllabus/);
  assert.match(keyless, /Add a task or a course, or connect your calendar\./);
});
