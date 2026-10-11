import "./setup";
import "./next-als";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { upNextGroups } from "../src/app/_components/UpNext";
import { DueSoon, type DueSoonItem } from "../src/app/calendar/_components/CalendarRail";
import { provisionalRange, type LaneItem } from "../src/app/calendar/_components/model";
import { LaneChip } from "../src/app/calendar/_components/TimeGrid";
import { memoryText } from "../src/app/memory/_components/memory";
import { dayPhrase, toReceipt } from "../src/components/assistant/humanize";
import { addedCopy } from "../src/components/task/actions";
import { eventSource } from "../src/components/today/DaySpine";
import { executeTool } from "../src/lib/ai/tools";
import { dueWindowText } from "../src/lib/assessmentDates";
import { addCourseTodos } from "../src/lib/classes";
import { db } from "../src/lib/db";
import { FEED_PATH, guard } from "../src/lib/guard";
import { materializePrep, ensurePrepFresh } from "../src/lib/prep";
import { neglectedGoals, scoreTasks } from "../src/lib/priority";
import { getProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { applySyllabus, dueOf } from "../src/lib/syllabus";
import { addDays, isoDate } from "../src/lib/time";
import type { Assessment, ContentItem, Course, Project, ScoredTask, Task } from "../src/lib/types";
import { deleteImpact } from "../src/lib/undo";

// The Oct 10 2026 audit, wave 2 "leftovers": the cross-cluster follow-ups wave 1 left behind.

// Route handlers load on first use, after ./next-als has given Next its AsyncLocalStorage.
const routes = async () => ({
  ...(await import("../src/app/api/data/[table]/[id]/route")),
  createRow: (await import("../src/app/api/data/[table]/route")).POST,
  feedGET: (await import("../src/app/api/calendar/feed/[token]/route")).GET,
  subscription: await import("../src/app/api/calendar/subscription/route"),
  workspaceGET: (await import("../src/app/api/projects/[id]/route")).GET,
});

const ROOT = path.resolve(__dirname, "..");
const APP = "http://127.0.0.1:3100";
const d = (n: number) => isoDate(addDays(new Date(), n));
const MORNING = { deep_work: "morning" as const };

function reset() {
  for (const t of [
    "prep_steps", "activity", "habit_logs", "habits", "focus_sessions", "plans", "workouts", "tasks", "metrics", "experiments",
    "content_items", "memories", "assessments", "courses", "projects", "goals", "events", "calendar_sources",
  ])
    db().prepare(`DELETE FROM ${t}`).run();
  db().prepare(`DELETE FROM settings WHERE key IN ('prep_checked_at', 'profile', 'calendar_feed_token', 'calendar_feed_token_previous')`).run();
}

async function inRequest<T>(fn: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  return workAsyncStorage.run({ forceStatic: true, route: "/test" } as never, fn);
}

const jsonReq = (pathname: string, method: string, body?: unknown) =>
  new Request(`${APP}${pathname}`, {
    method,
    headers: { host: "127.0.0.1:3100", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- L-addedcopy-clip ----------

test("L-addedcopy-clip: the added toast cuts a long title and a long project name at 48 characters", () => {
  const title = "Write the long-form investor update covering churn, pricing and the hiring plan for Q1";
  const project: Project = { id: 7, name: "ZamonPrep — national exam preparation for Uzbek high-school students" } as Project;
  const text = addedCopy(title, { project_id: 7 }, { projects: [project], courses: [], goals: [] });
  assert.equal(text, `Added “${title.slice(0, 47).trimEnd()}…” in ${project.name.slice(0, 47).trimEnd()}…`);
  assert.equal(
    addedCopy("Email TA", { project_id: 7 }, { projects: [{ ...project, name: "CSC 263" }], courses: [], goals: [] }),
    "Added “Email TA” in CSC 263",
    "short names stay whole",
  );
});

// ---------- L-dayspine-sourcefile ----------

test("L-dayspine-sourcefile: a Today spine event from an imported .ics file says it came from a file", () => {
  const sources = [
    { id: 1, name: "ACORN timetable", last_synced: "2026-10-08 12:00:00", url: "file:acorn.ics" },
    { id: 2, name: "Google Calendar", last_synced: "2026-10-10 11:00:00", url: "https://calendar.google.com/x.ics" },
  ];
  assert.deepEqual(eventSource(sources, { source_id: 1 }), { sourceName: "ACORN timetable", sourceSyncedAt: "2026-10-08 12:00:00", sourceFile: true });
  assert.equal(eventSource(sources, { source_id: 2 }).sourceFile, false, "a synced address reads 'synced'");
  assert.deepEqual(eventSource(sources, { source_id: null }), { sourceName: null, sourceSyncedAt: null, sourceFile: false }, "a local event names no source");
  assert.equal(eventSource([{ id: 1, name: "Old" }], { source_id: 1 }).sourceFile, false, "a source list without urls (specimens) still works");
});

// ---------- L-calendar-provisional ----------

test("L-calendar-provisional: a provisional date says 'not confirmed' on the calendar's chips, rail and agenda", () => {
  const base = { id: 3, course_id: 1, kind: "quiz", title: "Quiz 3", weight: 5, grade: null, status: "upcoming", topics: null, notes: null, course: "MAT 223" };
  const windowed = { ...base, due_at: "2026-10-19", due_window: "2026-10-19/2026-10-23" } as unknown as Assessment & { course: string | null };
  const stated = { ...windowed, due_window: null };
  assert.equal(dueWindowText(windowed), "Oct 19–23");
  assert.equal(dueWindowText({ due_window: "2026-10-30/2026-11-02" }), "Oct 30 – Nov 2");
  assert.equal(provisionalRange(windowed), "Oct 19–23");
  assert.equal(provisionalRange(stated), null);
  assert.equal(provisionalRange({ ...windowed, status: "done" }), null, "settled work's date no longer matters");

  const chip = (a: typeof windowed) =>
    renderToStaticMarkup(
      createElement(LaneChip, {
        item: { type: "assessment", key: "x3", day: "2026-10-19", title: a.title, assessment: a } as LaneItem,
        today: "2026-10-10",
        onLane: () => {},
        onComplete: () => {},
      }),
    );
  const html = chip(windowed);
  assert.match(html, /title="MAT 223 Quiz 3, 5%, Oct 19–23, not confirmed"/);
  assert.match(html, /aria-label="MAT 223 quiz Quiz 3, 5%, Oct 19–23, not confirmed"/);
  assert.match(html, />not confirmed</, "said in words where the chip has room");
  assert.doesNotMatch(chip(stated), /not confirmed/, "a stated date says nothing more");
  // A week column (~100px) hides the words, so the chip carries a visible mark at any width: a
  // dashed outline (dashed means proposed), drawn by a pseudo-element; a stated date has none.
  assert.match(html, /<button[^>]*class="[^"]*before:border-dashed before:border-line-strong[^"]*"/);
  assert.doesNotMatch(chip(stated), /border-dashed/);

  const item: DueSoonItem = { type: "assessment", key: "a3", due: "2026-10-19", title: "Quiz 3", assessment: windowed, course: { id: 1, code: "MAT 223", name: "Linear Algebra" } };
  const rail = renderToStaticMarkup(createElement(DueSoon, { items: [item], error: null, onRetry: () => {}, now: new Date(2026, 9, 10, 12), onOpen: () => {} }));
  assert.match(rail, /, Oct 19–23, not confirmed/);
  // The rail's day has the same dashed outline, and the range on hover.
  assert.match(rail, /<span title="Quiz 3, Oct 19–23, not confirmed" class="[^"]*before:border-dashed[^"]*">Mon 19<\/span>/);
  const statedRail = renderToStaticMarkup(createElement(DueSoon, { items: [{ ...item, assessment: stated }], error: null, onRetry: () => {}, now: new Date(2026, 9, 10, 12), onOpen: () => {} }));
  assert.doesNotMatch(statedRail, /border-dashed|not confirmed/);

  // The phone's agenda row (Agenda.tsx) and the timed marker read the same helper.
  const agenda = fs.readFileSync(path.join(ROOT, "src/app/calendar/_components/Agenda.tsx"), "utf8");
  assert.match(agenda, /range \? `\$\{range\}, not confirmed`/);
});

// ---------- L-repo-workouttask ----------

test("L-repo-workouttask: logging a workout offers to complete a workout task, never 'Run payroll'", () => {
  reset();
  const today = isoDate();
  const health = repo.insert<{ id: number }>("goals", { title: "Get strong", area: "health", status: "active" });
  repo.insert("habits", { name: "Gym", goal_id: health.id, active: 1 });
  const log = () => (repo.createEntity("workouts", { date: today, kind: "strength", title: "Upper body", duration_min: 50 }) as { also_complete: { id: number; title: string } | null }).also_complete;

  const payroll = repo.createTask({ title: "Run payroll", scheduled_for: today });
  repo.createTask({ title: "Train new hire", scheduled_for: today });
  assert.equal(log(), null, "a training word alone is not a workout (lib/workout isWorkoutTask)");

  // In a plan block that isn't a workout block, it still isn't one.
  repo.savePlan(today, [{ start: "10:00", end: "11:00", title: "Run payroll", kind: "task", task_id: payroll.id }]);
  assert.equal(log(), null);

  const squat = repo.createTask({ title: "Squat program week 1", scheduled_for: today, goal_id: health.id });
  assert.deepEqual(log(), { id: squat.id, title: "Squat program week 1" }, "under a health goal, an exercise word counts, as the gap check reads it");

  const leg = repo.createTask({ title: "Mobility work", scheduled_for: d(2) });
  repo.savePlan(today, [{ start: "17:00", end: "18:00", title: "Mobility work", kind: "gym", task_id: leg.id }]);
  assert.deepEqual(log(), { id: leg.id, title: "Mobility work" }, "a task on today's gym block leads");

  const due = repo.createTask({ title: "Gym — upper body", deadline: d(1) });
  repo.savePlan(today, []);
  repo.updateTask(squat.id, { status: "done" });
  assert.equal(log(), null, "due another day: not today's workout");
  repo.updateTask(due.id, { deadline: today }, { origin: "assistant" });
  assert.deepEqual(log(), { id: due.id, title: "Gym — upper body" }, "a workout task due today counts too");
});

// ---------- L-data-date-validation ----------

test("L-data-date-validation: the data API refuses a date field that isn't a date, with a sentence", async () => {
  reset();
  const { PATCH: patchRow, createRow } = await routes();
  const t = repo.createTask({ title: "Read chapter 5", deadline: d(3) });
  const patch = (table: string, id: number, body: unknown) => patchRow(jsonReq(`/api/data/${table}/${id}`, "PATCH", body), { params: Promise.resolve({ table, id: String(id) }) });
  const post = (table: string, body: unknown) => createRow(jsonReq(`/api/data/${table}`, "POST", body), { params: Promise.resolve({ table }) });

  const bad = await patch("tasks", t.id, { scheduled_for: "next week" });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'scheduled_for must be a date like 2026-10-14 or 2026-10-14T09:30, not "next week".');
  for (const deadline of ["2026-13-01", "2026-02-30", "2026-10-14T25:00", "Friday", 20261014])
    assert.equal((await patch("tasks", t.id, { deadline })).status, 400, String(deadline));
  const after = repo.get<Task>("tasks", t.id)!;
  assert.equal(after.deadline, d(3), "nothing reached the database");
  assert.equal(after.reschedule_count, 0, "a refused date logs no deferral");
  assert.equal((db().prepare(`SELECT COUNT(*) AS n FROM activity WHERE task_id = ? AND kind = 'task_deferred'`).get(t.id) as { n: number }).n, 0);

  for (const ok of [{ deadline: "2026-10-14T09:30" }, { scheduled_for: "2026-10-12" }, { deadline: null }, { scheduled_for: "" }, { completed_at: "2026-10-10T14:03:22.118Z" }])
    assert.equal((await patch("tasks", t.id, ok)).status, 200, JSON.stringify(ok));

  const course = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures" });
  assert.equal((await post("assessments", { course_id: course.id, kind: "exam", title: "Final", due_at: "TBA" })).status, 400);
  assert.equal((await post("assessments", { course_id: course.id, kind: "quiz", title: "Quiz", due_at: "2026-10-19", due_window: "week 6" })).status, 400);
  assert.equal((await post("assessments", { course_id: course.id, kind: "quiz", title: "Quiz", due_at: "2026-10-19", due_window: "2026-10-23/2026-10-19" })).status, 400, "a range runs forward");
  assert.equal((await post("assessments", { course_id: course.id, kind: "quiz", title: "Quiz", due_at: "2026-10-19", due_window: "2026-10-19/2026-10-23" })).status, 201);
  assert.equal((await post("events", { title: "Lecture", start_at: "tomorrow 10am" })).status, 400);
  assert.equal((await post("events", { title: "Lecture", start_at: "2026-10-12T10:00", end_at: "2026-10-12T11:30" })).status, 201);
  assert.equal((await post("goals", { title: "Ship", target_date: "end of term" })).status, 400);
  assert.equal((await post("workouts", { date: "yesterday", kind: "cardio" })).status, 400);
  assert.equal((await post("memories", { type: "fact", content: "x", last_confirmed: "2026-10-10 12:00:00" })).status, 201, "SQLite's own stamp is a date");

  // The assistant's paths write through the same repo: a refusal comes back as the tool's error.
  const content = repo.insert<ContentItem>("content_items", { title: "Video" });
  assert.throws(() => repo.update("content_items", content.id, { publish_date: "soon" }), /publish_date must be a date/);
});

test("L-data-date-validation: a syllabus with a day or time that doesn't exist still imports, without that date", () => {
  reset();
  const item = (title: string, over: Record<string, unknown>) => ({
    kind: "assignment", title, due_date: "2026-11-02", due_time: null, due_window_start: null, due_window_end: null, weight: 10, topics: null, notes: null, stated_weekday: null, ...over,
  });
  const due = (over: Record<string, unknown>) => dueOf(item("A", over) as never).due;
  assert.equal(due({ due_time: "24:00" }), "2026-11-02T23:59", "24:00 is the end of its day");
  assert.equal(due({ due_time: "23:60" }), "2026-11-02", "a time that doesn't exist is dropped, the day kept");
  assert.equal(due({ due_time: "9:30" }), "2026-11-02T09:30");
  assert.equal(due({ due_date: "2026-11-31" }), null);
  assert.deepEqual(dueOf(item("A", { due_date: null, due_window_start: "2026-02-30", due_window_end: "2026-03-04" }) as never), { due: "2026-03-04", window: null });

  // Before the repo refused such dates they were stored; then the whole import failed. Now the
  // import goes through and only the date that doesn't exist is left out.
  const year = new Date().getFullYear() + 1;
  const data = {
    course: { code: "CSC 263", name: "Data Structures", professor: null, location: null, section: null },
    meetings: [], term: { first_class: null, last_class: null }, no_class: [], grading: [], schedule: [], policies: [], textbooks: [], memories: [], warnings: [],
    assessments: [item("A1", { due_time: "24:00" }), item("A2", { due_time: "23:60" }), item("A3", { due_date: "2026-11-31" })],
    todos: [
      { title: "Complete the survey", date: `${year}-11-31`, time: null, stated_weekday: null, notes: null },
      { title: "Join the forum", date: `${year}-01-12`, time: "24:00", stated_weekday: null, notes: null },
    ],
  };
  const r = applySyllabus(data as never, "csc263.pdf", null);
  const dues = Object.fromEntries(repo.list<Assessment>("assessments", "course_id = ?", [r.course_id]).map((a) => [a.title, a.due_at]));
  assert.deepEqual(dues, { A1: "2026-11-02T23:59", A2: "2026-11-02", A3: null });
  assert.deepEqual(repo.list<Task>("tasks", "course_id = ?", [r.course_id]).map((t) => [t.title, t.deadline]), [["Join the forum", `${year}-01-12`]]);
  // The one-time read of to-dos in older syllabus notes (classes.ts readNotesTodos) skips one too.
  assert.deepEqual(addCourseTodos(r.course_id, "CSC 263", [{ title: "Hand in the form", date: `${year}-02-30`, time: null }]), []);
});

// ---------- L-tools-publish ----------

test("L-tools-publish: the assistant publishing a piece dates it today unless it went out earlier", () => {
  reset();
  const today = isoDate();
  const planned = repo.insert<ContentItem>("content_items", { title: "Exam tips", status: "scripting", publish_date: d(5) });
  const out = executeTool("update_content_item", { id: planned.id, status: "published" });
  assert.equal(out.ok, true);
  assert.equal(repo.get<ContentItem>("content_items", planned.id)!.publish_date, today, "a future date becomes today");

  const late = repo.insert<ContentItem>("content_items", { title: "Old post", status: "editing", publish_date: d(-4) });
  executeTool("update_content_item", { id: late.id, status: "published" });
  assert.equal(repo.get<ContentItem>("content_items", late.id)!.publish_date, d(-4), "a past date is kept");

  const undated = repo.insert<ContentItem>("content_items", { title: "Undated", status: "idea" });
  executeTool("update_content_item", { id: undated.id, status: "published" });
  assert.equal(repo.get<ContentItem>("content_items", undated.id)!.publish_date, today);

  executeTool("update_content_item", { id: undated.id, publish_date: d(3) });
  assert.equal(repo.get<ContentItem>("content_items", undated.id)!.publish_date, today, "a published piece can't be dated ahead");
  executeTool("update_content_item", { id: undated.id, views: 120 });
  assert.equal(repo.get<ContentItem>("content_items", undated.id)!.views, 120);

  const made = executeTool("create_content_items", { items: [{ title: "Shipped", status: "published", publish_date: d(9) }, { title: "Later", status: "idea", publish_date: d(9) }] });
  const [shipped, later] = made.result as ContentItem[];
  assert.equal(shipped.publish_date, today);
  assert.equal(later.publish_date, d(9), "an idea keeps its planned date");
});

test("L-tools-publish: the receipt says the date that was saved, and names a planned date publishing replaced", () => {
  reset();
  const today = isoDate();
  const item = (title: string, status: string, publish_date?: string) => repo.insert<ContentItem>("content_items", { title, status, publish_date: publish_date ?? null });
  const summary = (input: Record<string, unknown>) => {
    const out = executeTool("update_content_item", input);
    assert.equal(out.ok, true);
    return out.summary;
  };

  // Asked for a later day: the receipt names what was saved, not what was asked (it said "publishing Tue").
  const vid = item("Vid", "editing", d(7));
  const asked = summary({ id: vid.id, status: "published", publish_date: d(3) });
  assert.equal(asked, `Changed content "Vid": moved to published, publish date changed from ${d(7)} to ${today}`);
  assert.equal(repo.get<ContentItem>("content_items", vid.id)!.publish_date, today);
  // As the receipt reads it: dates as days, like Content's board ("from Oct 17 to today").
  const receipt = toReceipt({ tool: "update_content_item", ok: true, summary: asked });
  assert.match(receipt.text, /^Changed content “Vid”: moved to published, publish date changed from .+ to today$/);
  assert.doesNotMatch(receipt.text, new RegExp(dayPhrase(d(3))), "never the day it was asked for");

  const planned = item("Planned", "editing", d(7));
  assert.equal(summary({ id: planned.id, status: "published" }), `Changed content "Planned": moved to published, publish date changed from ${d(7)} to ${today}`);

  // Clearing a published piece's date dates it today, and says so (it said "no publish date").
  const out = item("Went out", "published", d(-4));
  assert.equal(summary({ id: out.id, publish_date: null }), `Changed content "Went out": publish date changed from ${d(-4)} to ${today}`);

  const undated = item("Undated", "idea");
  assert.equal(summary({ id: undated.id, status: "published" }), `Changed content "Undated": moved to published, publishing ${today}`);
  const late = item("Old post", "editing", d(-4));
  assert.equal(summary({ id: late.id, status: "published" }), `Changed content "Old post": moved to published`, "a past date is kept, so nothing to say");
  assert.equal(summary({ id: late.id, views: 120 }), `Changed content "Old post": 120 views`);
  const draft = item("Draft", "editing");
  assert.equal(summary({ id: draft.id, publish_date: d(5) }), `Changed content "Draft": publishing ${d(5)}`, "a piece not yet out keeps the day asked");

  const made = executeTool("create_content_items", {
    items: [{ title: "Shipped", status: "published", publish_date: d(9) }, { title: "Later", status: "idea", publish_date: d(9) }, { title: "Fresh", status: "published" }],
  });
  assert.equal(made.summary, `Added 3 content items; "Shipped" is published, so dated ${today}, not ${d(9)}; "Fresh" is published, so dated ${today}`);
  assert.equal(executeTool("create_content_items", { items: [{ title: "Idea" }] }).summary, "Added 1 content item");
});

// ---------- L-tools-studyplan ----------

test("L-tools-studyplan: study sessions are planned on their days with no deadline; ranking reads the exam's date", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm", weight: 30, due_at: `${d(6)}T10:00` });
  const out = executeTool("create_study_plan", {
    assessment_id: exam.id,
    sessions: [
      { date: d(1), title: "Heaps practice", estimate_min: 60 },
      { date: d(4), title: "Past paper", estimate_min: 90 },
    ],
  });
  assert.equal(out.ok, true);
  const tasks = out.result as Task[];
  for (const t of tasks) {
    assert.equal(t.deadline, null, "no copy of the exam date");
    assert.equal(t.assessment_id, exam.id);
    assert.equal(t.course_id, course.id);
  }
  assert.deepEqual(tasks.map((t) => t.scheduled_for), [d(1), d(4)]);

  const ranked = executeTool("get_prioritized_tasks", {}).result as { id: number; ranked_due?: string; holds?: string[]; scheduled_for?: string }[];
  const first = ranked.find((r) => r.id === tasks[0].id)!;
  assert.equal(first.ranked_due, `${d(6)}T10:00`, "urgency counts from the exam");
  assert.equal(first.scheduled_for, d(1));
  assert.ok(first.holds?.includes("planned for tomorrow"), "what held it back is said");

  const missing = executeTool("create_study_plan", { assessment_id: 999999, sessions: [{ date: d(1), title: "x", estimate_min: 30 }] });
  assert.equal(missing.ok, false);
  assert.equal(repo.list<Task>("tasks", "title = 'x'").length, 0);
});

// ---------- L-tools-summarize-error ----------

test("L-tools-summarize-error: a tool that returned { error } gets a failure receipt, not success text", () => {
  reset();
  const cases: [string, Record<string, unknown>, string][] = [
    ["update_task", { id: 987654, title: "Renamed" }, "Couldn't update task: task not found"],
    ["update_content_item", { id: 987654, views: 3 }, "Couldn't update content item: content item not found"],
    ["update_goal", { id: 987654, progress: 40 }, "Couldn't update goal: goal not found"],
    ["complete_task", { id: 987654 }, "Couldn't complete task: task not found"],
  ];
  for (const [tool, input, summary] of cases) {
    const out = executeTool(tool, input);
    assert.equal(out.ok, false, tool);
    assert.equal(out.summary, summary);
  }
  const done = repo.createTask({ title: "Outline essay" });
  repo.updateTask(done.id, { status: "done" });
  const split = executeTool("break_down_task", { id: done.id, steps: [{ title: "a" }] });
  assert.equal(split.summary, "Couldn't break down task: the task is already done");
  const fine = executeTool("update_task", { id: done.id, title: "Outline the essay" });
  assert.equal(fine.ok, true);
  assert.match(fine.summary, /^Changed task "Outline essay": renamed to "Outline the essay"$/);
});

// ---------- L-tools-plan-times ----------

test("L-tools-plan-times: plan blocks and profile times are real HH:MM, padded; the rollover can be set", () => {
  reset();
  const day = d(1);
  const saved = executeTool("save_daily_plan", { date: day, mode: "replace", blocks: [{ start: "9:30", end: "10:15", title: "Problem set", kind: "task" }, { start: "13:00", end: "24:00", title: "Open", kind: "free" }] });
  assert.equal(saved.ok, true, JSON.stringify(saved.result));
  assert.deepEqual(repo.getPlan(day)!.blocks.map((b) => [b.start, b.end]), [["09:30", "10:15"], ["13:00", "24:00"]]);
  for (const start of ["soon", "25:00", "9", "9:7", "noon"]) {
    const bad = executeTool("save_daily_plan", { date: day, blocks: [{ start, end: "11:00", title: "x" }] });
    assert.equal(bad.ok, false, start);
  }
  assert.equal(repo.getPlan(day)!.blocks.length, 2, "a refused plan changes nothing");

  const profile = executeTool("update_profile", { workday_start: "8:30", day_rollover: "3:00" });
  assert.equal(profile.ok, true);
  assert.equal(getProfile().workday_start, "08:30");
  assert.equal(getProfile().day_rollover, "03:00");
  assert.equal(profile.summary, "Updated your profile: workday starts 08:30, the day rolls over at 03:00");
  assert.equal(executeTool("update_profile", { day_rollover: "late" }).ok, false);
  assert.equal(executeTool("update_profile", { workday_end: "24:00" }).ok, false, "a workday ends by 23:59");
  assert.equal(getProfile().day_rollover, "03:00", "unchanged");
});

test("L-tools-plan-times (optional): update_task can move a weekly task's rhythm 'from now on'", () => {
  reset();
  // Monday Oct 12 2026, weekly on Mondays; moved to Wednesday Oct 14 from now on.
  const t = repo.createTask({ title: "Team sync notes", scheduled_for: "2026-10-12", recurrence: "weekly:mon" });
  const once = executeTool("update_task", { id: t.id, scheduled_for: "2026-10-13" });
  assert.equal(once.ok, true);
  assert.equal(repo.get<Task & { recurrence_anchor: string }>("tasks", t.id)!.recurrence_anchor, "2026-10-12", "a plain move keeps the series' rhythm");
  const moved = executeTool("update_task", { id: t.id, scheduled_for: "2026-10-14", repeat_from_here: true });
  assert.equal(moved.ok, true);
  assert.equal(repo.get<Task & { recurrence_anchor: string }>("tasks", t.id)!.recurrence_anchor, "2026-10-14", "the new date is the rhythm");
  assert.match(moved.summary, /repeats from its new dates/);
  const plain = repo.createTask({ title: "One-off" });
  const note = executeTool("update_task", { id: plain.id, scheduled_for: d(2), repeat_from_here: true }).result as { note?: string };
  assert.equal(note.note, "It doesn't repeat, so only its dates changed.");
});

// ---------- L-areas-13-rank ----------

test("L-areas-13-rank: open tasks of an archived or done project rank after live work and stay off Up next", () => {
  reset();
  const live = repo.insert<Project>("projects", { name: "Thesis", status: "active", priority: 3 });
  const archived = repo.insert<Project>("projects", { name: "ZamonPrep", status: "archived", priority: 1 });
  const finished = repo.insert<Project>("projects", { name: "Portfolio", status: "done", priority: 1 });
  const paused = repo.insert<Project>("projects", { name: "Podcast", status: "paused", priority: 3 });
  const now = new Date(2026, 9, 10, 10);
  const a = repo.createTask({ title: "Write intro", project_id: live.id, priority: 4 });
  const b = repo.createTask({ title: "Call investors", project_id: archived.id, priority: 1, deadline: "2026-10-08" });
  const c = repo.createTask({ title: "Polish case study", project_id: finished.id, priority: 1, scheduled_for: "2026-10-10" });
  const p = repo.createTask({ title: "Record episode", project_id: paused.id, priority: 3 });

  const ranked = scoreTasks({ now, profile: MORNING });
  const ids = ranked.map((t) => t.id);
  assert.ok(ids.indexOf(b.id) > ids.indexOf(a.id) && ids.indexOf(c.id) > ids.indexOf(a.id), "shelved work ranks after live work, overdue or not");
  assert.ok(ids.indexOf(p.id) < ids.indexOf(b.id), "a paused project is only a mild demotion");
  const byId = new Map(ranked.map((t) => [t.id, t]));
  assert.equal(byId.get(b.id)!.shelved, true);
  assert.deepEqual(byId.get(b.id)!.holds, ["“ZamonPrep” is archived"]);
  assert.deepEqual(byId.get(c.id)!.holds, ["“Portfolio” is done"]);
  assert.ok(!byId.get(c.id)!.reasons.includes("scheduled for today"), "no Do on credit");
  assert.equal(byId.get(p.id)!.shelved, undefined);
  assert.deepEqual(byId.get(p.id)!.holds, ["“Podcast” is paused"]);

  // Today's Up next: the overdue archived task doesn't show, even through dueToday.
  const groups = upNextGroups(
    { dueToday: ranked.filter((t) => t.id === b.id), topTasks: ranked as ScoredTask[] },
    { nowTaskId: null, now, cap: 6, keep: () => false },
  );
  const shown = [...groups.overdue, ...groups.today, ...groups.later].map((t) => t.id);
  assert.ok(!shown.includes(b.id) && !shown.includes(c.id));
  assert.ok(shown.includes(a.id) && shown.includes(p.id));
  // The areas cluster's sub-goal roll-up still runs.
  assert.doesNotThrow(() => neglectedGoals(7, now));
});

// ---------- L-areas-13-toast ----------

test("L-areas-13-toast: deleting a project says what goes with it and offers to cancel its open tasks", async () => {
  reset();
  const { deleteDetail, removeProject, cancelOpenTasks } = await import("../src/app/projects/_components/actions");
  const { toast } = await import("../src/components/ui/Toast");
  assert.equal(deleteDetail({ readings: 10, experiments: 2, openTasks: 3 }), "and its 10 metric readings and 2 experiments. 3 open tasks moved to No project.");
  assert.equal(deleteDetail({ readings: 1, experiments: 0, openTasks: 0 }), "and its 1 metric reading.");
  assert.equal(deleteDetail({ readings: 0, experiments: 0, openTasks: 1 }), "1 open task moved to No project.");
  assert.equal(deleteDetail({ readings: 0, experiments: 0, openTasks: 0 }), null);

  const p = repo.insert<Project>("projects", { name: "ZamonPrep", status: "active" });
  for (let i = 0; i < 10; i++) repo.insert("metrics", { project_id: p.id, name: i < 6 ? "users" : "revenue", value: i, date: d(-i) });
  repo.insert("experiments", { project_id: p.id, hypothesis: "Format mismatch", status: "running" });
  repo.insert("experiments", { project_id: p.id, hypothesis: "Free diagnostic", status: "planned" });
  const open = [repo.createTask({ title: "A", project_id: p.id }), repo.createTask({ title: "B", project_id: p.id }), repo.createTask({ title: "C", project_id: p.id })];
  repo.updateTask(open[2].id, { status: "in_progress" });
  const done = repo.createTask({ title: "D", project_id: p.id });
  repo.updateTask(done.id, { status: "done" });
  assert.deepEqual(deleteImpact("projects", p.id).deleted, { metrics: 10, experiments: 2 }, "the toast's counts are what the delete takes");

  // The client against the real route handlers.
  const { PATCH: patchRow, DELETE: deleteRow, workspaceGET } = await routes();
  const calls: { url: string; method: string }[] = [];
  const saved = globalThis.fetch;
  (globalThis as unknown as { window: EventTarget }).window ??= new EventTarget();
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({ url, method });
    const ws = /^\/api\/projects\/(\d+)$/.exec(url);
    if (ws && method === "GET") return inRequest(() => workspaceGET(new Request(`${APP}${url}`), { params: Promise.resolve({ id: ws[1] }) }));
    const row = /^\/api\/data\/([a-z_]+)\/(\d+)$/.exec(url);
    const ctx = row ? { params: Promise.resolve({ table: row[1], id: row[2] }) } : null;
    if (ctx && method === "PATCH") return patchRow(jsonReq(url, "PATCH", JSON.parse(String(init.body))), ctx);
    if (ctx && method === "DELETE") return deleteRow(jsonReq(url, "DELETE"), ctx);
    return Response.json([]);
  }) as typeof fetch;
  const updates: { detail?: string; actions?: { label: string; onClick: () => void }[] }[] = [];
  const update = toast.update;
  toast.update = (id, patch) => {
    updates.push(patch);
    update(id, patch);
  };
  try {
    removeProject(p);
    for (let i = 0; i < 20 && !updates.length; i++) await tick(5);
    assert.equal(updates.length, 1, "the toast learns the counts");
    assert.equal(updates[0].detail, "and its 10 metric readings and 2 experiments. 3 open tasks moved to No project.");
    assert.deepEqual(updates[0].actions?.map((a) => a.label), ["Undo", "Cancel tasks"]);
    assert.equal(calls.filter((c) => c.method === "DELETE").length, 0, "the delete still waits for the toast");
    assert.ok(repo.get<Project>("projects", p.id), "and the project is still there to Undo");

    // Cancel tasks: the three open ones are cancelled; the second toast's Undo reopens each as it was.
    const reopen = cancelOpenTasks(
      open.map((t) => ({ id: t.id, status: repo.get<Task>("tasks", t.id)!.status })),
      "“ZamonPrep”",
    );
    for (let i = 0; i < 20 && open.some((t) => repo.get<Task>("tasks", t.id)!.status !== "cancelled"); i++) await tick(5);
    assert.deepEqual(open.map((t) => repo.get<Task>("tasks", t.id)!.status), ["cancelled", "cancelled", "cancelled"]);
    assert.equal(repo.get<Task>("tasks", done.id)!.status, "done", "finished work is left alone");
    assert.equal(await reopen(), true);
    assert.deepEqual(open.map((t) => repo.get<Task>("tasks", t.id)!.status), ["todo", "todo", "in_progress"]);
  } finally {
    toast.update = update;
    globalThis.fetch = saved;
  }
});

// ---------- L-memory-voice-display ----------

test("L-memory-voice-display: memories saved before the second-person rule read 'You…' where they are shown", () => {
  assert.equal(memoryText({ content: "User does their best deep work in the morning." }), "You do your best deep work in the morning.");
  assert.equal(memoryText({ content: "User prefers 45-minute sessions." }), "You prefer 45-minute sessions.");
  assert.equal(memoryText({ content: "User interviews showed format mismatch." }), "User interviews showed format mismatch.", "only what it reads with confidence");
  assert.equal(memoryText({ content: "You decided to ship the demo first." }), "You decided to ship the demo first.");
  // Read-only displays use it. Final re-verification (design_ux-7): so do the editable Inspector
  // text and Settings › About you, saving only an edit (tests/audit-final-design_ux.test.ts).
  const src = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
  assert.match(src("src/app/memory/_components/MemoryView.tsx"), /\{memoryText\(m\)\}/);
  assert.match(src("src/app/memory/_components/memory.ts"), /clipText\(memoryText\(m\), 40\)/, "toasts too");
  assert.match(src("src/app/projects/_components/DecisionsTab.tsx"), /value=\{memoryText\(m\)\}/);
  assert.match(src("src/app/projects/_components/OverviewTab.tsx"), /secondPerson\(latest\.content\)/);
  assert.match(src("src/app/welcome/_components/WelcomeView.tsx"), /secondPerson\(m\.content\)/);
  assert.match(src("src/app/memory/_components/MemoryPanel.tsx"), /value=\{memoryText\(m\)\}/, "the editor reads as the list does");
});

// ---------- L-prep-reopen ----------

function step(assessmentId: number, position: number, title: string, daysBefore: number) {
  return Number(
    db()
      .prepare(`INSERT INTO prep_steps (assessment_id, position, title, days_before, estimate_min, energy) VALUES (?, ?, ?, ?, 60, 'medium')`)
      .run(assessmentId, position, title, daysBefore).lastInsertRowid,
  );
}
const stepRow = (id: number) => db().prepare(`SELECT task_id, scheduled_at, retired_at FROM prep_steps WHERE id = ?`).get(id) as { task_id: number | null; scheduled_at: string | null; retired_at: string | null };
const status = (id: number) => repo.get<Task>("tasks", id)!.status;

test("L-prep-reopen: un-marking a done assessment brings back the prep that marking it done cancelled", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures" });
  const exam = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "exam", title: "Midterm", weight: 30, due_at: `${d(20)}T10:00` });
  const s1 = step(exam.id, 0, "Heaps review", 12); // d(8): a task now
  const s2 = step(exam.id, 1, "BST drills", 10); // d(10): a task now
  const s3 = step(exam.id, 2, "Past paper", 2); // d(18): waits
  materializePrep(new Date(), [exam.id]);
  const [t1, t2] = [stepRow(s1).task_id!, stepRow(s2).task_id!];
  assert.equal(stepRow(s3).scheduled_at, null);

  repo.updateEntity("assessments", exam.id, { status: "done" });
  assert.deepEqual([status(t1), status(t2)], ["cancelled", "cancelled"]);
  assert.ok(stepRow(s3).scheduled_at && stepRow(s3).retired_at, "the waiting step closed, marked as retired");
  // The person looks at t2 after it was cancelled and changes it: it is theirs now.
  db().prepare(`UPDATE tasks SET title = 'BST drills (mine)', updated_at = datetime('now', '+1 minute') WHERE id = ?`).run(t2);

  repo.updateEntity("assessments", exam.id, { status: "upcoming" });
  const back = repo.get<Task>("tasks", t1)!;
  assert.equal(back.status, "todo", "the same task is back");
  assert.equal(back.scheduled_for, d(8), "on its planned day");
  assert.equal(back.updated_at, back.created_at, "untouched again, so it keeps following its exam");
  assert.equal(status(t2), "cancelled", "a task changed since stays as the person left it");
  assert.deepEqual([stepRow(s3).scheduled_at, stepRow(s3).retired_at], [null, null], "the closed step waits again");
  assert.equal(stepRow(s1).retired_at, null);

  // It keeps following its item: a new date moves the revived task.
  repo.updateEntity("assessments", exam.id, { due_at: `${d(21)}T10:00` });
  assert.equal(repo.get<Task>("tasks", t1)!.scheduled_for, d(9));
});

test("L-prep-reopen: a passed exam moved to a later date gets its retired prep back; a reopened past one doesn't", () => {
  reset();
  const course = repo.insert<Course>("courses", { code: "MAT 223", name: "Linear Algebra" });
  const quiz = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "quiz", title: "Quiz 4", weight: 5, due_at: `${d(5)}T13:00` });
  const s = step(quiz.id, 0, "Eigenvalue practice", 2); // d(3)
  materializePrep(new Date(), [quiz.id]);
  const t = stepRow(s).task_id!;
  // The quiz's day comes and goes (moved back in time here); rolling prep retires its untouched prep.
  db().prepare(`UPDATE assessments SET due_at = ? WHERE id = ?`).run(`${d(-1)}T13:00`, quiz.id);
  ensurePrepFresh(new Date());
  assert.equal(status(t), "cancelled");
  // It was postponed: open and ahead again.
  repo.updateEntity("assessments", quiz.id, { due_at: `${d(6)}T13:00` });
  assert.equal(status(t), "todo");
  assert.equal(repo.get<Task>("tasks", t)!.scheduled_for, d(4), "placed by the new date");

  // Marked done after its date, then un-marked: it is past, so nothing comes back.
  const old = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "quiz", title: "Quiz 2", weight: 5, due_at: `${d(4)}T13:00` });
  const s2 = step(old.id, 0, "Practice set", 1);
  materializePrep(new Date(), [old.id]);
  const t2 = stepRow(s2).task_id!;
  repo.updateEntity("assessments", old.id, { status: "done" });
  db().prepare(`UPDATE assessments SET due_at = ? WHERE id = ?`).run(`${d(-2)}T13:00`, old.id);
  repo.updateEntity("assessments", old.id, { status: "upcoming" });
  assert.equal(status(t2), "cancelled", "prep for an item that's over stays cancelled");
});

// ---------- L-feed-lan ----------

test("L-feed-lan: a phone's calendar app subscribes at the feed's private address in LAN mode", async () => {
  reset();
  const { feedGET, subscription } = await routes();
  const { GET: subscriptionGET, POST: subscriptionPOST } = subscription;
  const { path: feedPath } = (await (await inRequest(() => subscriptionGET())).json()) as { path: string };
  assert.match(feedPath, FEED_PATH, "a 43-character token");
  const again = (await (await inRequest(() => subscriptionGET())).json()) as { path: string };
  assert.equal(again.path, feedPath, "made once");
  const token = feedPath.split("/").pop()!;

  const feed = (t: string) => inRequest(() => feedGET(new Request(`${APP}/api/calendar/feed/${t}`), { params: Promise.resolve({ token: t }) }));
  const ok = await feed(token);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-type")!, /^text\/calendar/);
  assert.match(await ok.text(), /BEGIN:VCALENDAR/);
  assert.equal((await feed("x".repeat(43))).status, 404, "a wrong token gets nothing");

  // The guard: in LAN mode only this exact shape of path, read-only, skips the unlock cookie.
  const prior = process.env.PERSONAL_OS_PASSCODE;
  process.env.PERSONAL_OS_PASSCODE = "correct horse";
  try {
    const at = (pathname: string, method = "GET") => guard(new Request(`http://192.168.1.20:3100${pathname}`, { method, headers: { host: "192.168.1.20:3100" } }));
    assert.equal(await at(feedPath), null, "the phone gets through");
    assert.equal((await at("/api/calendar/feed"))?.status, 401, "the plain feed still needs the cookie");
    assert.equal((await at(`${feedPath}x`))?.status, 401);
    assert.equal((await at(`${feedPath}/more`))?.status, 401);
    assert.equal((await at("/api/calendar/subscription"))?.status, 401, "reading the address needs the cookie");
    assert.equal((await at(feedPath, "POST"))?.status, 401, "only reads");
    const rebinding = await guard(new Request(`http://evil.example${feedPath}`, { headers: { host: "evil.example" } }));
    assert.equal(rebinding?.status, 403, "host checks still apply");
  } finally {
    if (prior === undefined) delete process.env.PERSONAL_OS_PASSCODE;
    else process.env.PERSONAL_OS_PASSCODE = prior;
  }

  // A new address turns the old one off; its Undo brings it back once.
  const made = (await (await subscriptionPOST(jsonReq("/api/calendar/subscription", "POST", {}))).json()) as { path: string };
  assert.notEqual(made.path, feedPath);
  assert.equal((await feed(token)).status, 404, "the old address stopped working");
  assert.equal((await feed(made.path.split("/").pop()!)).status, 200);
  const undone = await subscriptionPOST(jsonReq("/api/calendar/subscription", "POST", { undo: true }));
  assert.deepEqual(await undone.json(), { path: feedPath });
  assert.equal((await feed(token)).status, 200);
  assert.equal((await subscriptionPOST(jsonReq("/api/calendar/subscription", "POST", { undo: true }))).status, 409);
});
