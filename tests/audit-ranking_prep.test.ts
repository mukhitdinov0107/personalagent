import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { anthropic } from "../src/lib/ai/model";
import { db } from "../src/lib/db";
import { reasonSentence } from "../src/lib/format";
import { gradeCoverage, gradePicture, gradeWeightNote } from "../src/lib/health";
import { ensurePrepFresh, materializePrep, planCoursePrep, planDates, prepBudget, prepSummaries, unplannedAssessments } from "../src/lib/prep";
import { gradeSummary, scoreTasks } from "../src/lib/priority";
import * as repo from "../src/lib/repo";
import { buildSnapshot } from "../src/lib/snapshot";
import { addDays, isoDate } from "../src/lib/time";
import type { Assessment, Course, Goal, Project, ScoredTask, Task } from "../src/lib/types";

// Regression tests for the Oct 10 2026 audit, cluster "ranking_prep": prep follows its assessment,
// goals reach course tasks, honest reasons, dependency loops, weights over 100%, rolling prep
// without the scheduler, and the deep-work window. No API calls: the one planning test stubs the client.

const MORNING = { deep_work: "morning" as const };
const byId = (list: ScoredTask[]) => new Map(list.map((t) => [t.id, t]));
/** Days from the real clock, for paths that read it themselves (repo.updateEntity, reconcilePrep). */
const d = (n: number) => isoDate(addDays(new Date(), n));

function reset() {
  for (const table of ["prep_steps", "activity", "tasks", "assessments", "courses", "projects", "goals"]) db().prepare(`DELETE FROM ${table}`).run();
  db().prepare(`DELETE FROM settings WHERE key IN ('prep_checked_at', 'profile')`).run();
}

function step(assessmentId: number, position: number, title: string, daysBefore: number) {
  const info = db()
    .prepare(`INSERT INTO prep_steps (assessment_id, position, title, days_before, estimate_min, energy) VALUES (?, ?, ?, ?, 60, 'medium')`)
    .run(assessmentId, position, title, daysBefore);
  return Number(info.lastInsertRowid);
}

/** Time passes after a task is made, so an edit afterwards reads as an edit (SQLite stamps whole seconds). */
const age = (ids: number[]) => ids.forEach((id) => db().prepare(`UPDATE tasks SET created_at = datetime('now', '-1 hour'), updated_at = datetime('now', '-1 hour') WHERE id = ?`).run(id));
const task = (id: number) => repo.get<Task>("tasks", id)!;
const stepRow = (id: number) => db().prepare(`SELECT task_id, scheduled_at FROM prep_steps WHERE id = ?`).get(id) as { task_id: number | null; scheduled_at: string | null };

// ---------- today_tasks-1, code_correctness-4: prep for work that's over ----------

test("ranking: prep and study for an exam that has passed lose their urgency and weight, and say why", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm", weight: 30, due_at: "2026-10-14T10:00" });
  const study = repo.createTask({ title: "Study CSC — Chapter 5 (BSTs)", course_id: course.id, assessment_id: exam.id, deadline: "2026-10-14", priority: 2 });
  step(exam.id, 0, "Review heaps and BSTs", 1);
  const [prep] = materializePrep(new Date(2026, 9, 10, 9), [exam.id]);
  const plain = repo.createTask({ title: "Email the TA", deadline: "2026-10-14T17:00", priority: 3 });

  const before = byId(scoreTasks({ now: new Date(2026, 9, 12, 9), profile: MORNING }));
  assert.ok(before.get(study.id)!.reasons.includes("30% of CSC 263 grade"), "while the exam is ahead its weight counts");
  assert.equal(before.get(prep)!.ranked_due, "2026-10-14T10:00", "a prep step's urgency counts from its exam, not its planned day");

  // Wed Oct 14, 12:00: two hours after the midterm.
  const after = byId(scoreTasks({ now: new Date(2026, 9, 14, 12), profile: MORNING }));
  for (const id of [study.id, prep]) {
    const t = after.get(id)!;
    assert.ok(!t.reasons.includes("overdue"), `${t.title}: no overdue once the exam has passed`);
    assert.ok(!t.reasons.some((r) => /% of .+ grade$/.test(r)), `${t.title}: no grade weight once the exam has passed`);
    assert.ok(t.holds!.includes("“Midterm” is past its date"), `${t.title}: says why it sank`);
    assert.equal(t.ranked_due, null);
  }
  assert.ok(after.get(plain.id)!.score > after.get(study.id)!.score, "an ordinary task due today outranks study for a finished exam");
  assert.ok(after.get(plain.id)!.score > after.get(prep)!.score);

  // Graded: the untouched prep step is cancelled; the person's own study task stays but carries no weight.
  repo.updateEntity("assessments", exam.id, { status: "graded", grade: 82 });
  assert.equal(task(prep).status, "cancelled");
  const graded = byId(scoreTasks({ now: new Date(2026, 9, 16, 12), profile: MORNING }));
  assert.equal(graded.has(prep), false);
  const s = graded.get(study.id)!;
  assert.deepEqual([s.reasons.includes("overdue"), s.reasons.some((r) => r.includes("grade"))], [false, false]);
  assert.ok(s.holds!.includes("“Midterm” is already graded"));
});

test("ranking: a task with its own later deadline keeps it after its exam", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm", weight: 30, due_at: "2026-10-14T10:00", status: "done" });
  const review = repo.createTask({ title: "Go over midterm mistakes", course_id: course.id, assessment_id: exam.id, deadline: "2026-10-17" });
  const t = byId(scoreTasks({ now: new Date(2026, 9, 16, 9), profile: MORNING })).get(review.id)!;
  assert.ok(t.reasons.includes("due tomorrow"), JSON.stringify(t.reasons));
  assert.equal(t.ranked_due, "2026-10-17");
});

test("ranking: prep for an exam that has passed never leads, even when the person moved it", () => {
  reset();
  repo.insert<Goal>("goals", { title: "Graduate successfully", area: "education", priority: 1, status: "active" });
  const course = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm", weight: 30, due_at: "2026-10-14T10:00" });
  step(exam.id, 0, "Review heaps and BSTs", 2);
  step(exam.id, 1, "Skim the summary sheet", 1);
  const [deferred, untouched] = materializePrep(new Date(2026, 9, 10, 9), [exam.id]);
  age([deferred, untouched]);
  repo.updateTask(deferred, { scheduled_for: "2026-10-13" }); // Not today, on its day
  const study = repo.createTask({ title: "Study chapter 5", course_id: course.id, assessment_id: exam.id, priority: 1 });
  repo.updateTask(study.id, { status: "in_progress" });
  const a2 = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "assignment", title: "A2", weight: 10, due_at: "2026-10-13T23:59" });
  const late = repo.createTask({ title: "Finish A2", course_id: course.id, assessment_id: a2.id, priority: 2, scheduled_for: "2026-10-13" });
  const plain = repo.createTask({ title: "Reply to Dilnoza", priority: 3 });

  const now = new Date(2026, 9, 14, 13); // three hours after the midterm
  ensurePrepFresh(now);
  assert.equal(task(untouched).status, "cancelled", "untouched prep goes once the exam is over, not the next day");
  const ranked = scoreTasks({ now, profile: MORNING });
  const r = byId(ranked);
  for (const id of [deferred, study.id]) {
    const t = r.get(id)!;
    assert.ok(t.score < r.get(plain.id)!.score, `${t.title} sinks below an ordinary task (${t.score})`);
    assert.deepEqual(t.reasons.filter((x) => x.startsWith("planned for") || x.startsWith("moves")), [], "no credit for its day or its goal");
    assert.ok(t.holds!.includes("“Midterm” is past its date"));
  }
  assert.equal(ranked[0].id, late.id);
  // Late work toward a submission isn't moot: it lost its urgency, not its place.
  assert.ok(r.get(late.id)!.reasons.includes('moves "Graduate successfully"'));
  assert.ok(!r.get(late.id)!.reasons.includes("overdue"));
});

// ---------- code_correctness-1, background-9, calendar_university-7: prep follows a moved date ----------

test("prep: tasks are planned on their day and carry no deadline, so nothing reads a step as due", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CCT 260", name: "Web Design" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm", weight: 20, due_at: "2026-10-20T10:00" });
  [9, 7, 5, 3, 2, 1].forEach((n, i) => step(exam.id, i, `Step ${i + 1}`, n));
  const ids = materializePrep(new Date(2026, 9, 10, 9), [exam.id]);
  assert.deepEqual(ids.map((id) => task(id).scheduled_for), ["2026-10-11", "2026-10-13", "2026-10-15", "2026-10-17", "2026-10-18", "2026-10-19"]);
  assert.deepEqual(ids.map((id) => task(id).deadline), ids.map(() => null), "a step is a plan, not a due date: the exam keeps the only date");

  // Oct 12, step 1 (Oct 11) missed: it's still planned, never "overdue" or due 8 days before its exam.
  const now = new Date(2026, 9, 12, 9);
  const snap = buildSnapshot(now);
  assert.deepEqual(snap.deadlines.map((x) => x.kind), ["assessment"], "Coming up and the assistant see the exam, not six steps");
  const missed = byId(scoreTasks({ now, profile: MORNING })).get(ids[0])!;
  assert.deepEqual([missed.reasons.includes("overdue"), missed.reasons.includes("planned for yesterday")], [false, true]);
  assert.equal(missed.ranked_due, "2026-10-20T10:00", "its urgency is the exam's");
});

test("prep: moving the due date re-dates untouched prep, returns far steps to waiting and moves copied deadlines", () => {
  reset();
  const now = new Date();
  const course = repo.insert<Course>("courses", { code: "CCT 203", name: "Research Methods" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm", weight: 25, due_at: `${d(6)}T10:00` });
  const s1 = step(exam.id, 0, "Review weeks 1–3", 3);
  const s2 = step(exam.id, 1, "Practice questions", 2);
  const s3 = step(exam.id, 2, "Skim the summary sheet", 1);
  const [t1, t2, t3] = materializePrep(now, [exam.id]);
  assert.deepEqual([t1, t2, t3].map((id) => task(id).scheduled_for), [d(3), d(4), d(5)]);
  // A study session the assistant filed with create_study_plan copies the exam's date.
  const session = repo.createTask({ title: "Read chapter 3", course_id: course.id, assessment_id: exam.id, deadline: `${d(6)}T10:00`, scheduled_for: d(1) });
  age([t1, t2, t3, session.id]);
  repo.updateTask(t3, { title: "Skim the summary sheet and formulas" }); // the person edited this one

  // A week later (University's edit form goes through PATCH, which is repo.updateEntity).
  repo.updateEntity("assessments", exam.id, { due_at: `${d(13)}T10:00` });
  assert.deepEqual([task(t1).scheduled_for, task(t1).deadline], [d(10), null], "untouched prep moves to its new planned day");
  assert.deepEqual([task(t2).scheduled_for, task(t2).deadline], [d(11), null]);
  assert.deepEqual([task(t3).scheduled_for, task(t3).deadline], [d(5), null], "an edited task stays where the person left it");
  assert.equal(task(session.id).deadline, `${d(13)}T10:00`, "a copied deadline takes the new date");
  assert.equal(task(t1).reschedule_count, 0, "the system's move isn't a deferral");
  const ranked = byId(scoreTasks({ now: addDays(now, 7), profile: MORNING }));
  for (const id of [t1, t2]) assert.ok(!ranked.get(id)!.reasons.includes("overdue"), "nothing overdue while the exam is ahead");
  assert.ok(!ranked.get(session.id)!.reasons.includes("overdue"));

  // Three more weeks out: beyond the two-week horizon the untouched steps wait again.
  repo.updateEntity("assessments", exam.id, { due_at: `${d(30)}T10:00` });
  assert.equal(repo.get("tasks", t1), undefined);
  assert.deepEqual([stepRow(s1), stepRow(s2)], [{ task_id: null, scheduled_at: null }, { task_id: null, scheduled_at: null }]);
  assert.ok(stepRow(s3).task_id === t3, "the edited task keeps its step");
  assert.equal(prepSummaries(course.id, now).find((p) => p.assessment_id === exam.id)!.waiting, 2);

  // Back to next week: the waiting steps come within reach and become tasks again.
  repo.updateEntity("assessments", exam.id, { due_at: `${d(5)}T10:00` });
  const back = [stepRow(s1).task_id, stepRow(s2).task_id];
  assert.ok(back.every(Boolean), "waiting steps that came near are scheduled");
  assert.deepEqual(back.map((id) => task(id!).scheduled_for), [d(2), d(3)]);
});

test("prep: the assistant's update_assessment moves prep too", async () => {
  reset();
  const { executeTool } = await import("../src/lib/ai/tools");
  const course = repo.insert<Course>("courses", { code: "CCT 224", name: "Org Studies" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Term Test", weight: 25, due_at: `${d(6)}T10:00` });
  step(exam.id, 0, "Review chapters 1–4", 2);
  const [t] = materializePrep(new Date(), [exam.id]);
  age([t]);
  const out = executeTool("update_assessment", { id: exam.id, due_at: `${d(9)}T10:00` });
  assert.ok(out.ok, JSON.stringify(out));
  assert.equal(task(t).scheduled_for, d(7));
});

test("prep: done or graded retires prep, keeping what the person started", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CCT 211", name: "UI Programming" });
  const project = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "project", title: "Project 1", weight: 20, due_at: `${d(20)}T23:59` });
  const steps = [12, 6, 4, 2].map((n, i) => step(project.id, i, `Part ${i + 1}`, n));
  const [a, b] = materializePrep(new Date(), [project.id]);
  assert.deepEqual([stepRow(steps[2]).scheduled_at, stepRow(steps[3]).scheduled_at], [null, null], "the last two wait beyond two weeks");
  age([a, b]);
  repo.updateTask(b, { status: "in_progress" });
  repo.updateEntity("assessments", project.id, { status: "done" });
  assert.equal(task(a).status, "cancelled", "an untouched task goes");
  assert.equal(task(b).status, "in_progress", "a started one stays");
  const waiting = db().prepare(`SELECT COUNT(*) AS n FROM prep_steps WHERE assessment_id = ? AND scheduled_at IS NULL`).get(project.id) as { n: number };
  assert.equal(waiting.n, 0, "nothing waits for finished work");
});

// ---------- calendar_university-16, value_real-8: late plans ----------

test("planDates: a late plan uses the day before the due date before stacking today", () => {
  // Final re-verification (value_real-8): when two a day can't hold them, none is dropped; they spread evenly.
  assert.deepEqual(planDates([21, 14, 10, 7, 4, 2], "2026-10-12", "2026-10-10"), ["2026-10-10", "2026-10-10", "2026-10-10", "2026-10-11", "2026-10-11", "2026-10-11"]);
  assert.deepEqual(planDates([5, 3, 1], "2026-10-11", "2026-10-10"), ["2026-10-10", "2026-10-10", "2026-10-10"], "due tomorrow: all three today, none dropped");
  assert.deepEqual(planDates([9, 7, 5, 3, 2, 1], "2026-10-20", "2026-10-10"), ["2026-10-11", "2026-10-13", "2026-10-15", "2026-10-17", "2026-10-18", "2026-10-19"], "on time: unchanged");
  for (const today of ["2026-10-10", "2026-10-11", "2026-10-12"]) {
    const out = planDates([3, 3, 2, 2, 1, 1], "2026-10-13", today).filter(Boolean) as string[];
    assert.equal(out.length, 6, `${today}: every step kept`);
    const perDay = new Map<string, number>();
    for (const day of out) perDay.set(day, (perDay.get(day) ?? 0) + 1);
    const days = new Set(out).size;
    assert.ok([...perDay.values()].every((n) => n <= Math.max(2, Math.ceil(6 / days))), `${today}: as even as the days allow (${out.join(", ")})`);
    assert.deepEqual(out, [...out].sort(), "in order");
  }
});

// ---------- calendar_university-8, value_real-7, value_real-8: planning with the assistant ----------

test("plan prep: sends the work already listed, sizes big items by weight, drops repeats, leaves omitted items unplanned", async () => {
  reset();
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  const course = repo.insert<Course>("courses", { code: "CCT 211", name: "UI Programming", difficulty: 3 });
  const project = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "project", title: "Project 1: Pygame game", weight: 20, due_at: `${d(36)}T23:59` });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm", weight: 25, due_at: `${d(9)}T10:00` });
  const quiz = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "quiz", title: "Quiz 2", weight: 2, due_at: `${d(5)}T10:00` });
  repo.createTask({ title: "Study CSC — Chapter 5 (BSTs)", course_id: course.id, assessment_id: exam.id, estimate_min: 50, scheduled_for: d(2) });

  let prompt = "";
  const client = anthropic();
  const messages = client.beta.messages as unknown as { parse: (req: { messages: { content: string }[] }) => Promise<unknown> };
  const original = messages.parse;
  messages.parse = async (req) => {
    prompt = req.messages[0].content;
    return {
      stop_reason: "end_turn",
      parsed_output: {
        plans: [
          {
            assessment_id: project.id,
            steps: Array.from({ length: 12 }, (_, i) => ({ title: `Build part ${i + 1} of the game`, days_before: 35 - i * 3, estimate_min: 120, energy: "high" })),
          },
          {
            assessment_id: exam.id,
            steps: [
              { title: "Study CSC: chapter 5 (BSTs)", days_before: 6, estimate_min: 50, energy: "high" },
              { title: "Work a timed practice midterm", days_before: 3, estimate_min: 60, energy: "high" },
              { title: "Skim the summary sheet", days_before: 1, estimate_min: 30, energy: "low" },
            ],
          },
        ],
      },
    };
  };
  try {
    const r = await planCoursePrep(course.id);
    assert.match(prompt, /Already on the list \(don't repeat these; they count toward the budget\): “Study CSC — Chapter 5 \(BSTs\)”, 50 min/);
    const budget = prepBudget(project, 3, 60);
    assert.ok(budget.minutes >= 15 * 60 && budget.steps >= 10, `a 20% project gets a real budget: ${JSON.stringify(budget)}`);
    assert.match(prompt, new RegExp(`“Project 1: Pygame game”[^\\n]*\\n  Budget: about ${budget.minutes / 60} hours in all, in about ${budget.steps} steps`));
    assert.match(prompt, /Work already scheduled by day, across everything: .*50 min/);

    const saved = (id: number) => db().prepare(`SELECT title, days_before FROM prep_steps WHERE assessment_id = ? ORDER BY position`).all(id) as { title: string; days_before: number }[];
    assert.equal(saved(project.id).length, 12, "a big item keeps more than six steps");
    assert.equal(saved(project.id)[0].days_before, 35, "and may start five weeks out");
    assert.deepEqual(saved(exam.id).map((s) => s.title), ["Work a timed practice midterm", "Skim the summary sheet"], "the repeat of a listed task is dropped");

    assert.deepEqual(r.assessments.sort(), [project.id, exam.id].sort());
    assert.equal(r.left, 1, "the quiz was left out of the answer");
    assert.deepEqual(unplannedAssessments(course.id).map((a) => a.id), [quiz.id], "so it stays unplanned and University keeps offering it");
  } finally {
    messages.parse = original;
  }
});

// ---------- value_real-9, calendar_university-9: the course's Prep in do order ----------

test("course prep: steps in do order with their days, later steps listed with theirs", async () => {
  reset();
  const { byDoOrder } = await import("../src/app/university/_components/PrepPlan");
  const course = repo.insert<Course>("courses", { code: "CCT 211", name: "UI Programming" });
  const project = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "project", title: "Project 1", weight: 20, due_at: "2026-10-30T23:59" });
  ["Reread the brief", "Build the core loop", "Add sprites", "Playtest", "Check against the brief"].forEach((title, i) => step(project.id, i, title, [20, 16, 12, 4, 2][i]));
  const ids = materializePrep(new Date(2026, 9, 10, 9), [project.id]);
  // /api/data/tasks reads newest first, the way the panel used to show them.
  const open = repo.list<Task>("tasks", "assessment_id = ?", [project.id], "id DESC");
  assert.deepEqual(
    [...open].sort(byDoOrder).map((t) => [t.title, t.scheduled_for]),
    [["Reread the brief", "2026-10-10"], ["Build the core loop", "2026-10-14"], ["Add sprites", "2026-10-18"]],
  );
  assert.equal(ids.length, 3);
  const plan = prepSummaries(course.id, new Date(2026, 9, 10, 9))[0];
  assert.deepEqual(plan.later.map((s) => [s.title, s.day]), [["Playtest", "2026-10-26"], ["Check against the brief", "2026-10-28"]]);
  assert.equal(plan.next, "2026-10-26");
});

// ---------- today_tasks-2: goals reach course tasks ----------

test("ranking: a course task lines up with its course's project goal, like a task filed under the project", () => {
  reset();
  const goal = repo.insert<Goal>("goals", { title: "Graduate successfully", area: "education", priority: 1, status: "active" });
  const uni = repo.insert<Project>("projects", { name: "University", kind: "university", goal_id: goal.id, status: "active", priority: 2 });
  const course = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures", project_id: uni.id });
  const viaProject = repo.createTask({ title: "Email TA (project)", project_id: uni.id, course_id: course.id, priority: 2, estimate_min: 15 });
  const viaCourse = repo.createTask({ title: "Email TA (course)", course_id: course.id, priority: 2, estimate_min: 15 });
  const ranked = byId(scoreTasks({ now: new Date(2026, 9, 12, 9), profile: MORNING }));
  assert.equal(ranked.get(viaCourse.id)!.score, ranked.get(viaProject.id)!.score, "the same alignment either way");
  assert.ok(ranked.get(viaCourse.id)!.reasons.includes('moves "Graduate successfully"'));
  assert.equal(ranked.get(viaCourse.id)!.goal_title, "Graduate successfully");

  // A course imported from a syllabus has no project: the one active education goal stands in.
  const imported = repo.insert<Course>("courses", { code: "CCT 203", name: "Research Methods" });
  const capture = repo.createTask({ title: "Read week 4", course_id: imported.id });
  assert.equal(byId(scoreTasks({ now: new Date(2026, 9, 12, 9), profile: MORNING })).get(capture.id)!.goal_title, "Graduate successfully");
});

test("inspector goal row: a course task shows its course's goal as inherited", async () => {
  const { taskGoal } = await import("../src/components/task/options");
  const lookups = {
    goals: [{ id: 1, title: "Graduate successfully", area: "education", status: "active" }],
    projects: [{ id: 4, name: "University", kind: "university", goal_id: 1, status: "active" }],
    courses: [{ id: 2, code: "CSC 263", name: "Data Structures", project_id: 4 }],
  };
  const t = { goal_id: null, project_id: null, course_id: 2 } as unknown as Task;
  const g = taskGoal(t, lookups);
  assert.deepEqual([g.goal?.title, g.inherited, g.via], ["Graduate successfully", true, "course"]);
});

// ---------- code_correctness-15, today_tasks-13: honest reasons ----------

test("ranking: do-on days compare as days, stale ones say when, and what held a task back is listed", () => {
  reset();
  const now = new Date(2026, 9, 10, 10, 0); // Sat Oct 10, 10:00
  const timed = repo.createTask({ title: "Timed today", scheduled_for: "2026-10-10T19:00" });
  const thursday = repo.createTask({ title: "Planned Thursday", scheduled_for: "2026-10-08" });
  const old = repo.createTask({ title: "Planned last week", scheduled_for: "2026-10-03" });
  const monday = repo.createTask({ title: "Planned Monday", scheduled_for: "2026-10-12" });
  const first = repo.createTask({ title: "Set up vLLM locally" });
  const blocked = repo.createTask({ title: "Build the endpoint", depends_on: first.id, scheduled_for: "2026-10-12" });
  const r = byId(scoreTasks({ now, profile: MORNING }));
  assert.ok(r.get(timed.id)!.reasons.includes("scheduled for today"), "a time on today's date is still today");
  assert.ok(r.get(timed.id)!.score > r.get(monday.id)!.score);
  assert.ok(r.get(thursday.id)!.reasons.includes("planned for Thursday"));
  assert.ok(r.get(old.id)!.reasons.includes("planned for Oct 3"), JSON.stringify(r.get(old.id)!.reasons));
  assert.ok(!r.get(old.id)!.reasons.includes("scheduled for today"));
  assert.deepEqual(r.get(monday.id)!.holds, ["planned for Monday"]);
  assert.deepEqual(r.get(blocked.id)!.holds, ["planned for Monday", "waits on “Set up vLLM locally”"]);
  assert.equal(reasonSentence(["due in 4 days", "planned for Thursday"], { deadline: "2026-10-14", now }), "Due Wednesday and it was planned for Thursday.");
});

test("ranking: a Do on value that isn't a date counts for nothing and never breaks the ranking", () => {
  reset();
  const t = repo.createTask({ title: "A" });
  db().prepare(`UPDATE tasks SET scheduled_for = 'next week' WHERE id = ?`).run(t.id);
  const [r] = scoreTasks({ now: new Date(2026, 9, 10, 10), profile: MORNING });
  assert.deepEqual([r.id, r.reasons, r.holds], [t.id, [], []]);
  assert.doesNotThrow(() => buildSnapshot(new Date(2026, 9, 10, 10)));
});

// ---------- code_correctness-21: dependency loops ----------

test("dependencies: a task can't wait on itself or on a task waiting on it, and an old loop doesn't block forever", () => {
  reset();
  const a = repo.createTask({ title: "A" });
  const b = repo.createTask({ title: "B", depends_on: a.id });
  assert.throws(() => repo.updateTask(a.id, { depends_on: a.id }), /can't wait on itself/);
  assert.throws(() => repo.updateTask(a.id, { depends_on: b.id }), /wait on each other/);
  assert.equal(task(a.id).depends_on, null, "nothing saved");
  assert.ok(repo.updateTask(b.id, { depends_on: null }), "clearing still works");

  // Loops saved before the check: both rank as unblocked and are flagged.
  db().prepare(`UPDATE tasks SET depends_on = ? WHERE id = ?`).run(b.id, a.id);
  db().prepare(`UPDATE tasks SET depends_on = ? WHERE id = ?`).run(a.id, b.id);
  const self = repo.createTask({ title: "Self" });
  db().prepare(`UPDATE tasks SET depends_on = ? WHERE id = ?`).run(self.id, self.id);
  const r = byId(scoreTasks({ now: new Date(2026, 9, 10, 10), profile: MORNING }));
  for (const id of [a.id, b.id, self.id]) {
    assert.equal(r.get(id)!.blocked, false);
    assert.equal(r.get(id)!.cycle, true);
  }
  assert.ok(!r.get(self.id)!.reasons.some((x) => x.startsWith("unblocks")), "a self-dependency unblocks nothing");
});

// ---------- value_real-14: weights over 100% ----------

test("grades: listed weights over 100% are scaled and flagged, not counted as extra credit", () => {
  // 12 labs at 1.36% and 11 quizzes at 1% beside 75% of other work: 102.32% listed.
  const items = [
    ...Array.from({ length: 12 }, () => ({ weight: 1.36, grade: null })),
    ...Array.from({ length: 11 }, () => ({ weight: 1, grade: null })),
    { weight: 25, grade: 80 },
    { weight: 50, grade: null },
  ];
  const g = gradePicture(items, 80);
  assert.equal(g.overWeight, 2.3);
  assert.equal(g.unlistedWeight, 0);
  // Scaled to 100: earned 20 × 100/102.32 = 19.5; remaining 77.32 × 100/102.32 = 75.6; needed (80 − 19.5) / 75.6.
  assert.deepEqual([g.earned, g.gradedWeight, g.remainingWeight, g.current], [19.5, 24.4, 75.6, 80]);
  assert.equal(g.needed, 80);
  assert.equal(g.maxPossible, 95.1);
  assert.equal(gradeCoverage(g), "24.4% graded, weights add up to 102.3%");
  assert.match(gradeWeightNote(g)!, /add up to 102\.3%/);
  assert.equal(gradeWeightNote(gradePicture([{ weight: 100, grade: 80 }], 75)), null);

  reset();
  const course = repo.insert<Course>("courses", { code: "CCT 211", name: "UI Programming", target_grade: 80 });
  for (const it of items) repo.insert("assessments", { course_id: course.id, title: "Item", ...it, status: it.grade === null ? "upcoming" : "graded" });
  const s = gradeSummary(course);
  assert.equal(s.neededForTarget, 80);
  assert.match(s.weightNote!, /102\.3%/);
});

// ---------- background-16: rolling prep without the scheduler ----------

test("prep: reads keep it rolling at most once an hour, retire finished work and drop copied deadlines", () => {
  reset();
  const now = new Date(2026, 9, 10, 9);
  const course = repo.insert<Course>("courses", { code: "CCT 219", name: "Media Economics" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Term Test", weight: 25, due_at: "2026-10-30T10:00" });
  const s1 = step(exam.id, 0, "Review chapters 1–3", 14);
  ensurePrepFresh(now);
  assert.ok(stepRow(s1).task_id, "a step 14 days before a test 20 days out is within two weeks");
  const s2 = step(exam.id, 1, "Practice test", 13);
  ensurePrepFresh(new Date(2026, 9, 10, 9, 30));
  assert.equal(stepRow(s2).task_id, null, "within the hour nothing runs again");
  ensurePrepFresh(new Date(2026, 9, 10, 10, 1));
  assert.ok(stepRow(s2).task_id, "an hour on it does");

  // A prep task from older prep (its exam's date copied as its deadline) loses the copy and keeps
  // its day; a step the person moved with Not today has no deadline to fall behind.
  const legacy = stepRow(s1).task_id!;
  db().prepare(`UPDATE tasks SET deadline = '2026-10-30T10:00' WHERE id = ?`).run(legacy);
  const moved = stepRow(s2).task_id!;
  db().prepare(`UPDATE tasks SET scheduled_for = '2026-10-19', reschedule_count = 1 WHERE id = ?`).run(moved);
  ensurePrepFresh(new Date(2026, 9, 10, 11, 2));
  assert.deepEqual([task(legacy).deadline, task(legacy).scheduled_for], [null, "2026-10-16"]);
  assert.equal(task(moved).deadline, null);
  assert.ok(!byId(scoreTasks({ now: new Date(2026, 9, 20, 9), profile: MORNING })).get(moved)!.reasons.includes("overdue"));

  // Graded some other way (a re-import writes the row directly): the next read retires the prep.
  repo.update("assessments", exam.id, { status: "graded", grade: 90 });
  db().prepare(`UPDATE tasks SET reschedule_count = 0, created_at = updated_at WHERE id = ?`).run(moved);
  ensurePrepFresh(new Date(2026, 9, 10, 12, 3));
  assert.equal(task(legacy).status, "cancelled");
  assert.equal(task(moved).status, "cancelled");

  // A quiz written half an hour ago that nobody marked done: its untouched prep goes at once,
  // started prep stays.
  const quiz = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "quiz", title: "Quiz 1", weight: 5, due_at: "2026-10-14T10:00" });
  step(quiz.id, 0, "Skim week 3", 2);
  step(quiz.id, 1, "Practice problems", 1);
  const [skim, practice] = materializePrep(now, [quiz.id]);
  age([skim, practice]);
  repo.updateTask(practice, { status: "in_progress" });
  ensurePrepFresh(new Date(2026, 9, 14, 9, 30));
  assert.deepEqual([task(skim).status, task(practice).status], ["todo", "in_progress"], "not before it");
  ensurePrepFresh(new Date(2026, 9, 14, 10, 31));
  assert.deepEqual([task(skim).status, task(practice).status], ["cancelled", "in_progress"]);
});

test("prep and ranking: a provisional date inside a range isn't over until the range is", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CCT 260", name: "Web Design" });
  // "In-class test in week 6": the sitting takes the range's first day until the real one is set.
  const test6 = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "In-class test", weight: 20, due_at: "2026-10-19", due_window: "2026-10-19/2026-10-23" });
  step(test6.id, 0, "Review weeks 1–5", 2);
  const [p] = materializePrep(new Date(2026, 9, 10, 9), [test6.id]);
  const now = new Date(2026, 9, 20, 9);
  const t = byId(scoreTasks({ now, profile: MORNING })).get(p)!;
  assert.deepEqual([t.holds!.some((h) => h.includes("past its date")), t.reasons.includes("overdue"), t.ranked_due], [false, false, "2026-10-23"]);
  ensurePrepFresh(now);
  assert.equal(task(p).status, "todo", "its prep stays while the test can still come");
  ensurePrepFresh(new Date(2026, 9, 24, 9));
  assert.equal(task(p).status, "cancelled", "and goes once the range is over");
});

// ---------- assistant-14: the deep-work window ----------

test("ranking: long or high-energy work fits the deep-work window better than the small hours", () => {
  reset();
  const deep = repo.createTask({ title: "Study chapter 5", estimate_min: 50, energy: "high" });
  const light = repo.createTask({ title: "Email the TA", estimate_min: 10, energy: "low" });
  const evening = { deep_work: "evening" as const };
  const at = (h: number) => byId(scoreTasks({ now: new Date(2026, 9, 12, h), profile: evening }));
  const night = at(3);
  const eight = at(20);
  assert.equal(eight.get(deep.id)!.score - night.get(deep.id)!.score, 8, "+4 inside the window, −4 outside");
  assert.ok(night.get(deep.id)!.holds!.includes("outside your deep-work hours"));
  assert.equal(eight.get(light.id)!.score, night.get(light.id)!.score, "light work doesn't care");
  // An energy set for today says more than the clock.
  const said = byId(scoreTasks({ now: new Date(2026, 9, 12, 3), profile: evening, energy: "high" }));
  assert.ok(!said.get(deep.id)!.holds!.includes("outside your deep-work hours"));
});

