import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OverviewTab } from "../src/app/projects/_components/OverviewTab";
import { TasksTab } from "../src/app/projects/_components/TasksTab";
import { UpNext } from "../src/app/projects/_components/UpNext";
import { isShelved, TaskLookupsProvider, type TaskLookups } from "../src/components/task/options";
import { TaskInspectorView } from "../src/components/task/TaskInspector";
import { TaskList, TaskRow } from "../src/components/task/TaskRow";
import { capToolResult, executeTool, isTruncatedMarker, RESULT_CHARS, type TruncatedMarker } from "../src/lib/ai/tools";
import * as repo from "../src/lib/repo";
import type { Course, Project, ScoredTask } from "../src/lib/types";

// The last gaps after the audit fixes. Shelved work (a task of a done or archived project) is never
// a focus session: not from the Inspector, not on the project's own page, not in any list. And the
// assistant reaches every assessment of a course, undated ones included, and a first page with
// short notes keeps the room they don't use for assessments.

// ---------- shelved work: no Start anywhere ----------

/** Any way to start a session: "Start 30 min" (a no-break space before the unit), "Start focus", "Resume". */
const ANY_START = /Start(?:\s\d+\s(?:min|h)|\sfocus)|Resume/;
const START_30 = /Start 30\smin/;

const project = (status: string): Project =>
  ({
    id: 7,
    name: "YouTube channel",
    kind: "content",
    description: null,
    status,
    priority: 3,
    goal_id: null,
    current_focus: null,
    next_action: "Film the intro",
    notes: null,
    created_at: "2026-09-01 10:00:00",
    updated_at: "2026-10-01 10:00:00",
  }) as unknown as Project;

const task = (id: number, title: string, shelved: boolean, over: Partial<ScoredTask> = {}): ScoredTask =>
  ({
    id,
    title,
    description: null,
    status: "todo",
    priority: 3,
    project_id: 7,
    goal_id: null,
    course_id: null,
    assessment_id: null,
    depends_on: null,
    recurrence: null,
    category: null,
    difficulty: null,
    energy: null,
    ai_notes: null,
    deadline: null,
    scheduled_for: null,
    estimate_min: 30,
    reschedule_count: 0,
    score: 4,
    reasons: ["marked top priority"],
    holds: shelved ? ["“YouTube channel” is archived"] : [],
    blocked: false,
    ...(shelved ? { shelved } : {}),
    ...over,
  }) as unknown as ScoredTask;

const lookups = (status: string): TaskLookups => ({
  projects: [{ id: 7, name: "YouTube channel", kind: "content", goal_id: null, status }],
  courses: [],
  goals: [],
});

const withLookups = (status: string, node: ReactNode) =>
  renderToStaticMarkup(createElement(TaskLookupsProvider, { value: lookups(status) } as ComponentProps<typeof TaskLookupsProvider>, node));

/** The Inspector's panel for task 70, as a closed project's peek row opens it. */
function inspector(status: string, over: Partial<ScoredTask> = {}): string {
  const closed = status === "done" || status === "archived";
  const t = task(70, "Script first YouTube video", closed, over);
  return withLookups(status, createElement(TaskInspectorView, { task: t, scored: t, allTasks: [t], actions: {} as never, focus: null }));
}

test("isShelved: the project's status as the page knows it decides, else the ranked flag", () => {
  for (const status of ["done", "archived"]) assert.equal(isShelved(task(1, "A", false), lookups(status)), true, status);
  for (const status of ["active", "paused"]) assert.equal(isShelved(task(1, "A", true), lookups(status)), false, `${status}: reopened since it was ranked`);
  const none: TaskLookups = { projects: [], courses: [], goals: [] };
  assert.equal(isShelved(task(1, "A", true), none), true, "lookups not loaded yet: the ranked copy's flag");
  assert.equal(isShelved(task(1, "A", false), none), false);
  assert.equal(isShelved(task(1, "A", false, { project_id: null }), lookups("archived")), false, "no project, nothing to shelve it");
});

test("the Inspector of a shelved task has no Start 30 min; Not today and Delete stay", () => {
  for (const status of ["archived", "done"]) {
    const html = inspector(status);
    // Before the fix the footer offered "Start 30 min" on a task its project's peek would not start.
    assert.doesNotMatch(html, ANY_START, `${status}: no Start in the footer`);
    assert.ok(html.includes(">Not today<") && html.includes(">Delete<"), `${status}: the rest of the footer stays`);
    assert.ok(html.includes("Held back: “YouTube channel” is archived."), "and it still says why it ranks last");
    assert.doesNotMatch(inspector(status, { status: "in_progress" }), ANY_START, `${status}: nor Resume on one in progress`);
  }
  const live = inspector("active");
  assert.match(live, START_30, "a live task keeps its Start");
  assert.ok(live.includes(">Not today<"));
  assert.match(inspector("active", { status: "in_progress" }), /Resume 30\smin/);
  assert.match(inspector("paused"), START_30, "a paused project is only a pause");
});

test("the Inspector drops F and the palette's Start focus, and its ⋯ the two Start items, for shelved work", () => {
  const src = fs.readFileSync("src/components/task/TaskInspector.tsx", "utf8");
  assert.match(src, /const shelved = isShelved\(scored \?\? task, lookups\);/);
  assert.match(src, /\.\.\.\(shelved \? \[\] : \[\{ id: "task-focus"/, "the palette");
  assert.match(src, /key\("Start focus", open && !focusing && !shelved\)/, "the F key");
  assert.match(src, /startable=\{!shelved\}/, "the ⋯ menu (TaskMenuItems startable)");
});

/** A row as /tasks or a goal lists it: an ordinary TaskList, nothing passed. */
const plainRow = (status: string) => {
  const closed = status === "done" || status === "archived";
  const row = createElement(TaskRow, { task: task(71, "Edit YouTube intro", closed), density: "comfortable" });
  return withLookups(status, createElement(TaskList, { label: "Tasks" } as ComponentProps<typeof TaskList>, row));
};

test("a shelved row in any list offers no Start focus; Not today stays", () => {
  for (const status of ["archived", "done"]) {
    const html = plainRow(status);
    assert.ok(!html.includes('aria-label="Start focus"'), status);
    assert.ok(html.includes('aria-label="Not today"'), `${status}: the rest stays`);
  }
  assert.ok(plainRow("active").includes('aria-label="Start focus"'));
  assert.ok(plainRow("paused").includes('aria-label="Start focus"'));
});

test("a closed project's page: its Up next card has no Start, and says what was left open", () => {
  for (const status of ["archived", "done"]) {
    const top = task(70, "Script first YouTube video", true);
    const html = renderToStaticMarkup(createElement(UpNext, { project: project(status), top }));
    assert.ok(html.includes("Script first YouTube video"), `${status}: the task it left open, named`);
    assert.doesNotMatch(html, ANY_START, `${status}: no Start`);
    assert.ok(!html.includes('data-variant="primary"'), `${status}: and no primary`);
    assert.ok(html.includes("Marked top priority"), `${status}: and why`);
    // "Do 10 minutes" is an offer to start too.
    const avoided = renderToStaticMarkup(createElement(UpNext, { project: project(status), top: { ...top, reschedule_count: 4 } }));
    assert.doesNotMatch(avoided, ANY_START, `${status}: no ten minutes either`);
    assert.ok(!avoided.includes("do 10 minutes") && avoided.includes("Marked top priority"), status);
    // Nothing open: as its Done tab row says, with no Turn into task or Add task.
    const empty = renderToStaticMarkup(createElement(UpNext, { project: project(status), top: null }));
    assert.ok(empty.includes("Nothing left open."), status);
    assert.ok(!empty.includes("Turn into task") && !empty.includes("Add task") && !empty.includes("No next step"), status);
  }
  const live = renderToStaticMarkup(createElement(UpNext, { project: project("active"), top: task(70, "Script first YouTube video", false) }));
  assert.match(live, START_30, "an active project's Up next keeps its primary");
  const avoided = renderToStaticMarkup(createElement(UpNext, { project: project("active"), top: task(70, "Script first YouTube video", false, { reschedule_count: 4 }) }));
  assert.match(avoided, /Start 10\smin/);
  assert.ok(renderToStaticMarkup(createElement(UpNext, { project: project("active"), top: null })).includes("Turn into task"));
});

const overview = (status: string, open: ScoredTask[]) =>
  renderToStaticMarkup(
    createElement(OverviewTab, {
      project: project(status),
      open,
      top: open[0] ?? null,
      tasks: open,
      readings: [],
      experiments: [],
      memories: [],
      onTab: () => {},
      onNewExperiment: () => {},
      onEditExperiment: () => {},
    }),
  );

test("a closed project's Overview: Left open, and none of its open rows offers Start focus", () => {
  for (const status of ["archived", "done"]) {
    const open = [task(70, "Script first YouTube video", true), task(71, "Edit YouTube intro", true), task(72, "Record voiceover", true)];
    const html = overview(status, open);
    assert.ok(html.includes(">Left open<") && !html.includes(">Up next<"), `${status}: shelved, not up next`);
    assert.ok(html.includes("Edit YouTube intro") && html.includes("Record voiceover"));
    assert.doesNotMatch(html, ANY_START, `${status}: no Start anywhere on the tab`);
    assert.equal(html.split('aria-label="Not today"').length - 1, 2, `${status}: both rows keep Not today`);
  }
  const live = overview("active", [task(70, "Script first YouTube video", false), task(71, "Edit YouTube intro", false)]);
  assert.ok(live.includes(">Up next<") && live.includes('aria-label="Start focus"'));
  assert.match(live, START_30);
});

test("a closed project's Tasks tab: rows keep Not today, never Start focus", () => {
  for (const status of ["archived", "done"]) {
    const open = [task(71, "Edit YouTube intro", true), task(72, "Record voiceover", true)];
    const html = renderToStaticMarkup(createElement(TasksTab, { project: project(status), open, tasks: open }));
    assert.ok(html.includes("Edit YouTube intro") && html.includes("Record voiceover"), status);
    assert.ok(!html.includes('aria-label="Start focus"'), `${status}: no hover Play (or F) on its rows`);
    assert.equal(html.split('aria-label="Not today"').length - 1, 2, status);
  }
  // Without the ranked flag (the workspace's own tasks before /api/tasks/ranked answers), the
  // project's status alone keeps Start off.
  const unranked = [task(71, "Edit YouTube intro", false)];
  assert.ok(!renderToStaticMarkup(createElement(TasksTab, { project: project("archived"), open: unranked, tasks: unranked })).includes('aria-label="Start focus"'));
  const live = [task(71, "Edit YouTube intro", false)];
  assert.ok(renderToStaticMarkup(createElement(TasksTab, { project: project("active"), open: live, tasks: live })).includes('aria-label="Start focus"'));
});

test("the palette's Suggested Start focus never names shelved work", () => {
  const src = fs.readFileSync("src/components/shell/CommandPalette.tsx", "utf8");
  assert.match(src, /ranked\?\.find\(\(t\) => !t\.blocked && !t\.shelved && /);
});

test("DESIGN.md says where shelved work offers no Start", () => {
  const design = fs.readFileSync("docs/DESIGN.md", "utf8");
  assert.ok(design.includes("*Erratum, last gaps (shelved work everywhere):*"));
  assert.ok(design.includes("the task Inspector of a shelved task has no [Start 30 min]"));
  assert.ok(design.includes("its Overview's raised block is headed **Left open**"));
});

// ---------- get_assessments and get_courses reach every item, undated ones included ----------

/** A course with `dated` assessments in November then `undated` with no date, each `note` heavy. */
function course(code: string, notes: string | null, dated: number, undated: number, note: string): Course {
  const c = repo.insert<Course>("courses", { code, name: `${code} course`, notes });
  for (let k = 1; k <= dated + undated; k++)
    repo.insert("assessments", {
      course_id: c.id,
      kind: "assignment",
      title: `${code} item ${k}`,
      due_at: k <= dated ? `2026-11-${String((k % 28) + 1).padStart(2, "0")}T23:59` : null,
      weight: 2,
      notes: note,
    });
  return c;
}

type Row = { id: number; due_at?: string };
const rows = (list: unknown[]) => list.filter((x) => !isTruncatedMarker(x)) as Row[];
const markerOf = (list: unknown[]): TruncatedMarker | null => {
  const m = list.at(-1);
  return isTruncatedMarker(m) ? m : null;
};

/** The call a marker's hint names, as the model would make it: get_assessments with its arguments. */
function follow(hint: string): Record<string, unknown> {
  const m = /^Call get_assessments with (.+) for the rest(?:, in the same order)?\.$/.exec(hint);
  assert.ok(m, hint);
  const args: Record<string, unknown> = {};
  for (const part of m[1].split(/, | and /)) {
    const [, key, value] = /^(\w+):? (.+)$/.exec(part)!;
    args[key] = JSON.parse(value);
  }
  return args;
}

/** Every page, followed from each marker through the cap the orchestrator applies. */
function readAll(first: unknown[]): { ids: number[]; calls: number } {
  const ids = rows(first).map((r) => r.id);
  let marker = markerOf(first);
  let calls = 0;
  while (marker && calls < 20) {
    const raw = executeTool("get_assessments", follow(marker.hint)).result as unknown[];
    const sent = capToolResult(raw, RESULT_CHARS);
    assert.equal(sent, JSON.stringify(raw), "the tool sized the page; the cap never cut it (its hint can't say where to go on)");
    const page = JSON.parse(sent) as unknown[];
    ids.push(...rows(page).map((r) => r.id));
    marker = markerOf(page);
    calls++;
  }
  return { ids, calls };
}

const heavy = "Rubric details ".repeat(40);

test("get_assessments: offset pages through a course in order, undated ones last, each marker naming the next call", () => {
  const c = course("LAST101", null, 30, 15, heavy);
  const all = repo.list<{ id: number }>("assessments", "course_id = ?", [c.id], "COALESCE(due_at, '9999') ASC, id ASC").map((a) => a.id);
  const first = executeTool("get_assessments", { course_id: c.id }).result as unknown[];
  assert.equal(capToolResult(first, RESULT_CHARS), JSON.stringify(first), "a heavy list is cut by the tool, not the cap");
  const marker = markerOf(first)!;
  assert.ok(marker, "45 heavy items don't fit in one result");
  assert.equal(marker.hint, `Call get_assessments with course_id ${c.id} and offset: ${rows(first).length} for the rest.`);
  assert.equal(rows(first).length + marker.omitted, 45);
  const { ids } = readAll(first);
  assert.deepEqual(ids, all, "every item once, in order");
  assert.equal(ids.slice(-15).every((id) => !repo.get<{ due_at: string | null }>("assessments", id)!.due_at), true, "the undated ones come last");

  // The marker keeps the call's own filters, and a past-the-end offset is an empty list.
  const upcoming = executeTool("get_assessments", { course_id: c.id, status: "upcoming", limit: 5 }).result as unknown[];
  assert.equal(markerOf(upcoming)!.hint, `Call get_assessments with course_id ${c.id}, status "upcoming", limit 5 and offset: 5 for the rest.`);
  assert.deepEqual(follow(markerOf(upcoming)!.hint), { course_id: c.id, status: "upcoming", limit: 5, offset: 5 });
  assert.deepEqual(executeTool("get_assessments", { course_id: c.id, offset: 45 }).result, []);
});

test("get_assessments: undated: true lists only the undated; a date range never matches them", () => {
  const c = course("LAST102", null, 4, 3, "Short.");
  const undated = executeTool("get_assessments", { course_id: c.id, undated: true }).result as Row[];
  assert.equal(undated.length, 3);
  assert.ok(undated.every((a) => a.due_at === undefined));
  const ranged = executeTool("get_assessments", { course_id: c.id, from: "2026-01-01", to: "2027-01-01" }).result as Row[];
  assert.equal(ranged.length, 4, "the range skips the undated three");
  const both = executeTool("get_assessments", { course_id: c.id, undated: true, from: "2026-01-01" });
  assert.equal(both.ok, false);
  assert.match(String((both.result as { error: string }).error), /Leave from and to out/);
});

test("get_courses: its marker points at get_assessments with an offset that reaches every item, undated ones included", () => {
  for (const notes of ["Week 1: intro. ".repeat(2000), null]) {
    // Long notes, so the page takes its half; or no notes, where the list alone outgrows a result.
    const c = course(notes ? "LAST103" : "LAST104", notes, 30, 15, heavy);
    const all = repo.list<{ id: number }>("assessments", "course_id = ?", [c.id], "COALESCE(due_at, '9999') ASC, id ASC").map((a) => a.id);
    const result = executeTool("get_courses", { course_id: c.id }).result as Record<string, unknown>[];
    assert.equal(capToolResult(result, RESULT_CHARS), JSON.stringify(result), "the tool cut the list itself");
    const list = result[0].assessments as unknown[];
    const marker = markerOf(list)!;
    assert.ok(marker);
    // Before: "(from: a date narrows it)", and the cap's own hint with no notes; a date never reaches the undated 15.
    assert.equal(marker.hint, `Call get_assessments with course_id ${c.id} and offset: ${rows(list).length} for the rest, in the same order.`);
    assert.doesNotMatch(marker.hint, /from/);
    const { ids, calls } = readAll(list);
    assert.deepEqual(ids, all, `${notes ? "notes" : "no notes"}: every item once, in order, the undated ones last`);
    assert.ok(calls <= 3, `${calls} more calls`);
  }
});

test("get_courses: short notes reserve only their own size, so more assessments fit beside them", () => {
  const short = "Week 1: intro. ".repeat(63).slice(0, 944);
  const long = "Week 1: intro. ".repeat(2000);
  const kept = (notes: string, code: string) => {
    const c = course(code, notes, 40, 5, heavy);
    const result = executeTool("get_courses", { course_id: c.id }).result as Record<string, unknown>[];
    const sent = capToolResult(result, RESULT_CHARS);
    assert.equal(sent, JSON.stringify(result), "nothing left for the cap to cut");
    const list = result[0].assessments as unknown[];
    assert.equal(rows(list).length + (markerOf(list)?.omitted ?? 0), 45);
    return { row: result[0], n: rows(list).length, size: JSON.stringify(rows(list)[0]).length };
  };
  const s = kept(short, "LAST105");
  const l = kept(long, "LAST106");
  assert.equal(s.row.notes, short, "the short notes, whole");
  assert.equal("notes_rest" in s.row, false);
  // Before the fix both kept the same count (18 here): the short notes held back a whole 6,000.
  const freed = 6000 - JSON.stringify(short).length;
  assert.ok(s.n >= l.n + Math.floor(freed / (s.size + 1)) - 1, `${s.n} kept beside short notes, ${l.n} beside long ones`);
  assert.ok(s.n >= 22, `${s.n} of 45`);
  // And no more than fit: one more row would push the whole past the result's budget.
  assert.ok(JSON.stringify(s.row).length + s.size + 1 > RESULT_CHARS - 256 - 200, "the list stops where the room does");
});
