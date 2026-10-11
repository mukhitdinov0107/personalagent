import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { signalOf } from "../src/components/task/TaskRow";
import { db } from "../src/lib/db";
import { reasonLabel, reasonSentence } from "../src/lib/format";
import { materializePrep } from "../src/lib/prep";
import { scoreTasks } from "../src/lib/priority";
import * as repo from "../src/lib/repo";
import type { Assessment, Course, ScoredTask } from "../src/lib/types";

// Final re-verification, area code_correctness (Oct 10 2026). A prep step has no deadline of its
// own (DESIGN §5.4, prep follows its item): it ranks by its item's date, but its reasons name the
// item and never call the task due. The Now block once read "Due Wednesday, 20% of your CCT260H5 F
// grade, and it's scheduled for today." for "Review lectures 1-5", whose exam was Wednesday.

const MORNING = { deep_work: "morning" as const };
const byId = (list: ScoredTask[]) => new Map(list.map((t) => [t.id, t]));
/** Saturday Oct 10 2026, 14:00 local: the verifier's screenshot. */
const NOW = new Date(2026, 9, 10, 14, 0);

function reset() {
  for (const table of ["prep_steps", "activity", "tasks", "assessments", "courses", "projects", "goals"]) db().prepare(`DELETE FROM ${table}`).run();
  db().prepare(`DELETE FROM settings WHERE key IN ('prep_checked_at', 'profile')`).run();
}

function step(assessmentId: number, position: number, title: string, daysBefore: number) {
  db()
    .prepare(`INSERT INTO prep_steps (assessment_id, position, title, days_before, estimate_min, energy) VALUES (?, ?, ?, ?, 60, 'medium')`)
    .run(assessmentId, position, title, daysBefore);
}

/** The Now block's WHY line, as NowBlock and the Inspector build it. */
const why = (t: ScoredTask) => reasonSentence(t.reasons, { deadline: t.ranked_due ?? t.deadline, now: NOW });

test("final code_correctness: a prep step's reason names its exam, never 'Due Wednesday'", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CCT260H5 F", name: "Web Development and Design I" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm Exam", weight: 20, due_at: "2026-10-14T18:00" });
  step(exam.id, 0, "Review lectures 1-5", 5);
  step(exam.id, 1, "Practice problems", 3);
  step(exam.id, 2, "Summary sheet", 1);
  const [today, tomorrow] = materializePrep(NOW, [exam.id]);
  assert.equal(repo.get<{ deadline: string | null }>("tasks", today)!.deadline, null, "a step is a plan, not a due date");

  const ranked = byId(scoreTasks({ now: NOW, profile: MORNING }));
  const review = ranked.get(today)!;
  assert.equal(review.ranked_due, "2026-10-14T18:00", "it still ranks by the exam's date");
  assert.deepEqual(review.reasons, ['for "Midterm Exam" in 4 days', "20% of CCT260H5 F grade", "scheduled for today"]);
  assert.ok(!review.reasons.some((r) => r === "overdue" || r.startsWith("due ")), "nothing calls the step due");
  assert.equal(why(review), "For “Midterm Exam” on Wednesday, 20% of your CCT260H5 F grade, and it’s scheduled for today.");
  // Two clauses: the weight is the exam's share, an aside to its date, not "and it's 20%".
  assert.equal(why(ranked.get(tomorrow)!), "For “Midterm Exam” on Wednesday, 20% of your CCT260H5 F grade.");
});

test("final code_correctness: the item's date moves the rank exactly as a deadline would", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CCT260H5 F", name: "Web Development and Design I" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm Exam", weight: 20, due_at: "2026-10-14T18:00" });
  const prep = repo.createTask({ title: "Review lectures 1-5", course_id: course.id, assessment_id: exam.id });
  const own = repo.createTask({ title: "Hand in the cheat-sheet form", course_id: course.id, assessment_id: exam.id, deadline: "2026-10-14T18:00" });
  for (const now of [NOW, new Date(2026, 9, 13, 20), new Date(2026, 9, 14, 9)]) {
    const r = byId(scoreTasks({ now, profile: MORNING }));
    assert.equal(r.get(prep.id)!.score, r.get(own.id)!.score, `same urgency on ${now.toDateString()}: only the words differ`);
  }
  const r = byId(scoreTasks({ now: NOW, profile: MORNING }));
  assert.ok(r.get(own.id)!.reasons.includes("due in 4 days"), "a task's own deadline still reads as due");
});

test("final code_correctness: today, tomorrow, and work to hand in", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "MAT 223", name: "Linear Algebra" });
  const quiz = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "quiz", title: "Quiz 3", weight: 5, due_at: "2026-10-10T18:00" });
  const a2 = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "assignment", title: "A2", weight: 15, due_at: "2026-10-11T23:59" });
  const a3 = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "assignment", title: "A3", weight: 10, due_at: "2026-10-15" });
  const q = repo.createTask({ title: "Skim the quiz topics", course_id: course.id, assessment_id: quiz.id });
  const t2 = repo.createTask({ title: "Finish A2 part 2", course_id: course.id, assessment_id: a2.id });
  const t3 = repo.createTask({ title: "Start A3", course_id: course.id, assessment_id: a3.id });
  const r = byId(scoreTasks({ now: NOW, profile: MORNING }));
  assert.deepEqual(r.get(q.id)!.reasons, ['for "Quiz 3" today']);
  assert.equal(why(r.get(q.id)!), "For “Quiz 3” today.");
  assert.deepEqual(r.get(t2.id)!.reasons, ['for "A2", due tomorrow', "15% of MAT 223 grade"]);
  assert.equal(why(r.get(t2.id)!), "For “A2”, due tomorrow, 15% of your MAT 223 grade.");
  assert.deepEqual(r.get(t3.id)!.reasons, ['for "A3", due in 5 days']);
  assert.equal(why(r.get(t3.id)!), "For “A3”, due Thursday.");
  // Without the date (a reader that has only the reasons), the count stays.
  assert.equal(reasonSentence(['for "A3", due in 5 days']), "For “A3”, due in 5 days.");
  assert.equal(reasonSentence(['for "Midterm" in 4 days', 'moves "Graduate"']), "For “Midterm” in 4 days and it moves “Graduate”.");
  // A deadline's own sentence is unchanged.
  assert.equal(reasonSentence(["due today", "30% of CSC 263 grade"]), "Due today and it’s 30% of your CSC 263 grade.");
});

test("final code_correctness: the row's reason column treats the item's date like a deadline", () => {
  const task = (reasons: string[]) =>
    ({ id: 1, title: "Review", reschedule_count: 0, scheduled_for: "2026-10-10", deadline: null, reasons, score: 40 }) as unknown as ScoredTask;
  // The row shows the Do on day, never the exam's date, so the item's date is the specific reason.
  const sig = signalOf(task(['moves "Graduate"', "scheduled for today", "marked top priority", 'for "Quiz 3" in 4 days']), null, null, false, "c3", true);
  assert.equal(sig?.key, 'for "Quiz 3" in 4 days');
  assert.equal(reasonLabel(sig!.key), "For “Quiz 3” in 4 days");
});
