import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { goalStats, healthSentence } from "../src/app/goals/_components/goals";
import { placeTicks } from "../src/components/today/FitStrip";
import { computeFit, type FitInput, type Segment } from "../src/components/today/fit";
import { analytics } from "../src/lib/analytics";
import { db } from "../src/lib/db";
import { activeSession, startSession, stopSession, undoComplete } from "../src/lib/focus";
import { neglectedGoals } from "../src/lib/priority";
import * as repo from "../src/lib/repo";
import { addDays, isoDate } from "../src/lib/time";
import type { Goal, Project, Task } from "../src/lib/types";

// Round 3 of the route reviews: the shared fixes behind them.

const reset = () => {
  for (const t of ["tasks", "activity", "goals", "projects", "habits", "habit_logs", "focus_sessions", "plans", "workouts"])
    db().prepare(`DELETE FROM ${t}`).run();
};
const count = (kind: string, taskId: number) =>
  (db().prepare(`SELECT COUNT(*) AS n FROM activity WHERE kind = ? AND task_id = ?`).get(kind, taskId) as { n: number }).n;
const NB = "\u00a0";

// ---------- Goals: workouts count for health goals (goals.ts goalStats, moved from the route's scratch suite) ----------

const evening = new Date(2026, 9, 8, 19, 38); // Thu Oct 8, 19:38 local
const goal = (id: number, area: string, created = "2026-08-20 09:00:00"): Goal =>
  ({ id, title: `g${id}`, area, status: "active", priority: 3, progress: 0, parent_id: null, target_date: null, description: null, created_at: created }) as unknown as Goal;
const goalTask = (id: number, goal_id: number, status: string, completed_at: string | null = null): Task =>
  ({ id, title: `t${id}`, goal_id, project_id: null, status, completed_at }) as unknown as Task;
const goals = [goal(4, "health"), goal(3, "education")];
const goalTasks = [goalTask(10, 4, "todo"), goalTask(54, 4, "done", "2026-09-23T02:50:00.000Z"), goalTask(1, 3, "todo"), goalTask(2, 3, "done", "2026-09-23T02:50:00.000Z")];
const projects: Project[] = [];

test("goals: a health goal with no workouts keeps the task rule", () => {
  const s = goalStats(goals, projects, goalTasks, [], evening).get(4)!;
  assert.equal(s.health.label, "Stalled, 15 days");
  assert.equal(healthSentence(s, evening), "Last task done 15 days ago.");
});

test("goals: a workout today is progress for a health goal, never for another area", () => {
  const st = goalStats(goals, projects, goalTasks, [{ date: "2026-10-08" }], evening);
  const s = st.get(4)!;
  assert.equal(s.health.label, "On track, 1 done");
  assert.equal(s.lastDoneKind, "workout");
  assert.equal(healthSentence(s, evening), "1 workout logged in the last 7 days. Last workout today.");
  assert.equal(st.get(3)!.health.label, "Stalled, 15 days");
  assert.equal(st.get(3)!.workoutsLast7, 0);
});

test("goals: a workout 6 days ago counts; 8 days ago stalls from the workout", () => {
  assert.equal(goalStats(goals, projects, goalTasks, [{ date: "2026-10-02" }], evening).get(4)!.health.label, "On track, 1 done");
  const s = goalStats(goals, projects, goalTasks, [{ date: "2026-09-30" }], evening).get(4)!;
  assert.equal(s.health.label, "Stalled, 8 days");
  assert.equal(healthSentence(s, evening), "Last workout 8 days ago.");
});

test("goals: a workout logged this morning before noon is today, never in the future", () => {
  const morning = new Date(2026, 9, 8, 8, 0);
  const s = goalStats(goals, projects, goalTasks, [{ date: "2026-10-08" }], morning).get(4)!;
  assert.ok(new Date(s.lastDoneAt!).getTime() <= morning.getTime());
  assert.equal(healthSentence(s, morning), "1 workout logged in the last 7 days. Last workout today.");
});

test("goals: a workout dated after today is a plan, not progress", () => {
  assert.equal(goalStats(goals, projects, goalTasks, [{ date: "2026-10-09" }], evening).get(4)!.health.label, "Stalled, 15 days");
});

test("goals: tasks and workouts together", () => {
  const t2 = [...goalTasks, goalTask(60, 4, "done", "2026-10-07T15:00:00.000Z")];
  const s = goalStats(goals, projects, t2, [{ date: "2026-10-08" }, { date: "2026-10-02" }, { date: "2026-09-01" }], evening).get(4)!;
  assert.equal(s.health.label, "On track, 3 done");
  assert.equal(healthSentence(s, evening), "1 task done and 2 workouts logged in the last 7 days. Last workout today.");
});

test("goals: Today agrees at the 7-day edge (the noon instant neglectedGoals uses)", () => {
  // Oct 1 noon is 7d 7h38m before 19:38: Today calls it neglected; Goals stalls at 7 days.
  assert.equal(goalStats(goals, projects, goalTasks, [{ date: "2026-10-01" }], evening).get(4)!.health.label, "Stalled, 7 days");
});

// ---------- Today's Worth a look agrees with Goals ----------

test("neglected goals: the grace is for goals with nothing done; workouts count up to today", () => {
  reset();
  const now = new Date();
  const audience = repo.insert<{ id: number }>("goals", { title: "Build an online audience", area: "career", status: "active" });
  const fresh = repo.insert<{ id: number }>("goals", { title: "Learn to cook", area: "personal", status: "active" });
  const old = repo.createTask({ title: "Film the first video", goal_id: audience.id });
  repo.updateTask(old.id, { status: "done", completed_at: new Date(now.getTime() - 30 * 86_400_000).toISOString() });
  repo.createTask({ title: "Edit the first video", goal_id: audience.id });
  // Created today: Goals says "Stalled, 30 days" for the audience goal, so Today names it too.
  assert.deepEqual(
    neglectedGoals(7, now).map((g) => g.id),
    [audience.id],
    "a new goal over 30-day-old work is neglected; a new goal with nothing done is not",
  );
  assert.notEqual(fresh.id, audience.id);

  const fit = repo.insert<{ id: number }>("goals", { title: "Get fit", area: "health", status: "active" });
  db().prepare(`UPDATE goals SET created_at = datetime('now', '-30 days') WHERE id = ?`).run(fit.id);
  repo.insert("workouts", { date: isoDate(addDays(now, 1)), kind: "cardio" });
  assert.ok(neglectedGoals(7, now).some((g) => g.id === fit.id), "a workout dated tomorrow is a plan, not progress");
  repo.insert("workouts", { date: isoDate(addDays(now, -2)), kind: "cardio" });
  assert.ok(!neglectedGoals(7, now).some((g) => g.id === fit.id), "a workout two days ago is progress");
});

test("analytics: workout minutes go to the active health goal that ranks first", () => {
  reset();
  const fit = repo.insert<{ id: number }>("goals", { title: "Get fit", area: "health", status: "active", priority: 2 });
  repo.insert<{ id: number }>("goals", { title: "Run a marathon", area: "health", status: "active", priority: 3 });
  repo.insert<{ id: number }>("goals", { title: "Ship a demo", area: "career", status: "active", priority: 1 });
  repo.logActivity({ kind: "workout", summary: "Upper body workout", minutes: 50 });
  const a = analytics(30);
  assert.equal(a.unassignedMinutes, 0, "fitness time is linked to a goal");
  assert.equal(a.alignment.find((g) => g.id === fit.id)?.minutes, 50);
  assert.deepEqual(
    a.byProject.map((p) => p.name),
    ["Fitness"],
  );

  reset();
  repo.logActivity({ kind: "workout", summary: "Run workout", minutes: 30 });
  assert.equal(analytics(30).unassignedMinutes, 30, "with no health goal, a workout stays unlinked");
});

// ---------- Focus: Undo of Done puts the session and the in-progress task back ----------

test("focus: Undo of a focus Done resumes the session and takes the completion back", () => {
  reset();
  const t = repo.createTask({ title: "Write essay", estimate_min: 40 });
  startSession({ task_id: t.id });
  db().prepare(`UPDATE focus_sessions SET started_at = ? WHERE ended_at IS NULL`).run(new Date(Date.now() - 25 * 60_000).toISOString());
  const started = activeSession()!.started_at;
  const ended = stopSession({ complete: true })!;
  assert.equal(ended.outcome, "completed");
  assert.equal(count("task_completed", t.id), 1);
  assert.equal(repo.list<Task>("tasks", "id = ?", [t.id])[0].minutes_spent, 25);

  const back = undoComplete(ended.id);
  assert.ok("session" in back && back.session?.id === ended.id);
  assert.equal(activeSession()?.started_at, started, "the timer reads as if it never stopped");
  const task = repo.get<Task>("tasks", t.id)!;
  assert.equal(task.status, "in_progress", "back in progress, as it was, not to do");
  assert.equal(task.completed_at, null);
  assert.equal(count("task_completed", t.id), 0, "the completion and its minutes are taken back");
  assert.equal(count("time_logged", t.id), 0);

  assert.ok("error" in undoComplete(ended.id), "a running session can't be undone twice");
  stopSession({ complete: false });
  const stopped = db().prepare(`SELECT id FROM focus_sessions ORDER BY id DESC LIMIT 1`).get() as { id: number };
  assert.ok("error" in undoComplete(stopped.id), "a stopped session is resumed, not undone");
});

test("focus: Undo of a focus Done on a recurring task removes its new copy", () => {
  reset();
  const t = repo.createTask({ title: "Weekly review", recurrence: "weekly", scheduled_for: isoDate(), estimate_min: 30 });
  startSession({ task_id: t.id });
  const ended = stopSession({ complete: true })!;
  const copies = () => repo.list<Task>("tasks", "title = ? AND id <> ?", ["Weekly review", t.id]);
  const [copy] = copies();
  assert.ok(copy, "completing spawned the next occurrence");
  const back = undoComplete(ended.id);
  assert.ok("removed" in back && back.removed === copy.id);
  assert.equal(copies().length, 0, "Undo takes the spawned copy back");
  assert.equal(count("task_created", copy.id), 0, "and its entry in the log");
  assert.equal(repo.get<Task>("tasks", t.id)!.status, "in_progress");
  stopSession({ complete: false });
});

test("focus: Undo of a focus Done waits while another session runs", () => {
  reset();
  const a = repo.createTask({ title: "A" });
  const b = repo.createTask({ title: "B" });
  startSession({ task_id: a.id });
  const ended = stopSession({ complete: true })!;
  startSession({ task_id: b.id });
  assert.deepEqual(undoComplete(ended.id), { error: "Another session is running. End it first." });
  stopSession({ complete: false });
});

// ---------- Fit: short windows, overlapping commitments, the horizon ----------

const DAY = "2026-10-08";
const hours = { workday_start: "08:00", workday_end: "22:00" };
const ev = (title: string, start: string, end: string, kind = "class") => ({ title, kind, start_at: `${DAY}T${start}`, end_at: `${DAY}T${end}` });
const fitAt = (hm: string, input: Omit<FitInput, "now" | "title" | "hours" | "window"> & { window?: FitInput["window"]; until?: ReturnType<typeof ev> }) => {
  const now = new Date(`${DAY}T${hm}`);
  const until = input.until;
  const window =
    input.window ?? (until ? { start: `${DAY}T${hm}`, end: until.start_at, minutes: 0, nextEvent: until } : null);
  return computeFit({ now, title: "Task", hours, ...input, window });
};
const commitments = (segments: Segment[]) => segments.filter((s): s is Extract<Segment, { kind: "commitment" }> => s.kind === "commitment");

test("fit: the trim floor is 10 minutes, so a window of 12 min or more offers a session that fits", () => {
  const review = ev("Review eigenvalue problems for MAT quiz", "19:45", "20:30", "task");
  assert.equal(fitAt("19:33", { estimate: 30, until: review })?.trimmed, 10, "12 min free: floor((12 − 2) / 5) × 5 = 10");
  assert.equal(fitAt("19:34", { estimate: 30, until: review })?.trimmed, null, "11 min free: under the floor");
  const short = fitAt("19:38", { estimate: 30, until: review })!;
  assert.equal(short.trimmed, null);
  assert.equal(short.overrun, 23);
  assert.equal(short.free, 7);
  assert.equal(short.warning, `Runs 23${NB}min into Review eigenvalue problems for MAT quiz.`);
});

test("fit: overlapping commitments share the track in two lanes, each start gets a tick", () => {
  const coffee = ev("Coffee with Sam", "15:00", "15:30", "meeting");
  const call = ev("ZamonPrep investor call", "15:15", "16:00", "meeting");
  const fit = fitAt("14:40", { estimate: 15, until: coffee, events: [coffee, call] })!;
  assert.deepEqual(
    commitments(fit.segments).map((c) => [c.title, c.lane]),
    [
      ["Coffee with Sam", 0],
      ["ZamonPrep investor call", 1],
    ],
  );
  assert.deepEqual(
    fit.ticks.filter((t) => t.role === "commitment").map((t) => t.label),
    ["15:00", "15:15"],
  );
  // Back to back, never overlapping: one lane, the full height.
  const lunch = ev("Lunch", "12:00", "12:30", "break");
  const tutorial = ev("MAT 223 tutorial", "12:30", "13:30");
  const apart = fitAt("11:40", { estimate: 15, until: lunch, events: [lunch, tutorial] })!;
  assert.deepEqual(commitments(apart.segments).map((c) => c.lane), [0, 0]);
});

test("fit: a commitment that starts inside the strip is drawn whole", () => {
  // 18:50, Script first YouTube video (a plan block) at 19:00, the ECO 101 class 19:15–20:15.
  const script = ev("Script first YouTube video", "19:00", "19:45", "task");
  const eco = ev("ECO 101 evening lecture", "19:15", "20:15");
  const fit = fitAt("18:50", { estimate: 30, until: script, events: [script, eco] })!;
  const end = new Date(fit.origin.getTime() + fit.span * 60_000);
  assert.ok(end >= new Date(`${DAY}T20:15`), `horizon ${end.toTimeString()} reaches the class's end`);
  const last = commitments(fit.segments).find((c) => c.title === eco.title)!;
  assert.equal(last.to, 85, "19:15–20:15 is not cut");
  assert.equal(last.lane, 1);
});

test("fit: the proposed block is always inside the strip, and no tick shows a time past it", () => {
  // In a 5-hour event: the free window starts at 15:00, past the usual 4-hour cap.
  const conference = ev("Conference", "10:00", "15:00", "event");
  const dinner = ev("Dinner", "17:00", "18:00", "event");
  const window = { start: `${DAY}T15:00`, end: `${DAY}T17:00`, minutes: 120, nextEvent: dinner };
  const fit = fitAt("10:00", { estimate: 60, window, events: [conference, dinner] })!;
  const proposed = fit.segments.find((s) => s.kind === "proposed")!;
  assert.deepEqual([proposed.from, proposed.to], [300, 360]);
  assert.ok(fit.span >= 360 + 15, `span ${fit.span} holds the block and its tail`);
  // A tick past the axis (a hand-made one) is dropped rather than pinned to the right edge.
  const placed = placeTicks({ ...fit, ticks: [...fit.ticks, { role: "commitment", at: fit.span + 30, label: "99:99" }] }, 640);
  assert.ok(!placed.some((t) => t.label === "99:99"));
  assert.ok(placed.some((t) => t.role === "start"), "the waiting block's start keeps its tick");
});
