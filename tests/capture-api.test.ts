import "./setup";
import "./next-als";
import assert from "node:assert/strict";
import { test } from "node:test";
import { addedCopy } from "../src/components/task/actions";
import { capture, type Capture } from "../src/lib/capture";
import { db } from "../src/lib/db";
import { fmtDuration } from "../src/lib/format";
import { isoDate } from "../src/lib/time";
import * as repo from "../src/lib/repo";
import type { Course, Project, Task } from "../src/lib/types";

// POST /api/capture: the palette's New task in one call for the Mac app, parsed on the server with
// the palette's parser and lookups, created as /api/data/tasks creates it, and worded as its toast.

const APP = "http://127.0.0.1:3100";
const routes = async () => ({
  POST: (await import("../src/app/api/capture/route")).POST,
  DELETE: (await import("../src/app/api/data/[table]/[id]/route")).DELETE,
});
const post = async (body: unknown) =>
  (await routes()).POST(
    new Request(`${APP}/api/capture`, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }),
  );

const project = repo.insert<Project>("projects", { name: "ZamonPrep", kind: "startup" });
const course = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures & Analysis" });
const tomorrow = () => {
  const d = new Date();
  return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
};
const taskCount = () => db().prepare(`SELECT COUNT(*) FROM tasks`).pluck().get() as number;

test("capture: a dry run says what it would add and adds nothing", async () => {
  const before = taskCount();
  const res = await post({ text: "Email TA tomorrow 15m #CSC263 p1", dry_run: true });
  assert.equal(res.status, 200);
  const body = (await res.json()) as Capture;
  assert.deepEqual(body, {
    title: "Email TA",
    fields: { scheduled_for: tomorrow(), estimate_min: 15, course_id: course.id, priority: 1 },
    labels: ["Tomorrow", "15m", "CSC 263", "P1"],
    summary: "Added “Email TA” for tomorrow in CSC 263",
  });
  assert.equal(taskCount(), before);
});

test("capture: adds the task as the palette does, worded as its toast, and DELETE takes it back", async () => {
  const res = await post({ text: "Pitch deck review @high #zamon 1h30" });
  assert.equal(res.status, 201);
  const body = (await res.json()) as Capture & { task: Task };
  assert.equal(body.title, "Pitch deck review");
  assert.deepEqual(body.labels, ["High energy", "ZamonPrep", fmtDuration(90)]);
  assert.equal(body.task.title, "Pitch deck review");
  assert.equal(body.task.project_id, project.id);
  assert.equal(body.task.estimate_min, 90);
  assert.equal(body.task.energy, "high");
  assert.equal(body.task.status, "todo");
  assert.deepEqual(repo.get<Task>("tasks", body.task.id), body.task);
  // The activity log reads as for any other new task (repo.createTask).
  const logged = db().prepare(`SELECT kind, summary FROM activity WHERE task_id = ?`).all(body.task.id);
  assert.deepEqual(logged, [{ kind: "task_created", summary: "Pitch deck review" }]);
  // One sentence, from one function: the web palette's toast says the same.
  assert.equal(body.summary, "Added “Pitch deck review” in ZamonPrep");
  assert.equal(body.summary, addedCopy(body.task.title, body.task, { projects: [project], courses: [course], goals: [] }));

  const undo = await (await routes()).DELETE(new Request(`${APP}/api/data/tasks/${body.task.id}`, { method: "DELETE" }), {
    params: Promise.resolve({ table: "tasks", id: String(body.task.id) }),
  });
  assert.equal(undo.status, 200);
  assert.equal(repo.get("tasks", body.task.id), undefined);
});

test("capture: dates parse against now, and the summary says the day as the toast does", () => {
  const now = new Date(2026, 9, 14, 15, 0); // Wednesday
  const due = capture("Finish essay by oct 20 #CSC263", { dryRun: true, now });
  assert.ok(!("error" in due));
  assert.deepEqual(due.fields, { deadline: "2026-10-20", course_id: course.id });
  assert.equal(due.summary, "Added “Finish essay”, due Tue in CSC 263");
  const planned = capture("Gym fri", { dryRun: true, now });
  assert.ok(!("error" in planned));
  assert.equal(planned.summary, "Added “Gym” for Fri");
  // A long title is cut as the toast cuts it; the task keeps all of it.
  const long = "Write the long-form investor update covering churn, pricing and the hiring plan";
  const made = capture(long, { now });
  assert.ok(!("error" in made));
  assert.equal(made.task!.title, long);
  assert.equal(made.summary, `Added “${long.slice(0, 47).trimEnd()}…”`);
  repo.remove("tasks", made.task!.id);
});

test("capture: nothing to add, or a body that isn't one, is a 400 with a sentence", async () => {
  const before = taskCount();
  for (const [body, pattern] of [
    [{ text: "tomorrow 15m p2" }, /nothing to add/],
    [{ text: "   " }, /nothing to add/],
    [{ text: 12 }, /Send the task as text/],
    [{}, /Send the task as text/],
    [{ text: "Email TA", dry_run: "yes" }, /Dry run must be true or false/],
    ["", /needs a JSON body/],
  ] as const) {
    const res = await post(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    const { error } = (await res.json()) as { error: string };
    assert.match(error, pattern);
    assert.match(error, /^[A-Z].*\.$/, "a sentence");
  }
  assert.equal(taskCount(), before);
});
