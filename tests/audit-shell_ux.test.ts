import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Starters, type StarterSource } from "../src/components/assistant/Starters";
import { assistantKey, canDock, DOCK_AT, PUSH_AT, useInspectorMode } from "../src/components/shell/Inspector";
import { signalOf, TaskList, TaskRow } from "../src/components/task/TaskRow";
import { MenuItem, MenuSheet } from "../src/components/ui/Menu";
import { touchedBy } from "../src/lib/client";
import { listQuery } from "../src/lib/data-query";
import { db } from "../src/lib/db";
import * as repo from "../src/lib/repo";
import { goalWorkUrl, listTakes, OPEN_TASKS_URL, projectDoneUrl, tasksUrl } from "../src/lib/task-cache";
import type { Goal, Project, ScoredTask, Task } from "../src/lib/types";

// Shell and lists (audit Oct 10, cluster shell_ux): where the Assistant docks and what ⌘J does, the
// /tasks reason column, the phone action sheet, and the scoped task reads and refreshes.

/**
 * What GET /api/data/tasks answers for `query`, as its route builds it: lib/data-query's filters
 * over repo.list (a 400 with the error sentence when they can't mean anything). The dev-server
 * probe for this cluster checks the route itself over HTTP.
 */
function getTasks(query: string): { status: number; body: unknown } {
  const q = listQuery("tasks", new URLSearchParams(query));
  if ("error" in q) return { status: 400, body: { error: q.error } };
  return { status: 200, body: repo.list<Task>("tasks", q.where, q.values, q.limit ? `id DESC LIMIT ${q.limit}` : "id DESC") };
}
/** createElement for a component that takes children, passed as arguments (react/no-children-prop). */
function withChildren<P extends { children?: ReactNode }>(type: ComponentType<P>, props: Omit<P, "children">, ...children: ReactNode[]) {
  return createElement(type as unknown as ComponentType<Omit<P, "children">>, props, ...children);
}

const idsOf = (body: unknown) => (body as Task[]).map((t) => t.id).sort((a, b) => a - b);

// ---------- Docked Assistant (assistant-5, design_ux-1/3/4/5, firstrun-11) ----------

test("dock: only a pane with room for the page beside it docks the Assistant by default", () => {
  const at = (width: number) => ({ mode: (width >= PUSH_AT ? "push" : "overlay") as "push" | "overlay", roomy: width >= DOCK_AT });
  // A 1440 window has a 1200px pane, 1512 a 1272px one: both keep their own layouts.
  assert.equal(canDock({ ...at(1200), allowed: true, pathname: "/" }), false);
  assert.equal(canDock({ ...at(1272), allowed: true, pathname: "/tasks" }), false);
  // About an 1840px window: 1200px of page beside the 400px column.
  assert.equal(DOCK_AT - 400, 1200);
  assert.equal(canDock({ ...at(1680), allowed: true, pathname: "/tasks" }), true);
  // Never on the setup interview, nor with no key or a full view of the thread (allowed false).
  assert.equal(canDock({ ...at(1680), allowed: true, pathname: "/welcome" }), false);
  assert.equal(canDock({ ...at(1680), allowed: false, pathname: "/" }), false);
  assert.equal(canDock({ mode: "sheet", roomy: false, allowed: true, pathname: "/" }), false);
});

test("dock: ⌘J moves into the Assistant beside the page, closes it from inside, docks or opens it otherwise", () => {
  const base = { view: false, panel: null, docked: false, canDock: false, inside: false } as const;
  // Docked and focus on the page (or resting on the panel itself, which counts as outside): its composer.
  assert.equal(assistantKey({ ...base, docked: true, canDock: true }), "focus");
  assert.equal(assistantKey({ ...base, docked: true, canDock: true, inside: true }), "close");
  // Pushed as ?panel=assistant at 1440: the same two presses.
  assert.equal(assistantKey({ ...base, panel: "assistant" }), "focus");
  assert.equal(assistantKey({ ...base, panel: "assistant", inside: true }), "close");
  // Not shown: dock again where there is room, else open the panel.
  assert.equal(assistantKey({ ...base, canDock: true }), "dock");
  assert.equal(assistantKey(base), "open");
  assert.equal(assistantKey({ ...base, panel: "task", canDock: true }), "open");
  // /ai's own thread is on screen: its composer, always.
  assert.equal(assistantKey({ ...base, view: true, docked: true, inside: true }), "focus");
});

test("dock: beside Today the empty thread is one line, since the page shows every fact a starter offers", () => {
  const day: StarterSource = {
    deadlines: [{ kind: "assessment", id: 1, title: "Assignment: PS2", due: "2099-01-02", context: "CSC 263" }],
    avoided: [{ id: 4, title: "Open task 1", reschedule_count: 4 }],
    next: { id: 4, title: "Open task 1" },
  };
  const beside = renderToStaticMarkup(createElement(Starters, { source: day, dayOnPage: true }));
  assert.match(beside, /Ask for a decision, or say what changed\./);
  assert.doesNotMatch(beside, /on your plate|PS2|Open task 1|deferred/);
  // Elsewhere the panel still starts from the day (a skeleton until the clock is read on the client).
  const elsewhere = renderToStaticMarkup(createElement(Starters, { source: day }));
  assert.doesNotMatch(elsewhere, /Ask for a decision/);
  // Outside the Inspector (a kit specimen) there is no panel mode to be beside anything.
  let mode: unknown = "unread";
  renderToStaticMarkup(createElement(() => ((mode = useInspectorMode()), null)));
  assert.equal(mode, null);
});

// ---------- Up next reasons (today_tasks-9, design_ux-1) ----------

const task = (over: Partial<ScoredTask>): ScoredTask =>
  ({
    id: 1, title: "Email Prof. Lee", description: null, project_id: null, goal_id: null, course_id: null, assessment_id: null,
    category: null, priority: 3, deadline: null, scheduled_for: null, estimate_min: 10, difficulty: null, energy: null,
    status: "todo", depends_on: null, recurrence: null, ai_notes: null, reschedule_count: 0, started_at: null,
    completed_at: null, created_at: "2026-10-01 10:00:00", updated_at: "2026-10-01 10:00:00", score: 40, reasons: [], ...over,
  }) as ScoredTask;
const c3 = (t: ScoredTask, dateShown = false) => signalOf(t, null, null, false, "c3", dateShown)?.key ?? null;

test("reasons: every row the engine gave a reason shows one in c3", () => {
  // The most specific still wins.
  assert.equal(c3(task({ reasons: ['moves "Graduate"', "due tomorrow", "30% of CSC 263 grade"] }), true), "30% of CSC 263 grade");
  // Due beside its own date, and the goal: the date reason rather than nothing (the §5.2 mock).
  assert.equal(c3(task({ reasons: ['moves "Graduate"', "due tomorrow"], deadline: "2026-10-11" }), true), "due tomorrow");
  assert.equal(c3(task({ reasons: ["scheduled for today"], scheduled_for: "2026-10-10" }), true), "scheduled for today");
  // Only the goal: the goal.
  assert.equal(c3(task({ reasons: ['moves "Graduate"'] })), 'moves "Graduate"');
  // Caveats and "already in progress" are still never a reason.
  assert.equal(c3(task({ reasons: ["already in progress", "longer than your free time"] })), null);
  // Line 2 of comfortable rows is unchanged: only a weight or an unblocks count.
  assert.equal(signalOf(task({ reasons: ['moves "Graduate"', "due tomorrow"] }), null, null, false, "line2"), null);
});

test("reasons: a compact row carries c3's reason on line 2 where the reason column gives way", () => {
  const html = renderToStaticMarkup(
    withChildren(
      TaskList,
      { lookups: { projects: [], courses: [], goals: [] } },
      createElement(TaskRow, { task: task({ reasons: ['moves "Graduate"', "due tomorrow"], deadline: "2026-10-11" }), density: "compact" }),
    ),
  );
  // Line 2 shows on phones and in the list's narrow band; c3 and c4 hide there.
  assert.match(html, /hidden max-md:flex md:@max-\[1080px\]:flex/);
  assert.match(html, /md:@max-\[1080px\]:grid-cols-\[20px_minmax\(0,1fr\)_48px_96px\]/);
  // The band's reason is c3's ("Due tomorrow"), marked for the rendered audit; the phone keeps its own.
  const reasons = html.match(/data-reason=""[^>]*>[\s\S]*?<\/span><\/span>/g) ?? [];
  assert.ok(reasons.some((r) => r.includes("max-md:hidden") && r.includes("Due tomorrow")), "line 2 in the band");
  assert.ok(reasons.some((r) => !r.includes("hidden") && r.includes("Due tomorrow")), "the c3 column");
  // The phone's ⋯ opens the action sheet; no popover menu is wired to it.
  assert.equal((html.match(/aria-label="Task actions"/g) ?? []).length, 2);
});

test("action sheet: the ⋯ menu's items in a sheet, with its keys and close-on-select", () => {
  let closed = 0;
  const html = renderToStaticMarkup(
    withChildren(MenuSheet, { label: "Task actions", onClose: () => closed++ }, withChildren(MenuItem, { kbd: "f" }, "Start focus")),
  );
  assert.match(html, /role="menu"/);
  assert.match(html, /aria-label="Task actions"/);
  // A keyboard opens the Dialog on the menu itself, so the arrows move at once.
  assert.match(html, /data-autofocus=""/);
  assert.match(html, /role="menuitem"[^>]*data-kbd="f"/);
  assert.equal(closed, 0);
});

// ---------- Scoped task reads (performance-3) ----------

test("data API: filters for status lists, ids, links, limit and finished-since", () => {
  const goal = repo.insert<Goal>("goals", { title: "Graduate", priority: 1, status: "active" });
  const project = repo.insert<Project>("projects", { name: "Thesis", status: "active", goal_id: goal.id });
  const course = repo.insert<{ id: number }>("courses", { code: "CSC263", name: "Data Structures" });
  const open = repo.insert<Task>("tasks", { title: "Open", status: "todo", course_id: course.id });
  const going = repo.insert<Task>("tasks", { title: "Going", status: "in_progress", project_id: project.id });
  // The app stores ISO stamps, SQLite its own: both compare by time.
  const recent = repo.insert<Task>("tasks", { title: "Recent", status: "done", completed_at: "2026-10-08T09:00:00.000Z", project_id: project.id });
  const old = repo.insert<Task>("tasks", { title: "Old", status: "done", completed_at: "2026-08-01 09:00:00", project_id: project.id });
  const older = repo.insert<Task>("tasks", { title: "Older", status: "done", completed_at: "2026-07-01 09:00:00", goal_id: goal.id });
  const cancelled = repo.insert<Task>("tasks", { title: "Dropped", status: "cancelled" });
  db().prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run("2026-06-01 09:00:00", cancelled.id);

  assert.deepEqual(idsOf(getTasks(`status=todo,in_progress`).body), [open.id, going.id]);
  assert.deepEqual(idsOf(getTasks(`ids=${old.id},${open.id}`).body), [open.id, old.id]);
  assert.deepEqual(idsOf(getTasks(`course_id=any`).body), [open.id]);
  assert.ok(!idsOf(getTasks(`course_id=none`).body).includes(open.id));
  assert.deepEqual(idsOf(getTasks(`project_id=${project.id}&status=in_progress,done`).body), [going.id, recent.id, old.id]);
  // done_since keeps every open task and drops what was finished before the day, cancelled ones by their last change.
  assert.deepEqual(idsOf(getTasks(`done_since=2026-10-01`).body), [open.id, going.id, recent.id]);
  assert.deepEqual(idsOf(getTasks(`status=done&done_before=2026-10-01`).body), [old.id, older.id]);
  assert.deepEqual(idsOf(getTasks(`done_before=2026-07-01T12:00`).body), [older.id, cancelled.id]);
  assert.deepEqual(idsOf(getTasks(`status=done&done_since=2026-10-08T08:59`).body), [recent.id]);
  assert.deepEqual(idsOf(getTasks(`status=done&done_since=2026-10-08 09:01`).body), []);
  // latest_done adds each project's, and each goal's (own or through its project), last done task back.
  assert.deepEqual(idsOf(getTasks(`status=done&done_since=2026-10-09&latest_done=project`).body), [recent.id]);
  assert.deepEqual(idsOf(getTasks(`done_since=2026-10-09&latest_done=goal`).body), [open.id, going.id, recent.id]);
  assert.deepEqual(idsOf(getTasks(`status=done&done_before=2026-07-15&latest_done=goal`).body), [recent.id, older.id]);
  assert.equal((getTasks(`limit=2`).body as Task[]).length, 2);

  // A value that can't mean anything is a 400 with a sentence, not a 500 or the whole table.
  for (const bad of ["ids=1,x", "limit=0", "limit=abc", "done_since=last week", "latest_done=course", "course_id=CSC", "status="]) {
    const res = getTasks(bad);
    assert.equal(res.status, 400, bad);
    assert.match((res.body as { error: string }).error, /\.$/, bad);
  }
  // Unknown parameters are ignored, as before; done_since and latest_done are task filters only.
  assert.equal("error" in listQuery("goals", new URLSearchParams("done_since=2026-10-01&x=1")), false);
});

test("task URLs: one cache key per question, and an optimistic new task joins the lists it belongs to", () => {
  assert.equal(OPEN_TASKS_URL, "/api/data/tasks?status=todo,in_progress");
  assert.equal(tasksUrl({ status: "done", ids: [3, 1] }), "/api/data/tasks?ids=3,1&status=done");
  const now = new Date(2026, 9, 10, 12);
  assert.equal(goalWorkUrl(now), "/api/data/tasks?done_since=2026-10-02&latest_done=goal");
  assert.equal(projectDoneUrl(now), "/api/data/tasks?done_since=2026-10-02&latest_done=project&status=done");

  const fresh = task({ id: -1, status: "todo", course_id: 3, project_id: null });
  assert.equal(listTakes("/api/data/tasks", fresh), true);
  assert.equal(listTakes(OPEN_TASKS_URL, fresh), true);
  assert.equal(listTakes(goalWorkUrl(now), fresh), true);
  assert.equal(listTakes(tasksUrl({ course_id: "any", status: ["todo", "in_progress", "done"] }), fresh), true);
  assert.equal(listTakes(tasksUrl({ course_id: 4 }), fresh), false);
  assert.equal(listTakes(projectDoneUrl(now), fresh), false);
  assert.equal(listTakes(tasksUrl({ limit: 5 }), fresh), false);
  assert.equal(listTakes("/api/data/goals", fresh), false);
});

test("refresh: a write revalidates the lists it can have changed and every aggregate, not every list", () => {
  const afterTask = touchedBy("/api/data/tasks/12");
  for (const url of ["/api/data/tasks?status=todo,in_progress", "/api/tasks/ranked", "/api/dashboard", "/api/shell", "/api/calendar?from=2026-10-05&to=2026-10-26", "/api/projects/3"])
    assert.equal(afterTask(url), true, url);
  for (const url of ["/api/data/memories", "/api/data/workouts", "/api/data/goals", "/api/data/courses", "/api/data/assessments"])
    assert.equal(afterTask(url), false, url);
  assert.equal(touchedBy("/api/tasks/12/action")("/api/data/memories"), false);
  assert.equal(touchedBy("/api/focus")("/api/data/tasks?ids=4"), true);
  // A course's delete clears links in tasks, assessments, events and memories.
  const afterCourse = touchedBy("/api/data/courses/2");
  for (const url of ["/api/data/assessments", "/api/data/tasks?course_id=any", "/api/data/events", "/api/data/memories"]) assert.equal(afterCourse(url), true, url);
  assert.equal(afterCourse("/api/data/workouts"), false);
  // A write it can't place (an assistant run, an import) revalidates everything.
  assert.equal(touchedBy("/api/syllabus")("/api/data/workouts"), true);
  assert.equal(touchedBy("/api/pending/4")("/api/data/memories"), true);
});
