import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskList, TaskRow, type TaskRowProps } from "../src/components/task/TaskRow";
import { startSession, stopSession } from "../src/lib/focus";
import * as repo from "../src/lib/repo";
import type { Task } from "../src/lib/types";

// Final re-verification (audit Oct 10, today_tasks-15): the Logbook's c5 is time spent (§5.2), so a
// task finished with no time tracked shows nothing there, never its estimate.

/** createElement for a component that takes children, passed as arguments (react/no-children-prop). */
function withChildren<P extends { children?: ReactNode }>(type: ComponentType<P>, props: Omit<P, "children">, ...children: ReactNode[]) {
  return createElement(type as unknown as ComponentType<Omit<P, "children">>, props, ...children);
}

/** The text of a compact row's c5 cell. */
function c5(props: Omit<TaskRowProps, "density">): string {
  const html = renderToStaticMarkup(
    withChildren(TaskList, { lookups: { projects: [], courses: [], goals: [] } }, createElement(TaskRow, { density: "compact", ...props })),
  );
  const cell = html.match(/<span class="text-right text-meta text-fg-3 tabular[^"]*">([^<]*)<\/span>/);
  assert.ok(cell, "the row renders a c5 cell");
  return cell[1];
}

/** A task as GET /api/data/tasks returns it, minutes_spent included. */
const read = (id: number) => repo.list<Task>("tasks", "id = ?", [id])[0];

/** The Logbook row for a task, as TasksView passes it. */
const logbookRow = (t: Task) => ({ task: t, trailing: "completed" as const, strike: false, spentMin: t.minutes_spent ?? null });

test("logbook c5: a task finished with no time tracked shows nothing, not its estimate", () => {
  const t = repo.insert<Task>("tasks", { title: "Review Chapter 6 hashing", status: "todo", estimate_min: 60 });
  repo.updateTask(t.id, { status: "done" });
  const done = read(t.id);
  assert.equal(done.minutes_spent, null);
  assert.equal(done.estimate_min, 60);
  // Before the fix c5 read "1h": the estimate, as though the task took an hour.
  assert.equal(c5(logbookRow(done)), "");
});

test("logbook c5: focus time and reported minutes still show as time spent", () => {
  // Twenty minutes of focus, then Done from the player: c5 is the twenty minutes, not the 50m estimate.
  const focused = repo.insert<Task>("tasks", { title: "Study CSC — Chapter 5", status: "todo", estimate_min: 50 });
  startSession({ task_id: focused.id });
  stopSession({ complete: true }, new Date(Date.now() + 20 * 60_000));
  assert.equal(read(focused.id).status, "done");
  assert.equal(c5(logbookRow(read(focused.id))), "20m");

  const reported = repo.insert<Task>("tasks", { title: "CSC A2", status: "todo", estimate_min: 120 });
  repo.updateTask(reported.id, { status: "done", minutes_spent: 95 });
  assert.equal(c5(logbookRow(read(reported.id))), "1h 35m");
});

test("c5 outside the Logbook is the estimate, finished or not", () => {
  const t = repo.insert<Task>("tasks", { title: "Set up vLLM locally", status: "todo", estimate_min: 45 });
  // An open row is its estimate, whether or not a spent value is passed.
  assert.equal(c5({ task: read(t.id) }), "45m");
  assert.equal(c5({ task: read(t.id), spentMin: null }), "45m");
  // A finished row in a list that passes no spentMin (a project's or a goal's done tasks) keeps its
  // estimate: §4.7's c5 is the estimate everywhere but the Logbook.
  repo.updateTask(t.id, { status: "done" });
  assert.equal(c5({ task: read(t.id) }), "45m");
});
