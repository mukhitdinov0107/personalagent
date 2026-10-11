import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CAVEAT_REASONS, isCaveat, positiveReasons, reasonSentence } from "../src/lib/format";
import { scoreTasks } from "../src/lib/priority";
import * as repo from "../src/lib/repo";

// The ranking engine's reasons are either positive (why to do the task) or caveats (why it ranks
// lower). Reason columns and sentences show positives only, so every reason the engine can emit
// must be classified. Thursday Oct 8 2026, 09:00 local.
const now = new Date(2026, 9, 8, 9, 0);

/** Every positive reason priority.ts emits, as patterns. A new reason must be added here or to CAVEAT_REASONS. */
const POSITIVE = [
  /^overdue$/,
  /^due today$/,
  /^due within 24h$/,
  /^due tomorrow$/,
  /^due within 2 days$/,
  /^due in \d+ days$/,
  // A task with no deadline of its own ranks by its item's date: the item is due, not the task.
  /^for ".+"(?:, due)? (?:today|tomorrow|in \d+ days)$/,
  /^marked top priority$/,
  /^moves ".+"$/,
  /^\d+(?:\.\d+)?% of .+ grade$/,
  /^unblocks \d+ tasks?$/,
  /^scheduled for today$/,
  /^planned for .+$/,
  /^already in progress$/,
  /^deferred \d+×$/,
];

test("reasons: every reason the engine emits is either a positive or a caveat", () => {
  const goal = repo.insert<{ id: number }>("goals", { title: "Graduate successfully", priority: 1, status: "active" });
  const project = repo.insert<{ id: number }>("projects", { name: "Thesis", goal_id: goal.id, status: "active" });
  const course = repo.insert<{ id: number }>("courses", { name: "Data Structures", code: "CSC 263" });
  const exam = repo.insert<{ id: number }>("assessments", { course_id: course.id, title: "Midterm", kind: "exam", weight: 30, due_at: "2026-10-12" });
  const add = (title: string, fields: Record<string, unknown>) => repo.insert<{ id: number }>("tasks", { title, ...fields });
  add("Overdue lab", { deadline: "2026-10-06" });
  add("Due today", { deadline: "2026-10-08T20:00" });
  add("Due tomorrow", { deadline: "2026-10-09" });
  add("Due Monday", { deadline: "2026-10-12" });
  add("Study for midterm", { assessment_id: exam.id, course_id: course.id });
  add("Top priority", { priority: 1 });
  add("Thesis chapter", { project_id: project.id });
  const first = add("Set up vLLM", {});
  add("Build endpoint", { depends_on: first.id });
  add("Scheduled", { scheduled_for: "2026-10-08" });
  add("Planned Monday, still open", { scheduled_for: "2026-10-05" });
  add("Started", { status: "in_progress" });
  add("Long one", { estimate_min: 300 });
  add("Avoided", { reschedule_count: 4 });

  const reasons = new Set(scoreTasks({ now, availableMin: 60, energy: null }).flatMap((t) => t.reasons));
  for (const r of reasons) {
    const positive = POSITIVE.some((p) => p.test(r));
    assert.ok(positive !== isCaveat(r), `“${r}” must be exactly one of positive or caveat`);
  }
  // Both caveats were emitted and recognized, and every positive kind showed up.
  for (const c of CAVEAT_REASONS) assert.ok(reasons.has(c), `the seed emits “${c}”`);
  for (const p of POSITIVE.filter((p) => !/within/.test(p.source))) assert.ok([...reasons].some((r) => p.test(r)), `the seed emits ${p}`);

  // Guard: a new reasons.push in priority.ts needs a pattern here (or a caveat entry).
  const source = fs.readFileSync(path.join(__dirname, "../src/lib/priority.ts"), "utf8");
  assert.equal((source.match(/reasons\.push\(/g) ?? []).length, 14, "priority.ts gained or lost a reason: classify it in POSITIVE or CAVEAT_REASONS");
});

test("reasons: a penalty is never shown as a reason", () => {
  assert.deepEqual(positiveReasons(['moves "Graduate successfully"', "longer than your free time"]), ['moves "Graduate successfully"']);
  assert.equal(
    reasonSentence(['moves "Graduate successfully"', "longer than your free time"]),
    "Moves “Graduate successfully”.",
    "the Now block's WHY line, without the free-time caveat",
  );
  assert.equal(reasonSentence(["longer than your free time", "blocked by another task"]), "", "caveats alone leave no sentence");
});
