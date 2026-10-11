import "./setup";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fitnessDay, linkedDay } from "../src/app/fitness/_components/fitness";
import { habitToast, logWorkoutHref } from "../src/app/goals/_components/actions";
import { ReadingForm } from "../src/app/projects/_components/LogReading";
import { isClosedProject } from "../src/app/projects/_components/project";
import { ProjectRow, type ProjectRowModel } from "../src/app/projects/_components/ProjectRow";
import { TOOLS } from "../src/lib/ai/tools";
import { db } from "../src/lib/db";
import { workoutOnToday } from "../src/lib/fitness";
import { habitStatuses } from "../src/lib/habits";
import { saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import type { Project, ScoredTask } from "../src/lib/types";
import { workoutPlannedToday } from "../src/lib/workout";

// Final re-verification (audit Oct 10), area "areas": the Projects Done tab (areas-13), the two
// workout doors (areas-14) and workouts on the habit day (areas-17), plus Log reading's date field.

const reset = () => {
  for (const t of ["tasks", "activity", "goals", "projects", "habits", "habit_logs", "plans", "workouts", "events"]) db().prepare(`DELETE FROM ${t}`).run();
  saveProfile({ workday_start: "09:00", workday_end: "22:00", day_rollover: "04:00" });
};

/** Local wall-clock instants: Sat Oct 10 2026 and the night after it. */
const at = (day: number, h: number, m = 0) => new Date(2026, 9, day, h, m);

/** Runs `fn` with Date (and so habitDay and the tools' defaults) at `when`. */
function atTime<T>(when: Date, fn: () => T): T {
  mock.timers.enable({ apis: ["Date"], now: when.getTime() });
  try {
    return fn();
  } finally {
    mock.timers.reset();
  }
}

/** A health goal with a weekly Gym habit: the habit a logged workout checks off. */
function gymHabit() {
  const goal = repo.insert<{ id: number }>("goals", { title: "Get strong", area: "health", priority: 2, status: "active" });
  const gym = repo.insert<{ id: number }>("habits", { name: "Gym", cadence: "weekly", target_per_week: 3, goal_id: goal.id });
  const read = repo.insert<{ id: number }>("habits", { name: "Read 20 minutes", cadence: "daily", target_per_week: 7 });
  return { goal, gym, read };
}

const gymLogs = (id: number) => (db().prepare(`SELECT date FROM habit_logs WHERE habit_id = ? ORDER BY date`).all(id) as { date: string }[]).map((r) => r.date);

// ---------- areas-13: the Done tab shows a status, not a health, and never offers Start ----------

const project = (status: string, over: Partial<Project> = {}): Project => ({
  id: 7,
  name: "YouTube channel",
  kind: "content",
  description: null,
  status,
  priority: 3,
  goal_id: null,
  current_focus: null,
  next_action: null,
  notes: null,
  created_at: "2026-09-01 10:00:00",
  updated_at: "2026-10-01 10:00:00",
  ...over,
});

const task = (title: string): ScoredTask =>
  ({
    id: 70,
    title,
    status: "todo",
    priority: 3,
    project_id: 7,
    goal_id: null,
    course_id: null,
    assessment_id: null,
    deadline: null,
    scheduled_for: null,
    estimate_min: 30,
    reschedule_count: 0,
    score: 4,
    reasons: [],
    shelved: true,
  }) as unknown as ScoredTask;

function row(p: Project, top: ScoredTask | null, health: ProjectRowModel["health"]): string {
  const model: ProjectRowModel = { project: p, goal: null, open: top ? [top] : [], top, reason: "", health, done7: 1, note: top ? "1 open" : "0 open" };
  return renderToStaticMarkup(createElement(ProjectRow, { model, expanded: false, onToggle: () => {}, onEdit: () => {} }));
}

test("areas-13: an archived project's row says Archived, not On track, and offers no Start on what it left open", () => {
  const top = task("Script first YouTube video");
  // Even handed a computed health (as the list did before), a closed row shows its status.
  const html = row(project("archived"), top, { tone: "good", label: "On track" });
  assert.ok(!html.includes("On track"), "no health for stopped work");
  assert.ok(!html.includes("Start focus on"), "no focus session from the Done tab");
  assert.ok(html.includes(">Archived<"), "the Status column says Archived");
  assert.ok(html.includes("Script first YouTube video"), "what it left open is still named");
  assert.ok(html.includes("Left open: Script first YouTube video"), "the phone line says it was left, not next");
  assert.ok(!html.includes("Next: "), "and never calls it next");
});

test("areas-13: a done project with nothing open says so, without Add next task", () => {
  const html = row(project("done", { next_action: "Film the intro" }), null, null);
  assert.ok(html.includes(">Done<"));
  assert.ok(html.includes("Nothing left open"));
  assert.ok(!html.includes("Add next task") && !html.includes("Turn into task") && !html.includes("No next step"));
});

test("areas-13: an active project's row keeps its health and Start", () => {
  const top = { ...task("Script first YouTube video"), shelved: undefined } as ScoredTask;
  const html = row(project("active"), top, { tone: "good", label: "On track" });
  assert.ok(html.includes("On track"));
  assert.ok(html.includes("Start focus on Script first YouTube video"));
  assert.ok(html.includes("Next: Script first YouTube video"));
  assert.deepEqual(["active", "paused", "done", "archived"].map((status) => isClosedProject({ status })), [false, false, true, true]);
});

// ---------- areas-17: a workout logged at night is the habit day's, at every door ----------

test("areas-17: the assistant's log_workout at 01:30 Sunday is Saturday's, and checks off the Gym Goals shows", () => {
  reset();
  const { gym } = gymHabit();
  const out = atTime(at(11, 1, 30), () => TOOLS.log_workout.run({ kind: "strength", title: "Late lift", duration_min: 45 } as never)) as {
    date: string;
    habits_logged: { name: string }[];
  };
  // Before the fix: date 2026-10-11 and Gym on Sunday, while Goals at 01:30 still shows Saturday.
  assert.equal(out.date, "2026-10-10");
  assert.deepEqual(out.habits_logged.map((h) => h.name), ["Gym"]);
  assert.deepEqual(gymLogs(gym.id), ["2026-10-10"]);
  const night = habitStatuses(at(11, 1, 30)).find((h) => h.id === gym.id)!;
  assert.equal(night.day, "2026-10-10");
  assert.equal(night.doneToday, true, "Goals at 01:30 shows the session it was just told about");
  const morning = habitStatuses(at(11, 10)).find((h) => h.id === gym.id)!;
  assert.equal(morning.doneToday, false, "Sunday morning is not trained yet");
  assert.equal(morning.last7[5], true, "and Saturday keeps it");
  // A day named outright is kept.
  const backfill = atTime(at(11, 1, 30), () => TOOLS.log_workout.run({ kind: "cardio", date: "2026-10-08" } as never)) as { date: string };
  assert.equal(backfill.date, "2026-10-08");
});

test("areas-17: a workout created with no day (the REST door) is the habit day's too", () => {
  reset();
  const { gym } = gymHabit();
  // Before the fix: "NOT NULL constraint failed: workouts.date".
  const night = atTime(at(11, 1, 30), () => repo.createEntity("workouts", { kind: "strength", title: "Late lift" })) as { date: string };
  assert.equal(night.date, "2026-10-10");
  const day = atTime(at(11, 10), () => repo.createEntity("workouts", { kind: "strength", date: "" })) as { date: string };
  assert.equal(day.date, "2026-10-11");
  assert.deepEqual(gymLogs(gym.id), ["2026-10-10", "2026-10-11"]);
});

test("areas-17: Fitness dates a new log by the habit day, following the profile's rollover", () => {
  const hours = { workday_start: "09:00", workday_end: "22:00" };
  assert.equal(fitnessDay(at(11, 1, 30), hours), "2026-10-10", "01:30 Sunday is still Saturday evening");
  assert.equal(fitnessDay(at(11, 4, 30), hours), "2026-10-11");
  assert.equal(fitnessDay(at(11, 1, 30), null), "2026-10-10", "before the profile loads, the default 04:00");
  assert.equal(fitnessDay(at(11, 3), { ...hours, day_rollover: "02:00" }), "2026-10-11", "an earlier rollover");
  assert.equal(fitnessDay(at(10, 15), hours), "2026-10-10");
});

// ---------- areas-14: ticking a training habit offers the workout, and the gap hears it ----------

test("areas-14: the habit list marks the habit a workout checks off as training", () => {
  reset();
  const { gym, read } = gymHabit();
  const list = habitStatuses(at(10, 15));
  assert.equal(list.find((h) => h.id === gym.id)?.training, true);
  assert.equal(list.find((h) => h.id === read.id)?.training, undefined);
});

test("areas-14: ticking Gym offers to log the workout, dated the day it was ticked for", () => {
  const now = at(10, 15);
  const gym = { name: "Gym", day: "2026-10-10", training: true };
  const went: string[] = [];
  const go = (href: string) => void went.push(href);
  const t = habitToast(gym, "2026-10-10", true, now, () => {}, go);
  assert.equal(t.message, "Marked “Gym” done");
  assert.equal(t.options.detail, "Also log the workout?");
  assert.deepEqual(t.options.actions?.map((a) => a.label), ["Undo", "Log workout"]);
  t.options.actions![1].onClick();
  assert.deepEqual(went, ["/fitness?new=workout&date=2026-10-10"]);
  // A backfilled day names itself, and the form opens on that day.
  const back = habitToast(gym, "2026-10-06", true, now, () => {}, go);
  assert.equal(back.message, "Marked “Gym” done for Tue Oct 6");
  assert.equal(logWorkoutHref("2026-10-06"), "/fitness?new=workout&date=2026-10-06");
  // Unmarking, a habit that is not training, or no way to navigate: Undo only.
  for (const quiet of [
    habitToast(gym, "2026-10-10", false, now, () => {}, go),
    habitToast({ name: "Read 20 minutes", day: "2026-10-10" }, "2026-10-10", true, now, () => {}, go),
    habitToast(gym, "2026-10-10", true, now, () => {}),
  ]) {
    assert.deepEqual(quiet.options.actions?.map((a) => a.label), ["Undo"]);
    assert.equal(quiet.options.detail, undefined);
  }
  // Fitness takes the day from the link only when it is a real day up to today.
  assert.equal(linkedDay("2026-10-06", "2026-10-10"), "2026-10-06");
  assert.equal(linkedDay("2026-10-12", "2026-10-10"), undefined);
  assert.equal(linkedDay("tomorrow", "2026-10-10"), undefined);
  assert.equal(linkedDay(null, "2026-10-10"), undefined);
});

test("areas-14: a Gym check-in today quiets the workout gap, on the server and on Today", () => {
  reset();
  const { gym, read } = gymHabit();
  const now = at(10, 15);
  const tick = (id: number) => db().prepare(`INSERT INTO habit_logs (habit_id, date) VALUES (?, '2026-10-10')`).run(id);
  assert.equal(workoutOnToday(now), false);
  tick(read.id);
  assert.equal(workoutOnToday(now), false, "another habit is no workout");
  tick(gym.id);
  // Before the fix: false, so "No workout in 6 days" sat beside the ticked Gym.
  assert.equal(workoutOnToday(now), true);
  const day = { plan: null, events: [], topTasks: [], projects: [], goals: [] };
  assert.equal(workoutPlannedToday({ ...day, habits: habitStatuses(now) }, now), true, "Today's snapshot carries the habits");
  assert.equal(workoutPlannedToday({ ...day, habits: [{ training: true, doneToday: false }] }, now), false);
});

// ---------- Log reading: a date from another year is never clipped ----------

test("Log reading: the date field takes the popover's full width, not a share of a row", () => {
  const html = renderToStaticMarkup(createElement(ReadingForm, { projectId: 1, names: ["users"], latest: {}, defaultName: null, onDone: () => {} }));
  assert.ok(html.includes(">Date<"));
  // Before: Value and Date shared a 2fr/3fr row, 158px for "Tue, Sep 30, 2025" (166px).
  assert.ok(!/grid-cols-\[minmax\(0,\d+fr\)_minmax\(0,\d+fr\)\]/.test(html));
});
