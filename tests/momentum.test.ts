import "./setup";
import "./next-als";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import { sqliteNow } from "../src/lib/format";
import { setHabitDone } from "../src/lib/habits";
import { computeMomentum, DEFAULT_GOALS, momentum, stampDay, type Momentum, type MomentumRows } from "../src/lib/momentum";
import * as repo from "../src/lib/repo";
import type { Task } from "../src/lib/types";

// Momentum (GET/POST /api/momentum): the Mac app's streak and daily rings, by the app's day
// (lib/day dayKey, rolling over at 04:00), so a task finished at 01:30 counts for the evening before.

/** Runs a route handler where connection() resolves, as it does inside a real request. */
async function inRequest<T>(fn: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  return workAsyncStorage.run({ forceStatic: true, route: "/test" } as never, fn);
}

const HOURS = { workday_start: "09:00", workday_end: "22:00", day_rollover: "04:00" };
/** A local time; October 2026, so the 12th is a Monday. */
const at = (day: number, h = 12, min = 0, month = 10) => new Date(2026, month - 1, day, h, min);
const NONE: MomentumRows = { focus: [], tasks: [], habits: [], running: null };
const TODAY = { habitsDone: 0, habitsDue: 0, plannedTasks: 0 };
const compute = (now: Date, rows: Partial<MomentumRows>) => computeMomentum(now, HOURS, DEFAULT_GOALS, { ...NONE, ...rows }, TODAY);
const dayOf = (m: Momentum, day: string) => m.days.find((d) => d.day === day);

test("momentum: stored stamps land on the app's day, rolling over at 04:00", () => {
  // SQLite's datetime('now') is UTC "YYYY-MM-DD HH:MM:SS"; focus sessions are ISO instants.
  assert.equal(stampDay(sqliteNow(at(13, 1, 30)), HOURS), "2026-10-12", "01:30 is still the evening before");
  assert.equal(stampDay(sqliteNow(at(13, 3, 59)), HOURS), "2026-10-12");
  assert.equal(stampDay(sqliteNow(at(13, 4, 0)), HOURS), "2026-10-13", "04:00 starts the new day");
  assert.equal(stampDay(at(13, 1, 30).toISOString(), HOURS), "2026-10-12");
  assert.equal(stampDay(at(13, 23, 59).toISOString(), HOURS), "2026-10-13");
  assert.equal(stampDay("not a time", HOURS), null);
  // A later rollover moves the line with it.
  assert.equal(stampDay(sqliteNow(at(13, 4, 30)), { ...HOURS, day_rollover: "05:00" }), "2026-10-12");
});

test("momentum: a completion at 01:30 counts for the day before, and the streak runs to it", () => {
  const m = compute(at(14, 15), {
    tasks: [sqliteNow(at(13, 1, 30))], // Monday night
    focus: [{ at: at(13, 10).toISOString(), minutes: 30 }],
    habits: [{ day: "2026-10-11", count: 2 }],
  });
  assert.equal(m.day, "2026-10-14");
  assert.equal(m.days.length, 84);
  assert.equal(m.days[83].day, "2026-10-14", "the last day is today");
  assert.equal(m.days[0].day, "2026-07-23", "84 days, oldest first");
  assert.deepEqual(dayOf(m, "2026-10-12"), { day: "2026-10-12", focusMin: 0, tasksDone: 1, habitsDone: 0, active: true });
  assert.equal(dayOf(m, "2026-10-13")!.tasksDone, 0);
  assert.equal(dayOf(m, "2026-10-13")!.focusMin, 30);
  assert.equal(dayOf(m, "2026-10-11")!.habitsDone, 2);
  // Today isn't active yet, which doesn't break the streak: it runs Sunday to Tuesday.
  assert.deepEqual(m.streak, { current: 3, best: 3, activeToday: false });
  assert.deepEqual(m.today, { focusMin: 0, tasksDone: 0, habitsDone: 0, habitsDue: 0, plannedTasks: 0 });
});

test("momentum: a day is active with 25 minutes of focus, a task or a habit; a gap ends the streak", () => {
  const less = compute(at(14, 15), { focus: [{ at: at(13, 10).toISOString(), minutes: 24 }] });
  assert.equal(dayOf(less, "2026-10-13")!.active, false, "24 minutes alone is not enough");
  assert.equal(less.streak.current, 0);

  // Five days in September, then Oct 12 and 13: the best run is the older one.
  const tasks = [5, 6, 7, 8, 9].map((d) => sqliteNow(at(d, 12, 0, 9)));
  const m = compute(at(14, 15), { tasks: [...tasks, sqliteNow(at(12)), sqliteNow(at(13)), sqliteNow(at(13, 18))] });
  assert.equal(m.streak.current, 2);
  assert.equal(m.streak.best, 5);
  assert.equal(m.bests.mostTasksInDay, 2);

  // A missed yesterday ends it, whatever came before.
  const gap = compute(at(14, 15), { tasks: [sqliteNow(at(11)), sqliteNow(at(12))] });
  assert.equal(gap.streak.current, 0);
  assert.equal(gap.streak.best, 2);
  // Active today continues it from today.
  const today = compute(at(14, 15), { tasks: [sqliteNow(at(12)), sqliteNow(at(13)), sqliteNow(at(14, 9))] });
  assert.deepEqual(today.streak, { current: 3, best: 3, activeToday: true });
  // At 02:00 Thursday it is still Wednesday: the 01:30 completion is today's.
  const late = compute(at(15, 2), { tasks: [sqliteNow(at(15, 1, 30))] });
  assert.equal(late.day, "2026-10-14");
  assert.equal(late.today.tasksDone, 1);
  assert.equal(late.streak.activeToday, true);
});

test("momentum: the running session counts on today, capped as a stop would cap it", () => {
  const now = at(14, 15);
  const running = (minutesAgo: number, planned: number | null) => ({ started_at: new Date(now.getTime() - minutesAgo * 60_000).toISOString(), planned_min: planned });
  const m = compute(now, { running: running(25.7, 50), tasks: [sqliteNow(at(13))] });
  assert.equal(m.today.focusMin, 25, "whole minutes so far");
  assert.equal(m.streak.activeToday, true, "25 minutes of focus makes today active");
  assert.equal(m.streak.current, 2);
  assert.equal(m.bests.longestSessionMin, 25);
  // A forgotten 25-minute timer counts at most 55 minutes (lib/focus focusCap).
  assert.equal(compute(now, { running: running(600, 25) }).today.focusMin, 55);
  // Started before the rollover, still counted on today.
  assert.equal(compute(now, { running: running(14 * 60, null), focus: [{ at: at(14, 9).toISOString(), minutes: 40 }] }).today.focusMin, 40 + 180);
});

test("momentum: This week runs Monday to Sunday against all of last week, and the bests keep their day", () => {
  const m = compute(at(14, 15), {
    focus: [
      { at: at(5, 10).toISOString(), minutes: 90 }, // last Monday
      { at: at(11, 23).toISOString(), minutes: 60 }, // last Sunday night
      { at: at(12, 2).toISOString(), minutes: 20 }, // 02:00 Monday is still Sunday
      { at: at(12, 10).toISOString(), minutes: 45 },
      { at: at(13, 10).toISOString(), minutes: 90 },
      { at: at(13, 14).toISOString(), minutes: 30 },
    ],
    tasks: [sqliteNow(at(4, 20)), sqliteNow(at(6)), sqliteNow(at(12)), sqliteNow(at(14, 3))], // the 14th at 03:00 is the 13th
  });
  assert.deepEqual(m.week, { focusMin: 45 + 120, tasksDone: 2, activeDays: 2, lastWeekFocusMin: 90 + 80, lastWeekTasksDone: 1 });
  assert.deepEqual(m.bests, { longestSessionMin: 90, bestDayFocusMin: 120, bestDayFocusDay: "2026-10-13", mostTasksInDay: 1 });
});

test("momentum: read from the database, with today's habits and the shell's planned count", () => {
  const now = at(14, 15);
  const task = (title: string, fields: Partial<Task> = {}) => repo.createTask({ title, ...fields }) as Task;
  task("Due today", { deadline: "2026-10-14" });
  task("Planned yesterday", { scheduled_for: "2026-10-13" });
  task("Later", { scheduled_for: "2026-10-20" });
  // Completions logged at their own times (repo.logActivity stores SQLite UTC).
  const done = task("Finished Monday night");
  repo.logActivity({ kind: "task_completed", summary: done.title, task_id: done.id }, sqliteNow(at(13, 1, 30)));
  repo.logActivity({ kind: "task_created", summary: "not a completion" }, sqliteNow(at(13, 10)));
  db()
    .prepare(`INSERT INTO focus_sessions (label, planned_min, started_at, ended_at, minutes, outcome) VALUES (?, ?, ?, ?, ?, ?)`)
    .run("Essay", 50, at(13, 10).toISOString(), at(13, 10, 50).toISOString(), 50, "stopped");
  db().prepare(`INSERT INTO focus_sessions (label, planned_min, started_at) VALUES (?, ?, ?)`).run("Reading", 30, new Date(now.getTime() - 10 * 60_000).toISOString());

  const daily = repo.insert<{ id: number }>("habits", { name: "Read", cadence: "daily" });
  const weekly = repo.insert<{ id: number }>("habits", { name: "Gym", cadence: "weekly", target_per_week: 2 });
  const met = repo.insert<{ id: number }>("habits", { name: "Call home", cadence: "weekly", target_per_week: 1 });
  repo.insert("habits", { name: "Archived", cadence: "daily", active: 0 });
  setHabitDone(weekly.id, "2026-10-14", true); // 1 of 2 this week, done today: due and done
  setHabitDone(met.id, "2026-10-12", true); // met on Monday: not due today
  setHabitDone(daily.id, "2026-10-11", true);

  const m = momentum(now);
  assert.equal(m.day, "2026-10-14");
  assert.deepEqual(m.goals, { focusMin: 120, tasks: 3 });
  assert.deepEqual(m.today, { focusMin: 10, tasksDone: 0, habitsDone: 1, habitsDue: 2, plannedTasks: 2 });
  assert.deepEqual(dayOf(m, "2026-10-12"), { day: "2026-10-12", focusMin: 0, tasksDone: 1, habitsDone: 1, active: true });
  assert.equal(dayOf(m, "2026-10-13")!.focusMin, 50);
  assert.deepEqual(m.streak, { current: 4, best: 4, activeToday: true });

  db().exec(`DELETE FROM focus_sessions; DELETE FROM habit_logs; DELETE FROM habits; DELETE FROM activity; DELETE FROM tasks`);
});

test("momentum: POST sets the daily goals, whole numbers in range, with sentences for anything else", async () => {
  const { GET, POST } = await import("../src/app/api/momentum/route");
  const post = (body: unknown) =>
    POST(new Request("http://127.0.0.1:3100/api/momentum", { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }));

  const got = (await (await inRequest(() => GET())).json()) as Momentum;
  assert.deepEqual(got.goals, { focusMin: 120, tasks: 3 });
  assert.equal(got.days.length, 84);

  for (const [body, pattern] of [
    [{ focus_min: 14 }, /focus goal must be a whole number of minutes from 15 to 720/],
    [{ focus_min: 721 }, /15 to 720/],
    [{ focus_min: 60.5 }, /15 to 720/],
    [{ focus_min: "60" }, /15 to 720/],
    [{ focus_min: null }, /15 to 720/],
    [{ tasks: 0 }, /task goal must be a whole number from 1 to 30/],
    [{ tasks: 31 }, /1 to 30/],
    [{ focus_min: 90, tasks: 99 }, /1 to 30/],
    [{}, /Nothing to change/],
    ["not json", /isn't valid JSON/],
  ] as const) {
    const res = await post(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    const { error } = (await res.json()) as { error: string };
    assert.match(error, pattern);
    assert.match(error, /^[A-Z].*\.$/, "a sentence");
  }
  assert.deepEqual(JSON.parse(repo.getSetting("momentum") ?? "null"), null, "nothing was saved by a refused change");

  const set = await post({ focus_min: 90 });
  assert.equal(set.status, 200);
  assert.deepEqual(((await set.json()) as Momentum).goals, { focusMin: 90, tasks: 3 }, "the other goal keeps its value");
  const both = (await (await post({ tasks: 5, focus_min: 720 })).json()) as Momentum;
  assert.deepEqual(both.goals, { focusMin: 720, tasks: 5 });
  assert.deepEqual(JSON.parse(repo.getSetting("momentum")!), { focus_min: 720, tasks: 5 });

  // A damaged setting reads as the defaults rather than failing.
  repo.setSetting("momentum", "{not json");
  assert.deepEqual(momentum().goals, { focusMin: 120, tasks: 3 });
  repo.setSetting("momentum", JSON.stringify({ focus_min: 5, tasks: 4 }));
  assert.deepEqual(momentum().goals, { focusMin: 120, tasks: 4 });
});
