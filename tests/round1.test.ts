import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { computeFit } from "../src/components/today/fit";
import { fmtBucket, niceScale, toDay } from "../src/components/charts/scale";
import { syncErrorSentence } from "../src/lib/calendar";
import { db } from "../src/lib/db";
import { activeSession, resumeSession, startSession, stopSession } from "../src/lib/focus";
import { reasonSentence, SKIP_REASONS } from "../src/lib/format";
import { isSingleKeyCombo } from "../src/lib/keys";
import { detectPatterns } from "../src/lib/patterns";
import { neglectedGoals } from "../src/lib/priority";
import * as repo from "../src/lib/repo";
import { importErrorSentence } from "../src/lib/syllabus";
import { addDays, isoDate } from "../src/lib/time";
import type { Task } from "../src/lib/types";

// Round 1 of the route reviews: the shared fixes behind them.

const reset = () => {
  for (const t of ["tasks", "activity", "goals", "projects", "habits", "habit_logs", "focus_sessions", "plans", "workouts"])
    db().prepare(`DELETE FROM ${t}`).run();
};
const count = (kind: string, taskId: number) =>
  (db().prepare(`SELECT COUNT(*) AS n FROM activity WHERE kind = ? AND task_id = ?`).get(kind, taskId) as { n: number }).n;
const NB = " ";

test("activity follows Undo: reopen takes the completion back, restoring logs it again at its time", () => {
  reset();
  const t = repo.createTask({ title: "Essay", estimate_min: 40 });
  const done = repo.updateTask(t.id, { status: "done" })!;
  assert.equal(count("task_completed", t.id), 1);
  repo.updateTask(t.id, { status: "todo", completed_at: null });
  assert.equal(count("task_completed", t.id), 0, "Undo of Complete leaves no completion behind");
  const at = "2026-10-01T09:30:00.000Z";
  repo.updateTask(t.id, { status: "done", completed_at: at });
  const row = db().prepare(`SELECT created_at, minutes, estimate_min FROM activity WHERE kind = 'task_completed' AND task_id = ?`).get(t.id) as {
    created_at: string;
    minutes: number | null;
    estimate_min: number | null;
  };
  assert.equal(row.created_at, "2026-10-01 09:30:00", "a redo is logged at the completion's own time");
  // Nothing was tracked: the estimate rides along as an estimate, not as minutes.
  assert.equal(row.minutes, null);
  assert.equal(row.estimate_min, 40);
  // The reopen action goes through updateTask too.
  repo.updateTask(t.id, { status: "todo", completed_at: null });
  assert.equal(count("task_completed", t.id), 0);
  assert.ok(done.completed_at);
});

test("activity follows Undo: lowering reschedule_count takes the deferral back", () => {
  reset();
  const t = repo.createTask({ title: "Call bank" });
  repo.deferTask(t.id, 1);
  repo.deferTask(t.id, 1, addDays(new Date(), 1)); // Not today again the next day
  assert.equal(count("task_deferred", t.id), 2);
  const now = repo.get<Task>("tasks", t.id)!;
  repo.updateTask(t.id, { scheduled_for: null, reschedule_count: now.reschedule_count - 1 });
  assert.equal(count("task_deferred", t.id), 1, "Undo of Not today removes one deferral");
});

test("moving a task past today drops its blocks from today's plan", () => {
  reset();
  const today = isoDate();
  const a = repo.createTask({ title: "Read chapter", scheduled_for: today });
  const b = repo.createTask({ title: "Problem set", scheduled_for: today });
  repo.savePlan(today, [
    { start: "09:00", end: "10:00", title: "Read chapter", kind: "task", task_id: a.id },
    { start: "10:00", end: "11:00", title: "Problem set", kind: "task", task_id: b.id },
    { start: "12:00", end: "12:30", title: "Lunch", kind: "break" },
  ]);
  repo.updateTask(a.id, { scheduled_for: isoDate(addDays(new Date(), 2)) });
  assert.deepEqual(
    repo.getPlan(today)!.blocks.map((x) => x.title),
    ["Problem set", "Lunch"],
  );
  repo.deferTask(b.id, 1);
  assert.deepEqual(repo.getPlan(today)!.blocks.map((x) => x.title), ["Lunch"]);
});

test("a logged workout checks off the training habit and names the planned gym task", () => {
  reset();
  const today = isoDate();
  const health = repo.insert<{ id: number }>("goals", { title: "Get fit", area: "health", status: "active" });
  const gym = repo.insert<{ id: number }>("habits", { name: "Gym", goal_id: health.id, active: 1 });
  const water = repo.insert<{ id: number }>("habits", { name: "Drink water", goal_id: health.id, active: 1 });
  const task = repo.createTask({ title: "Gym — upper body", scheduled_for: today });
  repo.savePlan(today, [{ start: "17:30", end: "18:30", title: "Gym — upper body", kind: "gym", task_id: task.id }]);
  const row = repo.createEntity("workouts", { date: today, kind: "strength", title: "Upper body", duration_min: 50 }) as {
    habits_logged: { id: number; name: string }[];
    also_complete: { id: number; title: string } | null;
  };
  assert.deepEqual(row.habits_logged, [{ id: gym.id, name: "Gym" }], "only the habit about training");
  assert.deepEqual(row.also_complete, { id: task.id, title: "Gym — upper body" });
  const logged = db().prepare(`SELECT habit_id FROM habit_logs WHERE date = ?`).all(today) as { habit_id: number }[];
  assert.deepEqual(logged.map((l) => l.habit_id), [gym.id]);
  assert.notEqual(water.id, gym.id);
});

test("neglected goals: a workout is progress for a health goal", () => {
  reset();
  const fit = repo.insert<{ id: number }>("goals", { title: "Get fit", area: "health", status: "active" });
  const career = repo.insert<{ id: number }>("goals", { title: "Ship a demo", area: "career", status: "active" });
  db().prepare(`UPDATE goals SET created_at = datetime('now', '-30 days')`).run();
  assert.deepEqual(neglectedGoals(7).map((g) => g.id).sort(), [fit.id, career.id].sort());
  repo.insert("workouts", { date: isoDate(addDays(new Date(), -2)), kind: "cardio" });
  assert.deepEqual(neglectedGoals(7).map((g) => g.id), [career.id]);
});

test("focus: Undo of End session resumes the session and takes the logged time back", () => {
  reset();
  const t = repo.createTask({ title: "Write essay" });
  startSession({ task_id: t.id });
  db().prepare(`UPDATE focus_sessions SET started_at = ? WHERE ended_at IS NULL`).run(new Date(Date.now() - 25 * 60_000).toISOString());
  const ended = stopSession({ complete: false })!;
  assert.equal(count("time_logged", t.id), 1);
  const back = resumeSession(ended.id);
  assert.ok("session" in back && back.session?.id === ended.id);
  assert.equal(activeSession()?.id, ended.id);
  assert.equal(count("time_logged", t.id), 0);
  assert.ok("error" in resumeSession(ended.id), "a running session can't be resumed twice");
  stopSession({ complete: false });
});

test("fit: an overrun past the commitment's end names what it runs through", () => {
  const now = new Date(2026, 9, 8, 9, 13);
  const lecture = { title: "CSC 263 lecture", kind: "class", start_at: "2026-10-08T10:00", end_at: "2026-10-08T11:30" };
  const lunch = { title: "Lunch", kind: "break", start_at: "2026-10-08T12:00", end_at: "2026-10-08T12:30" };
  const window = { start: "2026-10-08T09:13", end: "2026-10-08T10:00", minutes: 47, nextEvent: lecture };
  const hours = { workday_start: "08:00", workday_end: "22:00" };
  const short = computeFit({ now, title: "Read", estimate: 60, window, events: [lecture, lunch], hours });
  assert.equal(short?.warning, `Runs 13${NB}min into CSC 263 lecture.`);
  const long = computeFit({ now, title: "Read", estimate: 180, window, events: [lecture, lunch], hours });
  assert.equal(long?.warning, `Runs 2${NB}h${NB}13${NB}min past 10:00, through CSC 263 lecture and Lunch.`);
});

test("chart scales: ticks inside the data cover at least 75% of it, centred", () => {
  for (const [lo, hi, n] of [
    [71.2, 74.8, 3],
    [70.1, 73.9, 3],
    [72.9, 74.1, 3],
    [60, 95, 5],
  ] as const) {
    const { ticks, domain } = niceScale(lo, hi, n);
    const inside = ticks[0] >= lo && ticks.at(-1)! <= hi;
    if (inside) assert.ok((ticks.at(-1)! - ticks[0]) / (hi - lo) >= 0.75 - 1e-9, `${lo}–${hi}: ${ticks}`);
    else assert.ok(domain[0] <= lo && domain[1] >= hi, `${lo}–${hi} spans: ${ticks}`);
  }
  assert.deepEqual(niceScale(72.9, 74.1, 3).ticks, [73, 73.5, 74]);
});

test("chart buckets: a week reads as format.ts weekRange", () => {
  assert.equal(fmtBucket(toDay("2026-08-31"), "week"), "Aug 31 – Sep 6");
  assert.equal(fmtBucket(toDay("2026-10-05"), "week"), "Oct 5–11");
});

test("reasons: the free-time caveat is never a row reason or a sentence", () => {
  assert.ok(SKIP_REASONS.has("longer than your free time"));
  assert.equal(reasonSentence(["longer than your free time"]), "");
});

test("patterns: done, not finished; one of your top two goals", () => {
  reset();
  for (let i = 0; i < 12; i++) repo.createTask({ title: `Idea ${i}` });
  const hoarding = detectPatterns(14).find((p) => p.kind === "task_hoarding");
  assert.ok(hoarding);
  assert.match(hoarding.title, /^12 tasks added, 0 done$/);
  assert.match(hoarding.nudge, /one of your top two goals/);
  assert.equal(hoarding.detail, "12 tasks added and 0 done in the last 14 days.");
});

test("stored errors are sentences: calendar sync and syllabus import", () => {
  assert.equal(
    syncErrorSentence("HTTP 404", "https://calendar.google.com/x.ics"),
    "The calendar address wasn't found. Copy the current secret link from your calendar app.",
  );
  assert.equal(
    syncErrorSentence("fetch failed", "webcal://calendar.google.com/x.ics"),
    "Couldn't reach calendar.google.com. Check the address and your connection.",
  );
  assert.equal(
    importErrorSentence(new Error("Unsupported file type (application/zip). Use PDF, Word (.docx), an image, or text.")),
    "It isn't a PDF, Word file, photo or text. Export it as a PDF and import it again.",
  );
  assert.equal(importErrorSentence(new Error("Couldn't parse the syllabus — try a clearer file.")), "The assistant couldn't read this file. Import it again, or export a clearer PDF.");
});

test("keys: single-key shortcuts are the ones without ⌘, Ctrl or ⌥", () => {
  for (const c of ["c", "?", "g t", "shift+x", "["]) assert.ok(isSingleKeyCombo(c), c);
  for (const c of ["mod+k", "mod+shift+enter", "alt+n", "escape", "down", "enter"]) assert.ok(!isSingleKeyCombo(c), c);
});
