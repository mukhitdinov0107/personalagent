import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { executeTool, TOOLS } from "../src/lib/ai/tools";
import { SYSTEM_PROMPT } from "../src/lib/ai/orchestrator";
import { db } from "../src/lib/db";
import { scoreTasks } from "../src/lib/priority";
import { saveProfile } from "../src/lib/profile";
import { nextTaskDates } from "../src/lib/recurrence";
import * as repo from "../src/lib/repo";
import { addDays, isoDate } from "../src/lib/time";
import type { Task } from "../src/lib/types";

// Final re-verification, area "gapfill": what was still broken after the two fix waves.

const reset = () => {
  for (const t of ["tasks", "activity", "plans", "focus_sessions"]) db().prepare(`DELETE FROM ${t}`).run();
  db().prepare(`DELETE FROM settings WHERE key IN ('profile', 'day_state')`).run();
};
const at = (y: number, m: number, d: number, h = 10, min = 0) => new Date(y, m - 1, d, h, min);
const day = (offset: number) => isoDate(addDays(new Date(), offset));
const openCopies = (title: string) =>
  db().prepare(`SELECT * FROM tasks WHERE title = ? AND status IN ('todo','in_progress') ORDER BY id`).all(title) as Task[];

/** Runs `fn` with the clock stopped at `when` (only `new Date()` and `Date.now()` move), as the verifier's probe did. */
function atClock<T>(when: Date, fn: () => T): T {
  const Real = Date;
  const fixed = when.getTime();
  class Stopped extends Real {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(fixed);
      else super(...(a as [string | number | Date]));
    }
    static now() {
      return fixed;
    }
  }
  (globalThis as { Date: DateConstructor }).Date = Stopped as unknown as DateConstructor;
  try {
    return fn();
  } finally {
    (globalThis as { Date: DateConstructor }).Date = Real;
  }
}

// ---------- gapfill-1: a late tick never skips an occurrence that is still due ----------

test("gapfill-1: last week's lab ticked at Mon 00:30, on Monday or on Tuesday still leaves this week's", () => {
  const lab = { scheduled_for: "2026-10-05", deadline: "2026-10-09T23:59" };
  const series = { recurrence_anchor: "2026-10-05", recurrence_due_offset: 4, recurrence_slot: "2026-10-05" };
  const cases: [string, Date][] = [
    ["Sun 23:50", at(2026, 10, 11, 23, 50)],
    ["Mon 00:30 (still Sunday's day)", at(2026, 10, 12, 0, 30)],
    ["Mon 10:00, the next Do on day", at(2026, 10, 12, 10)],
    ["Tue 10:00", at(2026, 10, 13, 10)],
    ["Fri 23:00, before this week's deadline", at(2026, 10, 16, 23)],
  ];
  for (const [label, now] of cases) {
    for (const t of [lab, { ...lab, ...series }]) {
      const next = nextTaskDates("weekly", t, now)!;
      assert.deepEqual([next.scheduled_for, next.deadline, next.recurrence_slot], ["2026-10-12", "2026-10-16T23:59", "2026-10-12"], label);
    }
  }
  // Once this week's deadline has passed, next week's: never a copy that is already overdue.
  const after = nextTaskDates("weekly", { ...lab, ...series }, at(2026, 10, 17, 0, 30))!;
  assert.deepEqual([after.scheduled_for, after.deadline], ["2026-10-19", "2026-10-23T23:59"]);
  // A date-only deadline is the end of its day.
  assert.equal(nextTaskDates("weekly", { scheduled_for: "2026-10-05", deadline: "2026-10-09" }, at(2026, 10, 16, 22))!.deadline, "2026-10-16");
  assert.equal(nextTaskDates("weekly", { scheduled_for: "2026-10-05", deadline: "2026-10-09" }, at(2026, 10, 17, 9))!.deadline, "2026-10-23");
  // Three weeks late: this week's, not every missed one and not next week's.
  assert.deepEqual(
    [nextTaskDates("weekly", { ...lab, ...series }, at(2026, 10, 27, 10))!.scheduled_for, nextTaskDates("weekly", { ...lab, ...series }, at(2026, 10, 27, 10))!.deadline],
    ["2026-10-26", "2026-10-30T23:59"],
  );
});

test("gapfill-1: deadline-only and no-deadline series, and the app's day", () => {
  // Deadline-only, ticked a week late at Fri 00:30: the one due tonight, not next week's.
  assert.equal(nextTaskDates("weekly", { scheduled_for: null, deadline: "2026-10-09T23:59" }, at(2026, 10, 16, 0, 30))!.deadline, "2026-10-16T23:59");
  // A daily task for Friday ticked at Sat 00:30 (still Friday's day): Saturday's, not Sunday's.
  assert.equal(nextTaskDates("daily", { scheduled_for: "2026-10-09", deadline: null }, at(2026, 10, 10, 0, 30))!.scheduled_for, "2026-10-10");
  // After the rollover it is Saturday: catching up Friday's makes Sunday's (today's was just done).
  assert.equal(nextTaskDates("daily", { scheduled_for: "2026-10-09", deadline: null }, at(2026, 10, 10, 9))!.scheduled_for, "2026-10-11");
  // The rollover is the profile's: at 03:00 with a 02:00 rollover it is already Saturday.
  const early = { workday_start: "08:00", workday_end: "21:00", day_rollover: "02:00" };
  assert.equal(nextTaskDates("daily", { scheduled_for: "2026-10-09", deadline: null }, at(2026, 10, 10, 3), early)!.scheduled_for, "2026-10-11");
  assert.equal(nextTaskDates("daily", { scheduled_for: "2026-10-09", deadline: null }, at(2026, 10, 10, 1, 30), early)!.scheduled_for, "2026-10-10");
  // Without a deadline, a weekly task ticked late on its next weekday doesn't make a second one today.
  assert.equal(nextTaskDates("weekly", { scheduled_for: "2026-10-05", deadline: null }, at(2026, 10, 12, 10))!.scheduled_for, "2026-10-19");
  // Finishing early still never makes a second copy of the same date.
  assert.equal(
    nextTaskDates("weekly", { scheduled_for: "2026-10-10", deadline: "2026-10-16T23:59", recurrence_anchor: "2026-10-05", recurrence_due_offset: 4, recurrence_slot: "2026-10-12" }, at(2026, 10, 10))!.scheduled_for,
    "2026-10-19",
  );
});

test("gapfill-1 through the repo: the tick's clock and the profile's rollover decide the copy", () => {
  const tick = (now: Date, fields: Record<string, unknown>) => {
    reset();
    return atClock(now, () => {
      const t = repo.createTask({ title: "CCT211 weekly lab", recurrence: "weekly", ...fields });
      repo.updateTask(t.id, { status: "done" });
      return openCopies("CCT211 weekly lab").map((c) => [c.scheduled_for, c.deadline, c.recurrence_slot]);
    });
  };
  const lab = { scheduled_for: "2026-10-05", deadline: "2026-10-09T23:59" };
  const thisWeek = [["2026-10-12", "2026-10-16T23:59", "2026-10-12"]];
  assert.deepEqual(tick(at(2026, 10, 11, 23, 50), lab), thisWeek, "Sun 23:50");
  assert.deepEqual(tick(at(2026, 10, 12, 0, 30), lab), thisWeek, "Mon 00:30");
  assert.deepEqual(tick(at(2026, 10, 12, 10), lab), thisWeek, "Mon 10:00");
  assert.deepEqual(tick(at(2026, 10, 13, 10), lab), thisWeek, "Tue 10:00");
  assert.deepEqual(tick(at(2026, 10, 17, 0, 30), lab), [["2026-10-19", "2026-10-23T23:59", "2026-10-19"]], "Sat 00:30, after this week's deadline");

  const daily = { scheduled_for: "2026-10-09", recurrence: "daily" };
  assert.deepEqual(tick(at(2026, 10, 10, 0, 30), daily).map((c) => c[0]), ["2026-10-10"], "Saturday's is kept at 00:30");
  // The server reads the rollover from the profile.
  reset();
  saveProfile({ workday_start: "08:00", workday_end: "21:00", day_rollover: "00:15" });
  const copies = atClock(at(2026, 10, 10, 0, 30), () => {
    const t = repo.createTask({ title: "CCT211 weekly lab", ...daily });
    repo.updateTask(t.id, { status: "done" });
    return openCopies("CCT211 weekly lab").map((c) => c.scheduled_for);
  });
  assert.deepEqual(copies, ["2026-10-11"], "with a 00:15 rollover, 00:30 is already Saturday");
  reset();
});

test("gapfill-1 through the repo, real clock: a lab ticked on the next Do on day leaves today's", () => {
  reset();
  // Do on a week ago, due four days ago: this week's is today, due in four days.
  const t = repo.createTask({ title: "Weekly lab", recurrence: "weekly", scheduled_for: day(-7), deadline: `${day(-3)}T23:59` });
  repo.updateTask(t.id, { status: "done" });
  assert.deepEqual(
    openCopies("Weekly lab").map((c) => [c.scheduled_for, c.deadline]),
    [[day(0), `${day(4)}T23:59`]],
  );
});

test("gapfill-1: the completion toast says when an occurrence that is already up is due", () => {
  const src = fs.readFileSync("src/components/task/actions.ts", "utf8");
  const body = src.slice(src.indexOf("function nextOneDetail"), src.indexOf("type ToastAction"));
  assert.match(body, /readCache<\{ profile\?: WorkingHours \}>\("\/api\/profile"\)/, "the profile's hours, as the server uses them");
  assert.match(body, /nextTaskDates\(t\.recurrence, t, new Date\(\), profile \? hoursOf\(profile\) : undefined\)/);
  assert.match(body, /`Next one due \$\{dayWord\(next\.deadline\)\}\.`/);
  // What that sentence is for: the next one's Do on day has come, its deadline is ahead.
  const next = nextTaskDates("weekly", { scheduled_for: "2026-10-05", deadline: "2026-10-09T23:59" }, at(2026, 10, 13, 10))!;
  assert.ok(next.scheduled_for! < "2026-10-13" && next.deadline! > "2026-10-13");
});

// ---------- gapfill-3: a break-down leads with its first step ----------

/** The audit's break-down: the model points step 1 at the original and passes no `sequential`. */
function breakDown(opts: { dependent?: boolean; sequential?: boolean } = {}) {
  reset();
  const original = repo.createTask({ title: "CCT211 Project 1 — implement game loop", deadline: `${day(3)}T23:59`, estimate_min: 120, priority: 2 });
  const dependent = opts.dependent ? repo.createTask({ title: "Write project report", depends_on: original.id, estimate_min: 45 }) : null;
  const out = executeTool("break_down_task", {
    id: original.id,
    steps: [
      { title: "Read the Pygame event-loop docs", estimate_min: 20, depends_on: original.id },
      { title: "Code the main loop and event handling", estimate_min: 50 },
      { title: "Add scoring and collisions", estimate_min: 45 },
      { title: "Test, fix and submit", estimate_min: 30 },
    ],
    ...(opts.sequential === undefined ? {} : { sequential: opts.sequential }),
  });
  assert.equal(out.ok, true, JSON.stringify(out.result));
  const steps = (out.result as { steps: { id: number }[] }).steps.map((s) => repo.get<Task>("tasks", s.id)!);
  return { original, dependent, steps };
}

test("gapfill-3: the steps wait on each other by default, so the first one ranks first", () => {
  for (const dependent of [false, true]) {
    const { steps, dependent: dep } = breakDown({ dependent });
    const label = dependent ? "with a dependent on the original" : "without one";
    assert.equal(steps[0].depends_on, null, `${label}: step 1 never waits on the original`);
    for (let i = 1; i < steps.length; i++) assert.equal(steps[i].depends_on, steps[i - 1].id, `${label}: step ${i + 1} waits on step ${i}`);
    if (dep) assert.equal(repo.get<Task>("tasks", dep.id)!.depends_on, steps[3].id, "the dependent waits on the last step");
    const now = new Date();
    for (const availableMin of [120, 35]) {
      const ranked = scoreTasks({ now, availableMin, energy: "medium" });
      const ids = new Set(steps.map((s) => s.id));
      const mine = ranked.filter((r) => ids.has(r.id));
      assert.equal(ranked[0].id, steps[0].id, `${label}, ${availableMin} min free: step 1 leads (${ranked.slice(0, 3).map((r) => `${r.title} ${r.score}`).join(" | ")})`);
      for (const other of mine.slice(1)) assert.ok(mine[0].score > other.score, `${label}: step 1 above “${other.title}”`);
      assert.deepEqual(mine.filter((r) => !r.blocked).map((r) => r.id), [steps[0].id], "step 1 is the only free step");
    }
  }
});

test("gapfill-3: sequential false keeps steps that can go in any order free", () => {
  const { steps } = breakDown({ sequential: false });
  assert.deepEqual(steps.map((s) => s.depends_on), [null, null, null, null]);
  reset();
});

test("gapfill-3: the tool, the Break it down prompt and the system prompt ask for ordered steps", () => {
  const schema = TOOLS.break_down_task.schema as unknown as { shape: { sequential: { description?: string } } };
  assert.match(schema.shape.sequential.description ?? "", /\(default\)/);
  const src = fs.readFileSync("src/components/task/actions.ts", "utf8");
  assert.match(src, /in the order to do them \(sequential, each waiting on the one before\)/);
  assert.match(SYSTEM_PROMPT, /each waits on the one before, so the first is the one to start; pass sequential false only when they can be done in any order\./);
});
