import "./setup";
import "./next-als";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GET as listRows } from "../src/app/api/data/[table]/route";
import { UpNext } from "../src/app/university/_components/UpNext";
import { groupUpNext } from "../src/app/university/_components/data";
import { AssistantProvider } from "../src/components/assistant/store";
import { NowBlock, showsLead, type NowShell } from "../src/components/today/NowBlock";
import { buildContext } from "../src/lib/ai/context";
import { anthropic } from "../src/lib/ai/model";
import { db } from "../src/lib/db";
import { leadOpenToday, leadOutranks } from "../src/lib/lead-rule";
import { runNotificationRules } from "../src/lib/notify";
import { planCoursePrep, planDates } from "../src/lib/prep";
import { scoreTasks } from "../src/lib/priority";
import * as repo from "../src/lib/repo";
import { buildSnapshot } from "../src/lib/snapshot";
import { reopenImportedPast, tidyImports } from "../src/lib/syllabus-rules";
import { addDays, isoDate } from "../src/lib/time";
import type { Assessment, Course, Memory, Task } from "../src/lib/types";

// Final re-verification, area value_real: the graded item on its due day (value_real-1), the
// free-window nudge naming what Today names, a lapsed syllabus to-do, late plans that drop no step,
// the items a stale memory names (value_real-11), past items an old import marked done
// (value_real-15), and the one-time tidies running before any list reads.

const TABLES = ["tasks", "prep_steps", "assessments", "courses", "documents", "memories", "notifications", "goals", "projects", "events", "activity", "plans", "settings"];
function wipe() {
  for (const t of TABLES) db().prepare(`DELETE FROM ${t}`).run();
}

/** Saturday October 10 and Tuesday October 13, 2026, local: the audit's week. */
const SAT = new Date(2026, 9, 10, 10, 0);
const TUE = new Date(2026, 9, 13, 10, 0);

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/ /g, " ").replace(/\s+/g, " ");
const shellOf = (doneToday: number): NowShell => ({ focus: null, doneToday, hasApiKey: true, freeWindow: null });
const nowBlock = (now: Date, snapshot = buildSnapshot(now), doneToday = 0) =>
  renderToStaticMarkup(
    createElement(
      AssistantProvider,
      { offline: false } as ComponentProps<typeof AssistantProvider>,
      createElement(NowBlock, { snapshot, shell: shellOf(doneToday), now, shortcuts: false }),
    ),
  );
/** The block's buttons and links, with which one is the primary. */
const controls = (html: string) =>
  [...html.matchAll(/<(?:button|a)\b([^>]*)>(.*?)<\/(?:button|a)>/g)].map(([, attrs, inner]) => ({
    label: text(inner).trim().replace(/\s+[A-Z]$/, ""),
    primary: /data-now-primary=""/.test(attrs),
  }));

/** The real week, shrunk: CCT211's 20% project due Tuesday night with a 1% quiz, and CCT203's syllabus to-do (a survey due Wednesday noon). */
function week() {
  wipe();
  const cct211 = repo.insert<Course>("courses", { code: "CCT211", name: "Fundamentals of User Interface Programming", difficulty: 3 });
  const cct203 = repo.insert<Course>("courses", { code: "CCT203", name: "CCT203" });
  const project = repo.insert<Assessment>("assessments", { course_id: cct211.id, kind: "project", title: "Project 1", weight: 20, due_at: "2026-10-13T23:59" });
  const quiz = repo.insert<Assessment>("assessments", { course_id: cct211.id, kind: "quiz", title: "Week 6 Kahoot Quiz", weight: 1, due_at: "2026-10-13T23:59" });
  const survey = repo.createTask({ title: "Complete class SurveyMonkey survey", course_id: cct203.id, deadline: "2026-10-14T12:00" });
  db().prepare(`UPDATE tasks SET created_by = 'syllabus' WHERE id = ?`).run(survey.id);
  return { cct211, cct203, project, quiz, survey };
}

// ---------- value_real-1: on its due day the graded item still leads ----------

test("value_real-1: on the due day a 20% project with nothing tracked leads over a 0% to-do, with Add task first and Mark done", () => {
  const { project, survey } = week();
  const s = buildSnapshot(TUE);
  assert.equal(s.next?.id, survey.id, "the engine's top task is the survey");
  assert.equal(s.lead?.id, project.id);
  assert.equal(s.lead?.plannable, false, "Plan prep no longer takes it on its due day");
  assert.ok(leadOutranks(s.lead, s.next!), `the item outranks the to-do (${s.lead!.points} against ${s.next!.score})`);

  const html = nowBlock(TUE, s);
  const t = text(html);
  assert.match(html, new RegExp(`data-now-item="${project.id}"`), "the item leads, not the survey");
  assert.doesNotMatch(html, /data-now-task=/);
  assert.match(t, /Due today at 23:59, 20% of your CCT211 grade\./);
  assert.match(t, /Too late for a prep plan\. Add what's left as a task\./);
  assert.doesNotMatch(t, /Plan prep|No prep plan yet/);
  const buttons = controls(html);
  assert.deepEqual(buttons.filter((b) => b.primary).map((b) => b.label), ["Add task"]);
  assert.ok(buttons.some((b) => b.label === "Mark done"), "Mark done lets a handed-in item go");
});

test("value_real-1: with the to-do done, the block never says “You're clear for today” while the project is due tonight", () => {
  const { project, survey } = week();
  repo.updateTask(survey.id, { status: "done" });
  const evening = new Date(2026, 9, 13, 20, 0);
  const s = buildSnapshot(evening);
  assert.equal(s.openTaskCount, 0);
  assert.ok(leadOpenToday(s.lead, evening));
  assert.equal(showsLead(s, null, 1, evening), true, "due today with nothing toward it: shown whatever is done");
  assert.equal(showsLead(s, null, 1), false, "without the clock the old rule stands (a later day, something done)");
  const html = nowBlock(evening, s, 1);
  assert.match(html, new RegExp(`data-now-item="${project.id}"`));
  assert.doesNotMatch(text(html), /clear for today/);
});

test("value_real-1: All done with graded work still due today says the list is clear, not the day", () => {
  const { project, survey } = week();
  repo.updateTask(survey.id, { status: "done" });
  // Another item leads, or this one is planned: the done variant still sees the 20% due tonight.
  const s = { ...buildSnapshot(TUE), lead: null };
  let t = text(nowBlock(TUE, s, 1));
  assert.match(t, /Nothing left on your list today\./);
  assert.match(t, /Still due today: Project 1 at 23:59, 20% of your CCT211 grade\./);
  assert.doesNotMatch(t, /clear for today/);

  // Only the 1% quiz left today: that is a clear day.
  repo.updateEntity("assessments", project.id, { status: "done" });
  t = text(nowBlock(TUE, { ...buildSnapshot(TUE), lead: null }, 1));
  assert.match(t, /You're clear for today\./);
});

test("value_real-1: the outrank rule needs no plan and nothing on the list, whatever the day", () => {
  const lead = { due: "2026-10-13T23:59", need_min: 1050, points: 70, prep: { planned: false, open: 0, done: 0, waiting: 0, next: null } };
  assert.equal(leadOutranks(lead, { score: 54 }), true);
  assert.equal(leadOutranks(lead, { score: 61 }), false, "within the margin the task keeps the block");
  assert.equal(leadOutranks({ ...lead, prep: { ...lead.prep, open: 1 } }, { score: 10 }), false, "a task toward it moves it");
  assert.equal(leadOutranks({ ...lead, prep: { ...lead.prep, planned: true } }, { score: 10 }), false, "a plan moves it");
  assert.equal(leadOpenToday(lead, TUE), true);
  assert.equal(leadOpenToday(lead, SAT), false);
  assert.equal(leadOpenToday({ ...lead, need_min: 0 }, TUE), false, "nothing left to do");
});

// ---------- regression: the free-window nudge names what Today names ----------

test("free-window nudge: names the graded item Today leads with, not the to-do the engine ranks first", () => {
  const { project, survey } = week();
  const s = buildSnapshot(SAT);
  assert.equal(s.next?.id, survey.id);
  assert.match(nowBlock(SAT, s), new RegExp(`data-now-item="${project.id}"`), "Today leads with the project");
  const made = runNotificationRules(SAT);
  const free = made.find((n) => n.kind === "free_window");
  assert.ok(free, `a free-window nudge: ${JSON.stringify(made.map((n) => n.kind))}`);
  assert.match(free.body ?? "", /^Highest-value work: “Project 1”, 20% of CCT211\. Nothing on your list toward it yet\.$/);
  assert.equal(free.task_id, null);
  assert.doesNotMatch(free.body ?? "", /SurveyMonkey/);
});

test("free-window nudge: names the top task when the item doesn't outrank it", () => {
  const { cct211, project } = week();
  const own = repo.createTask({ title: "Draft the Project 1 game loop", course_id: cct211.id, assessment_id: project.id, estimate_min: 90 });
  const made = runNotificationRules(SAT);
  const free = made.find((n) => n.kind === "free_window")!;
  assert.match(free.body ?? "", /^Highest-value task: “Draft the Project 1 game loop”, 1\sh\s30\smin\.$/);
  assert.equal(free.task_id, own.id);
});

// ---------- regression: a syllabus to-do whose time has passed ----------

test("lapsed syllabus to-do: sinks once its time passes, with a hold; the person's own overdue task does not", () => {
  const { survey, cct203 } = week();
  const own = repo.createTask({ title: "Email the TA about the survey", course_id: cct203.id, deadline: "2026-10-14T12:00" });
  const before = scoreTasks({ now: new Date(2026, 9, 14, 11, 0) });
  assert.ok(!(before.find((t) => t.id === survey.id)!.holds ?? []).includes("its date from the syllabus has passed"), "before noon it stands");

  const after = scoreTasks({ now: new Date(2026, 9, 15, 10, 0) });
  const lapsed = after.find((t) => t.id === survey.id)!;
  const mine = after.find((t) => t.id === own.id)!;
  assert.ok((lapsed.holds ?? []).includes("its date from the syllabus has passed"));
  assert.ok(lapsed.score <= mine.score * 0.3 + 0.1, `sunk like moot work: ${lapsed.score} against ${mine.score}`);
  assert.ok(mine.reasons.includes("overdue") && !(mine.holds ?? []).length, "an overdue task the person added keeps its urgency");

  // Started, it stays the person's.
  repo.updateTask(survey.id, { status: "in_progress" });
  const started = scoreTasks({ now: new Date(2026, 9, 15, 10, 0) }).find((t) => t.id === survey.id)!;
  assert.ok(!(started.holds ?? []).includes("its date from the syllabus has passed"));
});

test("free-window nudge on Oct 15: the 25% midterm tomorrow, not the survey whose noon deadline passed", () => {
  wipe();
  const cct224 = repo.insert<Course>("courses", { code: "CCT224", name: "Organizational Studies I", difficulty: 3 });
  const cct203 = repo.insert<Course>("courses", { code: "CCT203", name: "CCT203" });
  repo.insert<Assessment>("assessments", { course_id: cct224.id, kind: "exam", title: "Mid-term", weight: 25, due_at: "2026-10-16" });
  const survey = repo.createTask({ title: "Complete class SurveyMonkey survey", course_id: cct203.id, deadline: "2026-10-14T12:00" });
  db().prepare(`UPDATE tasks SET created_by = 'syllabus' WHERE id = ?`).run(survey.id);
  const oct15 = new Date(2026, 9, 15, 10, 0);
  const free = runNotificationRules(oct15).find((n) => n.kind === "free_window");
  assert.ok(free);
  assert.match(free.body ?? "", /^Highest-value work: “Mid-term”, 25% of CCT224\./);
  assert.match(nowBlock(oct15), /data-now-item=/, "Today agrees");
});

// ---------- regression (value_real-8): late plans drop no step ----------

test("planDates: a late plan keeps every step while a day is left, spread as evenly as the days allow", () => {
  // The Pygame plan's days_before, planned Sunday for Tuesday: reading the brief and building the core loop stay.
  assert.deepEqual(planDates([3, 3, 2, 2, 1, 1], "2026-10-13", "2026-10-11"), ["2026-10-11", "2026-10-11", "2026-10-11", "2026-10-12", "2026-10-12", "2026-10-12"]);
  assert.deepEqual(planDates([3, 3, 2, 2, 1, 1], "2026-10-13", "2026-10-12"), Array(6).fill("2026-10-12"));
  // A 12-step plan made three days out: four a day, none dropped.
  const twelve = planDates([35, 30, 28, 25, 21, 18, 14, 10, 7, 4, 2, 1], "2026-10-13", "2026-10-10");
  assert.equal(twelve.filter(Boolean).length, 12);
  assert.deepEqual([...new Set(twelve)], ["2026-10-10", "2026-10-11", "2026-10-12"]);
  // When two a day hold them, nothing changes: the late steps spread before the next on-time one.
  assert.deepEqual(planDates([10, 7, 4, 2], "2026-10-13", "2026-10-09"), ["2026-10-09", "2026-10-09", "2026-10-10", "2026-10-11"]);
  // No day left: too late for all of it.
  assert.deepEqual(planDates([3, 1], "2026-10-13", "2026-10-13"), [null, null]);
});

test("plan prep three days out: asks for fewer, longer sittings and schedules every step it gets", async () => {
  wipe();
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  const course = repo.insert<Course>("courses", { code: "CCT211", name: "UI Programming", difficulty: 3 });
  const project = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "project", title: "Project 1", weight: 20, due_at: "2026-10-13T23:59" });
  let prompt = "";
  const messages = anthropic().beta.messages as unknown as { parse: (req: { messages: { content: string }[] }) => Promise<unknown> };
  const original = messages.parse;
  // The verifier's mock: twelve parts, as if the days left were ignored.
  messages.parse = async (req) => {
    prompt = req.messages[0].content;
    return {
      stop_reason: "end_turn",
      parsed_output: {
        plans: [{ assessment_id: project.id, steps: Array.from({ length: 12 }, (_, i) => ({ title: `Build part ${i + 1}`, days_before: 36 - i * 3, estimate_min: 120, energy: "high" })) }],
      },
    };
  };
  try {
    const r = await planCoursePrep(course.id, { now: SAT });
    assert.match(prompt, /in about 6 steps \(only 3 days left before it's due: fewer, longer sittings, at most 2 a day, and keep the first steps the rest builds on\)/);
    assert.equal(r.left, 0);
    const steps = db().prepare(`SELECT title, scheduled_at, task_id FROM prep_steps WHERE assessment_id = ? ORDER BY position`).all(project.id) as {
      title: string;
      scheduled_at: string | null;
      task_id: number | null;
    }[];
    assert.equal(steps.length, 12, "the weight's own limit, not the days', bounds what is kept");
    assert.deepEqual(steps.filter((s) => s.task_id === null).map((s) => s.title), [], "no step closed without a task");
    const days = db().prepare(`SELECT DISTINCT scheduled_for FROM tasks WHERE assessment_id = ? ORDER BY scheduled_for`).pluck().all(project.id);
    assert.deepEqual(days, ["2026-10-10", "2026-10-11", "2026-10-12"]);
  } finally {
    messages.parse = original;
  }
});

// ---------- value_real-11: an item a stale memory names is in the context as it stands ----------

test("value_real-11: after a date edit the context lists the item a dated course memory names, beside that memory", () => {
  wipe();
  const now = new Date();
  const day = (n: number) => isoDate(addDays(now, n));
  const cct260 = repo.insert<Course>("courses", { code: "CCT260H5 F", name: "Web Development" });
  const audit = repo.insert<Assessment>("assessments", { course_id: cct260.id, kind: "assignment", title: "Accessibility Audit and Improvements", weight: 10, due_at: day(38) });
  repo.insert<Assessment>("assessments", { course_id: cct260.id, kind: "exam", title: "Final Exam", weight: 30, due_at: null });
  repo.insert<Memory>("memories", {
    type: "fact",
    content: `CCT260H5 Accessibility Audit (10%, window ${day(37)} to ${day(41)}): improve accessibility of a website from earlier labs using WCAG guidelines.`,
    importance: 0.8,
    source: "syllabus",
    course_id: cct260.id,
  });
  repo.insert<Memory>("memories", { type: "fact", content: "CCT260H5 final exam (30%) tests HTML and CSS skills.", importance: 0.6, source: "syllabus", course_id: cct260.id });
  repo.updateEntity("assessments", audit.id, { due_at: day(48) });

  const named = (ctx: string) => {
    const at = ctx.indexOf("## Items named here");
    return at < 0 ? "" : ctx.slice(at, ctx.indexOf("\n\n", at) < 0 ? undefined : ctx.indexOf("\n\n", at));
  };
  const ctx = buildContext("When is the CCT260 accessibility audit due?");
  assert.match(ctx, /Accessibility Audit \(10%, window/, "the memory is there");
  assert.match(named(ctx), new RegExp(`\\[a${audit.id}\\] CCT260H5 F assignment: Accessibility Audit and Improvements — ${day(48)} `), "and so is the item, with the new date");
  assert.match(named(ctx), /these hold/);
  assert.doesNotMatch(named(ctx), /Final Exam/, "an undated item a memory names without a date isn't pulled in");

  // Without the course named, two of its title words still find it; an unrelated message lists nothing.
  assert.match(named(buildContext("when's the accessibility audit?")), new RegExp(`\\[a${audit.id}\\]`));
  assert.equal(named(buildContext("Plan my evening")), "");
});

// ---------- value_real-15: past items an old import marked done are asked about ----------

/** An import as the code before the audit left it: past items inserted done, the document listing what it created. */
function oldImport() {
  wipe();
  const course = repo.insert<Course>("courses", { code: "CCT203", name: "CCT203" });
  const at = "2026-10-09 17:45:43";
  const insert = (title: string, due: string, weight: number, status: string, grade: number | null = null) => {
    const id = Number(
      db()
        .prepare(`INSERT INTO assessments (course_id, kind, title, due_at, weight, status, grade, created_at) VALUES (?, 'assignment', ?, ?, ?, ?, ?, ?)`)
        .run(course.id, title, due, weight, status, grade, at).lastInsertRowid,
    );
    return id;
  };
  const review = insert("Literature Review", "2026-10-07", 10, "done");
  const lab = insert("Lab 1", "2026-09-14T23:59", 1.36, "done");
  const graded = insert("Quiz 1", "2026-09-20", 2, "graded", 90);
  const midterm = insert("Mid-Term Test", "2026-11-04T13:00", 20, "upcoming");
  // Marked done by the person, never created by an import: theirs.
  const own = insert("Reading response", "2026-10-01", 5, "done");
  db()
    .prepare(`INSERT INTO documents (kind, course_id, filename, mime, size, path, status, result, created_at) VALUES ('syllabus', ?, 'CCT203.pdf', 'application/pdf', 1, '', 'imported', ?, ?)`)
    .run(course.id, JSON.stringify({ course_id: course.id, assessments_created: [review, lab, graded, midterm] }), at);
  return { course, review, lab, graded, midterm, own };
}

test("value_real-15: items an old import marked done go back to Past due once, asked like any other", () => {
  const { review, lab, graded, midterm, own } = oldImport();
  const status = (id: number) => db().prepare(`SELECT status FROM assessments WHERE id = ?`).pluck().get(id);
  assert.deepEqual(reopenImportedPast().sort((a, b) => a - b), [review, lab].sort((a, b) => a - b));
  assert.equal(status(review), "upcoming");
  assert.equal(status(lab), "upcoming");
  assert.equal(status(graded), "graded", "a graded item stays");
  assert.equal(status(midterm), "upcoming");
  assert.equal(status(own), "done", "an item no import created stays as the person left it");
  const record = JSON.parse(db().prepare(`SELECT value FROM settings WHERE key = 'syllabus_past_reopened'`).pluck().get() as string);
  assert.deepEqual([...record.ids].sort(), [review, lab].sort());
  assert.match(db().prepare(`SELECT summary FROM activity WHERE kind = 'syllabus_past_reopened'`).pluck().get() as string, /^Moved 2 items an earlier syllabus import had marked done to Past due/);

  // Once per database: the person's Done afterwards stands.
  repo.updateEntity("assessments", review, { status: "done" });
  tidyImports();
  buildSnapshot(TUE);
  assert.equal(status(review), "done");

  // University asks: Past due, heaviest first, says its question once.
  const all = repo.list<Assessment>("assessments");
  const past = groupUpNext(all, new Date(2026, 9, 14, 10)).groups.find((g) => g.key === "overdue")!;
  assert.deepEqual(past.items.map((a) => a.title), ["Lab 1"]);
  const html = renderToStaticMarkup(createElement(UpNext, { assessments: all, courses: repo.list<Course>("courses"), tasks: [] as Task[], now: new Date(2026, 9, 14, 10), onEdit: () => {} }));
  assert.match(text(html), /Past due 1 Handed in or sat already\? Mark it done, then add the grade once it’s back\./);
});

test("the one-time tidies run before Memory or University list anything, so counts never move once Today opens", async () => {
  const { course, review } = oldImport();
  repo.insert<Memory>("memories", { type: "fact", content: "CCT203 Literature Review (10%) is due 2026-10-07.", importance: 0.9, source: "syllabus", course_id: course.id });
  repo.insert<Memory>("memories", { type: "fact", content: "CCT203 late policy: −10% per day.", importance: 0.9, source: "syllabus", course_id: course.id });
  const get = async (table: string) => {
    const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
    const res = await workAsyncStorage.run({ forceStatic: true, route: "/test" } as never, () =>
      listRows(new Request(`http://127.0.0.1:3100/api/data/${table}`), { params: Promise.resolve({ table }) }),
    );
    return (await res.json()) as { id: number; status?: string; content?: string }[];
  };
  const memories = await get("memories");
  assert.deepEqual(memories.map((m) => m.content), ["CCT203 late policy: −10% per day."], "the date copy is gone before the first list");
  const items = await get("assessments");
  assert.equal(items.find((a) => a.id === review)?.status, "upcoming", "and the past item is reopened before University reads it");
  buildSnapshot(TUE);
  assert.equal((await get("memories")).length, 1, "opening Today changes nothing after");
});
