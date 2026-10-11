import "./setup";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { addDays, fitnessDay, foodByDay, weeklyTrend } from "../src/app/fitness/_components/fitness";
import { ProjectRow, type ProjectRowModel } from "../src/app/projects/_components/ProjectRow";
import { TaskMenuItems } from "../src/components/task/TaskMenu";
import { MenuSheet } from "../src/components/ui/Menu";
import { TOOLS } from "../src/lib/ai/tools";
import { db } from "../src/lib/db";
import { fitnessSummary } from "../src/lib/fitness";
import { saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import type { BodyMetric, NutritionLog, Project, ScoredTask } from "../src/lib/types";

// Confirmation pass (audit Oct 10), areas: a closed project's peek offers no Start focus (areas-13),
// and weigh-ins, meals and the server's fitness summary follow the habit day as workouts do (areas-17).

// ---------- areas-13: a closed project's peek is shelved work, never a focus session ----------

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
    next_action: null,
    notes: null,
    created_at: "2026-09-01 10:00:00",
    updated_at: "2026-10-01 10:00:00",
  }) as unknown as Project;

const task = (id: number, title: string, shelved: boolean): ScoredTask =>
  ({
    id,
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
    shelved,
  }) as unknown as ScoredTask;

/** The row with its chevron peek open, as the verifier expanded it: the top task plus two more. */
function expandedRow(status: string): string {
  const closed = status === "done" || status === "archived";
  const open = [task(70, "Script first YouTube video", closed), task(71, "Edit YouTube intro", closed), task(72, "Record voiceover", closed)];
  const model: ProjectRowModel = { project: project(status), goal: null, open, top: open[0], reason: "", health: closed ? null : { tone: "good", label: "On track" }, done7: 0, note: "3 open" };
  return renderToStaticMarkup(createElement(ProjectRow, { model, expanded: true, onToggle: () => {}, onEdit: () => {} }));
}

test("areas-13: an archived project's peek lists what it left open with no Start focus and no Add task", () => {
  for (const status of ["archived", "done"]) {
    const html = expandedRow(status);
    assert.ok(html.includes("Edit YouTube intro") && html.includes("Record voiceover"), `${status}: the peek still lists what was left open`);
    // Before the fix each peek TaskRow carried the hover Play "Start focus" (shots/c13-done-peek-hover-d.png).
    assert.ok(!html.includes("Start focus"), `${status}: no Start focus anywhere in the row or its peek`);
    assert.ok(!html.includes("Add task"), `${status}: no task added to stopped work`);
    // The rest of each peek row stays: Not today and its ⋯ menu.
    assert.ok(html.includes('aria-label="Not today"'), `${status}: the peek rows keep their other actions`);
  }
});

test("areas-13: an active project's peek keeps Start focus on every row and Add task", () => {
  const html = expandedRow("active");
  assert.equal(html.split('aria-label="Start focus"').length - 1, 2, "both peek rows offer Start focus");
  assert.ok(html.includes("Start focus on Script first YouTube video"), "and the row's own Start");
  assert.ok(html.includes("Add task"));
});

test("areas-13: the ⋯ menu (and phone sheet) of a shelved row has no Start focus or Start 10 min; other rows keep both", () => {
  // The items as the phone's action sheet lays them out (the desktop ⋯ renders the same items).
  const items = (startable: boolean) =>
    renderToStaticMarkup(
      createElement(
        MenuSheet,
        { label: "Task actions", onClose: () => {} } as ComponentProps<typeof MenuSheet>,
        createElement(TaskMenuItems, { task: task(71, "Edit YouTube intro", true), actions: {} as never, onPick: () => {}, onOpen: () => {}, startable }),
      ),
    );
  const shelved = items(false);
  const live = items(true);
  assert.ok(live.includes("Start focus") && live.includes("Start 10 min"));
  assert.ok(!shelved.includes("Start focus") && !shelved.includes("Start 10 min"));
  assert.ok(shelved.includes("Schedule") && shelved.includes("Cancel task"), "the rest of the menu stays");
});

// ---------- areas-17: weigh-ins, meals and the summary count by the habit day ----------

const hours = { workday_start: "09:00", workday_end: "22:00", day_rollover: "04:00" };
const reset = () => {
  for (const t of ["workouts", "body_metrics", "nutrition_logs", "habits", "habit_logs", "activity", "tasks", "plans", "events"]) db().prepare(`DELETE FROM ${t}`).run();
  saveProfile(hours);
};
/** Local wall-clock instants around Sat Oct 10 2026. */
const at = (day: number, h: number, m = 0) => new Date(2026, 9, day, h, m);
function atTime<T>(when: Date, fn: () => T): T {
  mock.timers.enable({ apis: ["Date"], now: when.getTime() });
  try {
    return fn();
  } finally {
    mock.timers.reset();
  }
}

test("areas-17: the assistant's weigh-in and meal at 01:30 Sunday are Saturday's, as Fitness dates them", () => {
  reset();
  const night = at(11, 1, 30);
  const [bm, nu] = atTime(night, () => [
    TOOLS.log_body_metrics.run({ weight: 72.9 } as never) as BodyMetric,
    TOOLS.log_nutrition.run({ calories: 600, protein: 40 } as never) as NutritionLog,
  ]);
  const page = fitnessDay(night, hours);
  assert.equal(page, "2026-10-10");
  // Before the fix both were 2026-10-11 while Fitness's Weigh-in and Log meals opened on Sat, Oct 10.
  assert.equal(bm.date, page);
  assert.equal(nu.date, page);
  // A named day is kept, and after the rollover the default is the calendar day again.
  assert.equal((atTime(night, () => TOOLS.log_nutrition.run({ date: "2026-10-09", calories: 300 } as never)) as NutritionLog).date, "2026-10-09");
  assert.equal((atTime(at(11, 10), () => TOOLS.log_body_metrics.run({ weight: 72.8 } as never)) as BodyMetric).date, "2026-10-11");
});

test("areas-17: a weigh-in or meal posted with no day is the habit day's (createEntity), not a NOT NULL failure", () => {
  reset();
  const [bm, nu] = atTime(at(11, 1, 30), () => [
    repo.createEntity("body_metrics", { weight: 73 }) as BodyMetric,
    repo.createEntity("nutrition_logs", { calories: 500, date: "" }) as NutritionLog,
  ]);
  assert.equal(bm.date, "2026-10-10");
  assert.equal(nu.date, "2026-10-10");
  assert.equal((atTime(at(11, 10), () => repo.createEntity("nutrition_logs", { calories: 400 })) as NutritionLog).date, "2026-10-11");
  assert.equal((repo.createEntity("nutrition_logs", { calories: 400, date: "2026-10-08" }) as NutritionLog).date, "2026-10-08", "a given day is kept");
});

test("areas-17: at 01:30 the summary the assistant reads says what Fitness's Nutrition card and status say", () => {
  reset();
  // Sunday a week back (the oldest day of Saturday's 7), Saturday's dinner from Fitness's Log meals,
  // then a 01:30 snack through the assistant.
  repo.insert("nutrition_logs", { date: "2026-10-04", calories: 2000, protein: 100 });
  repo.insert("nutrition_logs", { date: "2026-10-10", calories: 1000, protein: 50 });
  repo.insert("workouts", { date: "2026-10-09", kind: "strength", duration_min: 40 });
  const night = at(11, 1, 30);
  atTime(night, () => {
    TOOLS.log_nutrition.run({ calories: 600, protein: 40 } as never);
    TOOLS.log_workout.run({ kind: "strength", title: "Late lift", duration_min: 45 } as never);
  });
  const summary = atTime(night, () => fitnessSummary());

  // The page's own arithmetic (FitnessPage: foodByDay over the 7 days ending at fitnessDay).
  const t = fitnessDay(night, hours);
  const logs = db().prepare(`SELECT * FROM nutrition_logs`).all() as NutritionLog[];
  const last7 = foodByDay(logs, Array.from({ length: 7 }, (_, i) => addDays(t, i - 6))).filter((d) => d.logs.length);
  const avg = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null);
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  };
  const page = { days: last7.length, avgCalories: avg(last7.map((d) => d.calories)), avgProtein: avg(last7.map((d) => d.protein)) };
  // Before the fix: the snack was Sunday's, so the page left it out ({2 days, 1500 kcal, 75 g}) and the
  // summary counted Oct 5 to Oct 11 ({2 days, 800 kcal, 45 g}). Now both are Oct 4 to Oct 10 with it.
  assert.deepEqual(page, { days: 2, avgCalories: 1800, avgProtein: 95 });
  assert.deepEqual(summary.nutritionWeek, page);
  // The late session is today's, as the page's status line says, not "1 day since".
  assert.equal(summary.lastWorkout?.date, "2026-10-10");
  assert.equal(summary.daysSinceWorkout, 0);
  assert.equal(summary.workoutsThisWeek, 2);
});

test("areas-17: an assistant weigh-in at 01:30 is inside the weight trend's window, not only the KPI", () => {
  reset();
  for (const [date, weight] of [["2026-09-26", 74], ["2026-10-03", 73.6]] as const) repo.insert("body_metrics", { date, weight });
  const night = at(11, 1, 30);
  atTime(night, () => TOOLS.log_body_metrics.run({ weight: 73.1 } as never));
  const weights = (db().prepare(`SELECT date, weight AS value FROM body_metrics ORDER BY date`).all() as { date: string; value: number }[]);
  const t = fitnessDay(night, hours);
  // The KPI is the latest weigh-in; the trend reads only days up to today. Both see 73.1 now.
  assert.equal(weights.at(-1)!.value, 73.1);
  assert.ok(weights.at(-1)!.date <= t, "the weigh-in is not dated past the page's today");
  const trend = weeklyTrend(weights, t)!;
  assert.ok(Math.abs(trend - -0.45) < 0.01, `the trend includes it: ${trend}`);
  assert.equal(atTime(night, () => fitnessSummary()).weightChange30d, -0.9);
});
