import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { TOOLS } from "../src/lib/ai/tools";
import { analytics } from "../src/lib/analytics";
import { db } from "../src/lib/db";
import { focusCap, resumeSession, startSession, stopSession, undoComplete, undoSwitch } from "../src/lib/focus";
import { detectPatterns, learningBalance } from "../src/lib/patterns";
import { nextOccurrence, nextTaskDates, normalizeRecurrence, offRhythm, recurrenceLabel, validateRecurrence } from "../src/lib/recurrence";
import * as repo from "../src/lib/repo";
import { addDays, isoDate } from "../src/lib/time";
import type { Activity, Project, Task } from "../src/lib/types";

// Oct 10 2026 audit, cluster "recurrence_tasks": recurrence, task lifecycle, deferrals, focus logging, indexes.

const reset = () => {
  for (const t of ["tasks", "activity", "goals", "projects", "focus_sessions", "plans", "workouts", "resources", "habits", "habit_logs"])
    db().prepare(`DELETE FROM ${t}`).run();
};
const at = (y: number, m: number, d: number, h = 10, min = 0) => new Date(y, m - 1, d, h, min);
const day = (offset: number) => isoDate(addDays(new Date(), offset));
const rows = (kind: string, taskId?: number) =>
  (taskId == null
    ? db().prepare(`SELECT * FROM activity WHERE kind = ? ORDER BY id`).all(kind)
    : db().prepare(`SELECT * FROM activity WHERE kind = ? AND task_id = ? ORDER BY id`).all(kind, taskId)) as Activity[];
const openCopies = (title: string) =>
  db().prepare(`SELECT * FROM tasks WHERE title = ? AND status IN ('todo','in_progress') ORDER BY id`).all(title) as Task[];
/** Moves every task's creation a minute back, so an edit now reads as a change (updated_at ≠ created_at). */
const ageTasks = () => db().prepare(`UPDATE tasks SET created_at = datetime('now', '-1 minute'), updated_at = datetime('now', '-1 minute')`).run();
const backdateSession = (id: number, minutes: number) =>
  db().prepare(`UPDATE focus_sessions SET started_at = ? WHERE id = ?`).run(new Date(Date.now() - minutes * 60_000).toISOString(), id);

// ---------- today_tasks-3, gapfill-1, code_correctness-6, code_correctness-7 ----------

test("recurrence: a late completion keeps the weekday, the deadline and the day of the month", () => {
  const sat = at(2026, 10, 10);
  // Weekly reading response, Do on Mon Oct 5, due Fri Oct 9, ticked Saturday: Mon Oct 12 / Fri Oct 16.
  assert.deepEqual(nextTaskDates("weekly", { scheduled_for: "2026-10-05", deadline: "2026-10-09" }, sat), {
    scheduled_for: "2026-10-12",
    deadline: "2026-10-16",
    recurrence_anchor: "2026-10-05",
    recurrence_due_offset: 4,
    recurrence_slot: "2026-10-12",
  });
  // One day late keeps Monday and Friday 23:59.
  const tue = nextTaskDates("weekly", { scheduled_for: "2026-10-05", deadline: "2026-10-09T23:59" }, at(2026, 10, 6, 21))!;
  assert.equal(tue.scheduled_for, "2026-10-12");
  assert.equal(tue.deadline, "2026-10-16T23:59");
  // Deadline-only, ticked 30 minutes after a Friday 23:59 deadline.
  assert.equal(nextTaskDates("weekly", { scheduled_for: null, deadline: "2026-10-09T23:59" }, at(2026, 10, 10, 0, 30))!.deadline, "2026-10-16T23:59");
  assert.equal(nextTaskDates("biweekly", { scheduled_for: null, deadline: "2026-10-09" }, at(2026, 10, 12))!.deadline, "2026-10-23");
  // Interval rules step from the anchor, not from today.
  assert.equal(nextTaskDates("monthly", { scheduled_for: "2026-09-15", deadline: null }, sat)!.scheduled_for, "2026-10-15");
  assert.equal(nextTaskDates("biweekly", { scheduled_for: "2026-10-01", deadline: null }, sat)!.scheduled_for, "2026-10-15");
  assert.equal(nextTaskDates("weekly", { scheduled_for: "2026-10-01", deadline: null }, sat)!.scheduled_for, "2026-10-15", "Thursday stays Thursday");
  // Done early: the next one is a period after the occurrence, not after today.
  assert.equal(nextTaskDates("weekly", { scheduled_for: "2026-10-12", deadline: null }, sat)!.scheduled_for, "2026-10-19");
  // Weekday rules were already right and stay so.
  assert.equal(nextTaskDates("weekly:mon", { scheduled_for: "2026-10-05", deadline: null }, sat)!.scheduled_for, "2026-10-12");

  // Monthly on the 31st: clamps to the month's end and keeps the 31st (31, Feb 28, Mar 31, Apr 30).
  let dates: { scheduled_for: string | null; deadline: string | null; recurrence_anchor?: string | null } = { scheduled_for: "2027-01-31", deadline: null };
  const seen: string[] = [];
  for (let i = 0; i < 3; i++) {
    const done = new Date(`${dates.scheduled_for}T12:00`);
    dates = nextTaskDates("monthly", dates, done)!;
    seen.push(dates.scheduled_for!);
  }
  assert.deepEqual(seen, ["2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.equal(nextTaskDates("monthly", { scheduled_for: "2028-01-31", deadline: null }, at(2028, 1, 31))!.scheduled_for, "2028-02-29");
  // The deadline keeps its distance from the Do on day across the clamp.
  const clamped = nextTaskDates("monthly", { scheduled_for: "2027-02-28", deadline: "2027-03-02", recurrence_anchor: "2027-01-31", recurrence_due_offset: 2 }, at(2027, 2, 28))!;
  assert.equal(clamped.scheduled_for, "2027-03-31");
  assert.equal(clamped.deadline, "2027-04-02");
  // nextOccurrence no longer overflows (Jan 31 + 1 month was Mar 3).
  assert.equal(isoDate(nextOccurrence("monthly", at(2026, 1, 31))!), "2026-02-28");
  assert.equal(isoDate(nextOccurrence("monthly", at(2026, 10, 31))!), "2026-11-30");
});

test("recurrence: a deferred occurrence keeps the series' deadline (Not today, Reschedule to today)", () => {
  const series = { recurrence_anchor: "2026-10-05", recurrence_due_offset: 4 };
  // Do on day moved past its own deadline and the next Monday, finished Tue Oct 13.
  const far = nextTaskDates("weekly", { scheduled_for: "2026-10-13", deadline: "2026-10-09", ...series }, at(2026, 10, 13))!;
  assert.deepEqual([far.scheduled_for, far.deadline], ["2026-10-19", "2026-10-23"]);
  // Overdue dates moved to today (Reschedule › All to today), finished today: back on Mon / Fri.
  const moved = nextTaskDates("weekly", { scheduled_for: "2026-10-10", deadline: "2026-10-10T23:59", ...series }, at(2026, 10, 10))!;
  assert.deepEqual([moved.scheduled_for, moved.deadline], ["2026-10-12", "2026-10-16T23:59"]);
});

test("recurrence through the repo: finishing late spawns on the series' rhythm and carries it", () => {
  reset();
  // Do on 5 days ago, due yesterday, finished today.
  const t = repo.createTask({ title: "CCT211 weekly lab", recurrence: "weekly", scheduled_for: day(-5), deadline: `${day(-1)}T23:59` });
  assert.equal(t.recurrence_anchor, day(-5));
  assert.equal(t.recurrence_due_offset, 4);
  repo.updateTask(t.id, { status: "done" });
  const [copy] = openCopies("CCT211 weekly lab");
  assert.equal(copy.scheduled_for, day(2), "the series' weekday, not today's plus 7");
  assert.equal(copy.deadline, `${day(6)}T23:59`);
  assert.equal(copy.recurrence_anchor, day(-5));
  // Not today on the copy, then finishing it: the next one is still on the rhythm.
  ageTasks();
  repo.deferTask(copy.id, 1, addDays(new Date(), 2));
  repo.updateTask(copy.id, { status: "done" });
  const [next] = openCopies("CCT211 weekly lab");
  assert.equal(next.scheduled_for, day(9));
  assert.equal(next.deadline, `${day(13)}T23:59`);
});

test("recurrence: an occurrence pulled earlier and finished early never makes a second copy of its date", () => {
  const sat = at(2026, 10, 10);
  const series = { recurrence_anchor: "2026-10-05", recurrence_due_offset: 4 };
  // Verifier probe p10: the Mon 12 / Fri 16 copy moved to today (Sat 10) and finished today.
  const pulled = nextTaskDates("weekly", { scheduled_for: "2026-10-10", deadline: "2026-10-16T23:59", ...series, recurrence_slot: "2026-10-12" }, sat)!;
  assert.deepEqual([pulled.scheduled_for, pulled.deadline, pulled.recurrence_slot], ["2026-10-19", "2026-10-23T23:59", "2026-10-19"]);
  // Without a deadline the slot alone says which week it was.
  const plain = nextTaskDates("weekly", { scheduled_for: "2026-10-10", deadline: null, recurrence_anchor: "2026-10-05", recurrence_slot: "2026-10-12" }, sat)!;
  assert.equal(plain.scheduled_for, "2026-10-19");
  // An occurrence from before slots were stored: its deadline points back to its date.
  assert.equal(nextTaskDates("weekly", { scheduled_for: "2026-10-10", deadline: "2026-10-16T23:59", ...series }, sat)!.scheduled_for, "2026-10-19");
  // Deferred past the next date but finished before its new day: the next date is still due.
  const deferred = nextTaskDates("weekly", { scheduled_for: "2026-10-14", deadline: null, recurrence_anchor: "2026-10-05", recurrence_slot: "2026-10-05" }, at(2026, 10, 11))!;
  assert.equal(deferred.scheduled_for, "2026-10-12");

  // Through the repo, as the Inspector and Reschedule move it.
  reset();
  const t = repo.createTask({ title: "Weekly lab", recurrence: "weekly", scheduled_for: day(-5), deadline: `${day(-1)}T23:59` });
  assert.equal(t.recurrence_slot, day(-5));
  repo.updateTask(t.id, { status: "done" });
  const [copy] = openCopies("Weekly lab");
  assert.deepEqual([copy.scheduled_for, copy.recurrence_slot], [day(2), day(2)]);
  ageTasks();
  repo.updateTask(copy.id, { scheduled_for: day(0) });
  assert.equal(repo.get<Task>("tasks", copy.id)!.recurrence_slot, day(2), "moving it keeps the date it stands for");
  repo.updateTask(copy.id, { status: "done" });
  const open = openCopies("Weekly lab");
  assert.deepEqual(
    open.map((x) => [x.scheduled_for, x.deadline]),
    [[day(9), `${day(13)}T23:59`]],
    "next week's, not a second copy of this week's",
  );
});

test("Repeat from here: a moved occurrence stays a one-off until the person moves the series", async () => {
  const { POST: action } = await import("../src/app/api/tasks/[id]/action/route");
  const post = (id: number, body: unknown) =>
    action(new Request(`http://x/api/tasks/${id}/action`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: String(id) }) });
  reset();
  // Verifier probe p8: a weekly task moved in the Inspector to today and done: still on its weekday.
  const t = repo.createTask({ title: "Gym", recurrence: "weekly", scheduled_for: day(-5) });
  assert.equal(offRhythm("weekly", t), false);
  ageTasks();
  const moved = repo.updateTask(t.id, { scheduled_for: day(0) })!;
  assert.equal(offRhythm("weekly", moved), true, "the client offers Repeat from here");
  repo.updateTask(t.id, { status: "done" });
  assert.deepEqual(openCopies("Gym").map((x) => x.scheduled_for), [day(2)]);

  // Moving the series: the same move, then Repeat from here.
  reset();
  const u = repo.createTask({ title: "Gym", recurrence: "weekly", scheduled_for: day(-5), deadline: day(-3) });
  ageTasks();
  repo.updateTask(u.id, { scheduled_for: day(0), deadline: day(1) });
  const res = await post(u.id, { action: "repeat_from_here" });
  assert.equal(res.status, 200);
  const restarted = (await res.json()) as Task;
  assert.deepEqual([restarted.recurrence_anchor, restarted.recurrence_slot, restarted.recurrence_due_offset], [day(0), day(0), 1]);
  assert.equal(offRhythm("weekly", restarted), false);
  assert.equal(restarted.reschedule_count, 1, "the move itself still counted once; restarting adds nothing");
  repo.updateTask(u.id, { status: "done" });
  assert.deepEqual(openCopies("Gym").map((x) => [x.scheduled_for, x.deadline]), [[day(7), day(8)]], "the new weekday and deadline distance");

  // Weekday rules and moves that stay on the rhythm need no offer.
  assert.equal(offRhythm("weekly:mon", { scheduled_for: "2026-10-12", deadline: null, recurrence_anchor: "2026-10-05" }), false);
  assert.equal(offRhythm("weekly:mon", { scheduled_for: "2026-10-13", deadline: null, recurrence_anchor: "2026-10-05" }), true);
  assert.equal(offRhythm("weekly", { scheduled_for: "2026-10-12", deadline: "2026-10-16", recurrence_anchor: "2026-10-05", recurrence_due_offset: 4 }), false);
  assert.equal(offRhythm("weekly", { scheduled_for: "2026-10-12", deadline: "2026-10-17", recurrence_anchor: "2026-10-05", recurrence_due_offset: 4 }), true);
});

// ---------- code_correctness-8 ----------

test("repeat rules: natural forms are stored canonically, unknown ones are refused", () => {
  const cases: [string, string | null][] = [
    ["every monday", "weekly:mon"],
    ["Weekly on Monday", "weekly:mon"],
    ["weekly on mon, wed", "weekly:mon,wed"],
    ["mon,wed,fri", "weekly:mon,wed,fri"],
    ["every 2 weeks", "biweekly"],
    ["every other monday", "biweekly:mon"],
    ["every weekday", "weekdays"],
    ["Mon-Fri", "weekdays"],
    ["yearly", "yearly"],
    ["annually", "yearly"],
    ["every 3 days", "every 3 days"],
    ["FREQ=WEEKLY;BYDAY=MO", "weekly:mon"],
    ["weekly:mon,wed", "weekly:mon,wed"],
    ["whenever", null],
    ["every day except sunday", null],
    ["monthly on the 15th", null],
    ["every constructor", null],
  ];
  for (const [input, rule] of cases) assert.equal(normalizeRecurrence(input), rule, input);
  assert.deepEqual(validateRecurrence("never"), { rule: null });
  assert.ok("error" in validateRecurrence("whenever"));
  assert.equal(recurrenceLabel("weekly:mon,wed"), "Every Mon, Wed");
  assert.equal(recurrenceLabel("biweekly:tue"), "Every 2 weeks on Tue");
  assert.equal(recurrenceLabel("every 3 days"), "Every 3 days");

  // The assistant's tool schema normalises or refuses, with the accepted forms in the error.
  const ok = TOOLS.create_task.schema.safeParse({ title: "Plan the week", recurrence: "every monday" });
  assert.ok(ok.success);
  assert.equal((ok.data as { recurrence: string }).recurrence, "weekly:mon");
  const bad = TOOLS.create_task.schema.safeParse({ title: "Plan the week", recurrence: "whenever" });
  assert.ok(!bad.success);
  assert.match(bad.error.issues[0].message, /weekly:mon,wed/);

  // The repo stores the canonical form and refuses what it can't read (the REST API answers 400).
  reset();
  assert.equal(repo.createTask({ title: "Plan", recurrence: "every 2 weeks" }).recurrence, "biweekly");
  assert.throws(() => repo.createTask({ title: "Plan", recurrence: "whenever" }), /repeat rule/);
  // A rule stored before rules were checked still repeats.
  const legacy = repo.createTask({ title: "Plan the week", scheduled_for: day(0) });
  db().prepare(`UPDATE tasks SET recurrence = 'every monday' WHERE id = ?`).run(legacy.id);
  repo.updateTask(legacy.id, { status: "done" });
  assert.equal(openCopies("Plan the week").length, 1, "'every monday' spawns its next occurrence");
});

// ---------- today_tasks-5, gapfill-2 ----------

test("reopening a finished repeating task takes its untouched copy back; finishing again never doubles", () => {
  reset();
  const t = repo.createTask({ title: "Weekly reading response", recurrence: "weekly", scheduled_for: day(0) });
  repo.updateTask(t.id, { status: "done" });
  const [copy] = openCopies("Weekly reading response").filter((x) => x.id !== t.id);
  assert.ok(copy);
  // Logbook › Reopen (the reopen action is updateTask too).
  repo.updateTask(t.id, { status: "todo", completed_at: null });
  assert.equal(repo.get("tasks", copy.id), undefined, "the untouched copy is gone");
  assert.equal(rows("task_created", copy.id).length, 0, "with its created entry");
  repo.updateTask(t.id, { status: "done" });
  assert.equal(openCopies("Weekly reading response").length, 1, "one next occurrence, not two");

  // Undo of the reopen (completion put back at its time) makes the copy again, once.
  const done = repo.get<Task>("tasks", t.id)!;
  repo.updateTask(t.id, { status: "todo", completed_at: null });
  assert.equal(openCopies("Weekly reading response").length, 1, "only the reopened one");
  repo.updateTask(t.id, { status: "done", completed_at: done.completed_at });
  assert.equal(openCopies("Weekly reading response").length, 1, "its copy is back");

  // A copy the person already changed stays; finishing the original again adds nothing.
  ageTasks();
  const [kept] = openCopies("Weekly reading response");
  repo.updateTask(kept.id, { priority: 1 });
  repo.updateTask(t.id, { status: "todo", completed_at: null });
  assert.ok(repo.get("tasks", kept.id), "a touched copy is kept");
  repo.updateTask(t.id, { status: "done" });
  assert.deepEqual(
    openCopies("Weekly reading response").map((x) => x.id),
    [kept.id],
    "no second copy while the first still exists",
  );

  // A copy spawned before copies were linked to their completion is still found and taken back.
  reset();
  const old = repo.createTask({ title: "Lab", recurrence: "weekly", scheduled_for: day(0) });
  db().prepare(`UPDATE tasks SET status = 'done', completed_at = ? WHERE id = ?`).run(new Date().toISOString(), old.id);
  const legacy = repo.insert<Task>("tasks", { title: "Lab", recurrence: "weekly", scheduled_for: day(7) });
  repo.updateTask(old.id, { status: "todo", completed_at: null });
  assert.equal(repo.get("tasks", legacy.id), undefined);
});

test("cancelling a finished repeating task keeps the series going", () => {
  reset();
  // Verifier probe p9: Inspector status Cancelled on a finished occurrence.
  const t = repo.createTask({ title: "Gym", recurrence: "weekly", scheduled_for: day(0) });
  repo.updateTask(t.id, { status: "done" });
  const [copy] = openCopies("Gym");
  repo.updateTask(t.id, { status: "cancelled" });
  assert.deepEqual(openCopies("Gym").map((x) => x.id), [copy.id], "the next occurrence stays");
  assert.equal(rows("task_completed", t.id).length, 0, "a cancelled task is not a completion");
  // Done again later: still one next occurrence.
  repo.updateTask(t.id, { status: "done" });
  assert.deepEqual(openCopies("Gym").map((x) => x.id), [copy.id]);

  // The assistant's update_task does the same.
  reset();
  const a = repo.createTask({ title: "Run", recurrence: "weekly", scheduled_for: day(0) });
  repo.updateTask(a.id, { status: "done" });
  TOOLS.update_task.run({ id: a.id, status: "cancelled" });
  assert.equal(openCopies("Run").length, 1);
});

test("focus Undo of Done removes exactly the copy that completion created", () => {
  reset();
  const t = repo.createTask({ title: "Gym", recurrence: "weekly", scheduled_for: day(0), estimate_min: 60 });
  const s = startSession({ task_id: t.id, planned_min: 60 });
  backdateSession(s.id, 50);
  stopSession({ complete: true });
  const [copy] = openCopies("Gym").filter((x) => x.id !== t.id);
  const undone = undoComplete(s.id);
  assert.ok(!("error" in undone));
  assert.equal(undone.removed, copy.id);
  assert.equal(repo.get("tasks", copy.id), undefined);
});

// ---------- today_tasks-4 ----------

test("Not today never pulls a later task forward or counts it as a deferral", () => {
  reset();
  const later = repo.createTask({ title: "Meet Dilnoza", scheduled_for: day(200) });
  const tomorrow = repo.createTask({ title: "Email TA", scheduled_for: day(1) });
  for (const t of [later, tomorrow]) {
    repo.deferTask(t.id, 1);
    const after = repo.get<Task>("tasks", t.id)!;
    assert.equal(after.scheduled_for, t.scheduled_for, `${t.title} keeps its day`);
    assert.equal(after.reschedule_count, 0);
    assert.equal(rows("task_deferred", t.id).length, 0);
  }
  // Today's and overdue tasks still move to tomorrow, as a deferral.
  const todays = repo.createTask({ title: "Read ch 5", scheduled_for: day(0) });
  const overdue = repo.createTask({ title: "Lab report", scheduled_for: day(-2) });
  for (const t of [todays, overdue]) {
    const after = repo.deferTask(t.id, 1)!;
    assert.equal(after.scheduled_for, day(1));
    assert.equal(after.reschedule_count, 1);
  }
});

// ---------- today_tasks-8 ----------

test("Undo of Not today puts the task back in its plan slot", () => {
  reset();
  const today = day(0);
  const a = repo.createTask({ title: "Start startup validation", scheduled_for: today });
  const b = repo.createTask({ title: "Email TA", scheduled_for: today });
  repo.savePlan(today, [
    { start: "09:00", end: "09:20", title: "Start startup validation", kind: "task", task_id: a.id },
    { start: "09:20", end: "09:35", title: "Email TA", kind: "task", task_id: b.id },
    { start: "12:00", end: "13:00", title: "Lunch", kind: "break" },
  ]);
  const before = repo.get<Task>("tasks", b.id)!;
  repo.deferTask(b.id, 1);
  assert.deepEqual(repo.getPlan(today)!.blocks.map((x) => x.title), ["Start startup validation", "Lunch"]);
  assert.ok(!("held_blocks" in repo.getPlan(today)!), "held blocks stay server-side");
  // The Undo toast PATCHes the old day and count back (actions.ts defer).
  repo.updateTask(b.id, { scheduled_for: before.scheduled_for, reschedule_count: before.reschedule_count });
  const plan = repo.getPlan(today)!;
  assert.deepEqual(plan.blocks.map((x) => `${x.start} ${x.title}`), ["09:00 Start startup validation", "09:20 Email TA", "12:00 Lunch"]);
  assert.equal(repo.get<Task>("tasks", b.id)!.reschedule_count, 0);
  assert.equal(rows("task_deferred", b.id).length, 0);

  // A new plan made in between replaces the old slots: nothing stale comes back.
  repo.deferTask(a.id, 1);
  repo.savePlan(today, [{ start: "10:00", end: "11:00", title: "Lunch early", kind: "break" }]);
  repo.updateTask(a.id, { scheduled_for: today, reschedule_count: 0 });
  assert.deepEqual(repo.getPlan(today)!.blocks.map((x) => x.title), ["Lunch early"]);
});

// ---------- code_correctness-14, gapfill-6 ----------

test("deferrals compare days: giving a due day a time is not a deferral", () => {
  reset();
  const t = repo.createTask({ title: "Essay", deadline: "2026-10-15" });
  repo.updateTask(t.id, { deadline: "2026-10-15T17:00" });
  const u = repo.createTask({ title: "Quiz", deadline: "2026-10-20" });
  repo.updateTask(u.id, { deadline: "2026-10-20T09:00" });
  for (const x of [t, u]) {
    assert.equal(repo.get<Task>("tasks", x.id)!.reschedule_count, 0, x.title);
    assert.equal(rows("task_deferred", x.id).length, 0);
  }
  repo.updateTask(t.id, { deadline: "2026-10-16T09:00" });
  assert.equal(repo.get<Task>("tasks", t.id)!.reschedule_count, 1, "a later day is one");
});

test("the assistant's planned moves are not counted as procrastination", () => {
  reset();
  const gym = repo.createTask({ title: "Gym, upper body", scheduled_for: day(0) });
  TOOLS.update_task.run({ id: gym.id, scheduled_for: day(2) });
  const moved = repo.get<Task>("tasks", gym.id)!;
  assert.equal(moved.scheduled_for, day(2));
  assert.equal(moved.reschedule_count, 0);
  assert.equal(rows("task_deferred", gym.id).length, 0);
  assert.equal(rows("task_rescheduled", gym.id).length, 1, "logged as a planned move");
  // The person's own move, and the explicit defer tool, still count.
  repo.updateTask(gym.id, { scheduled_for: day(3) });
  TOOLS.defer_task.run({ id: gym.id, days: 5 });
  assert.equal(repo.get<Task>("tasks", gym.id)!.reschedule_count, 2);
});

// ---------- code_correctness-12, code_correctness-22, today_tasks-15 ----------

test("a forgotten focus timer is capped and marked; normal sessions count in full", () => {
  reset();
  assert.equal(focusCap(25), 55);
  assert.equal(focusCap(60), 120);
  assert.equal(focusCap(120), 180);
  assert.equal(focusCap(240), 270, "a long plan is never cut below itself");
  assert.equal(focusCap(null), 180);
  const t = repo.createTask({ title: "Study CSC, chapter 5", estimate_min: 30 });
  const s = startSession({ task_id: t.id, planned_min: 25 });
  backdateSession(s.id, 14 * 60);
  const ended = stopSession({ complete: true })!;
  assert.equal(ended.minutes, 55);
  assert.equal(ended.capped_from, 840);
  const done = repo.list<Task>("tasks", "id = ?", [t.id])[0];
  assert.equal(done.minutes_spent, 55);
  const a = analytics(30);
  assert.equal(a.totals.minutes, 55);
  assert.ok(a.estimateRatio! < 2, `estimate ratio ${a.estimateRatio}`);

  // A label-only session left running 9 h on End session: 3 h at most.
  const free = startSession({ label: "Reading" });
  backdateSession(free.id, 9 * 60);
  assert.equal(stopSession({ complete: false })!.minutes, 180);
  // A 40-minute session over a 25-minute plan is real work: counted in full.
  const over = startSession({ label: "Deep work", planned_min: 25 });
  backdateSession(over.id, 40);
  const real = stopSession({ complete: false })!;
  assert.equal(real.minutes, 40);
  assert.equal(real.capped_from, null);
});

test("Undo of End session takes back exactly that session's log", () => {
  reset();
  const a = startSession({ label: "Session A", planned_min: 25 });
  backdateSession(a.id, 25);
  stopSession({ complete: false });
  const b = startSession({ label: "Session B", planned_min: 25 });
  backdateSession(b.id, 25);
  stopSession({ complete: false });
  const logs = rows("time_logged");
  assert.deepEqual(logs.map((r) => [r.ref_id, r.minutes]), [[a.id, 25], [b.id, 25]]);
  const resumed = resumeSession(a.id);
  assert.ok(!("error" in resumed));
  assert.deepEqual(rows("time_logged").map((r) => r.ref_id), [b.id], "B's log stays");
  stopSession({ complete: false });
  assert.deepEqual(rows("time_logged").map((r) => r.ref_id).sort(), [a.id, b.id].sort(), "each session logged once");
});

test("tracked time is measured or reported time: no estimates, no 1-minute floors", () => {
  reset();
  const t = repo.createTask({ title: "Study CSC, chapter 5", estimate_min: 50 });
  repo.updateTask(t.id, { status: "done" });
  const [completed] = rows("task_completed", t.id);
  assert.equal(completed.minutes, null);
  assert.equal(completed.estimate_min, 50, "the estimate is kept, labelled as one");
  assert.equal(repo.list<Task>("tasks", "id = ?", [t.id])[0].minutes_spent, null);
  assert.equal(analytics(7).totals.minutes, 0, "Review's tracked time leaves estimates out");
  // Reported time counts.
  const told = repo.createTask({ title: "Email TA", estimate_min: 15 });
  repo.updateTask(told.id, { status: "done", minutes_spent: 40 });
  assert.equal(rows("task_completed", told.id)[0].minutes, 40);
  // A session of a few seconds logs nothing.
  const blip = startSession({ label: "Oops" });
  const ended = stopSession({ complete: false })!;
  assert.equal(ended.minutes, 0);
  assert.equal(rows("time_logged").length, 0);
  assert.equal(blip.stopped, null);
  // Switching focus ends the running session and says what it logged.
  const first = startSession({ label: "First" });
  backdateSession(first.id, 20);
  const second = startSession({ label: "Second" });
  assert.equal(second.stopped?.id, first.id);
  assert.equal(second.stopped?.minutes, 20);
});

test("Undo of a focus switch goes back to the session it ended, as if the switch never happened", async () => {
  const { POST: focus } = await import("../src/app/api/focus/route");
  const post = (body: unknown) => focus(new Request("http://x/api/focus", { method: "POST", body: JSON.stringify(body) }));
  reset();
  const a = repo.createTask({ title: "Read chapter 5", estimate_min: 50 });
  const b = repo.createTask({ title: "Email TA", estimate_min: 10 });
  const first = startSession({ task_id: a.id });
  backdateSession(first.id, 20);
  const sessionCount = (id: number) => (db().prepare(`SELECT COUNT(*) AS n FROM focus_sessions WHERE id = ?`).get(id) as { n: number }).n;
  const startOf = (id: number) => (db().prepare(`SELECT started_at FROM focus_sessions WHERE id = ?`).get(id) as { started_at: string }).started_at;
  const firstStart = startOf(first.id);
  const res = await post({ action: "start", task_id: b.id });
  const second = (await res.json()) as { id: number; stopped: { id: number; minutes: number } };
  assert.deepEqual([second.stopped.id, second.stopped.minutes], [first.id, 20]);
  assert.equal(repo.get<Task>("tasks", b.id)!.status, "in_progress");
  assert.equal(rows("time_logged").length, 1);

  const undone = await post({ action: "undo_switch", id: second.id, resume: second.stopped.id });
  assert.equal(undone.status, 200);
  const running = (await undone.json()) as { id: number; started_at: string };
  assert.equal(running.id, first.id, "the first session runs again");
  assert.equal(running.started_at, firstStart, "from its original start");
  assert.equal(rows("time_logged").length, 0, "its 20 minutes are taken back");
  assert.equal(sessionCount(second.id), 0, "the new session is gone");
  const back = repo.get<Task>("tasks", b.id)!;
  assert.deepEqual([back.status, back.started_at], ["todo", null], "the switch never began “Email TA”");
  assert.equal(repo.get<Task>("tasks", a.id)!.status, "in_progress");

  // A task already in progress stays so; a new session that already ended can't be taken back.
  const c = startSession({ task_id: b.id });
  assert.equal(c.stopped?.id, first.id);
  stopSession({ complete: false });
  const gone = await post({ action: "undo_switch", id: c.id, resume: first.id });
  assert.equal(gone.status, 409);
  db().prepare(`UPDATE tasks SET started_at = ? WHERE id = ?`).run(new Date(Date.now() - 60_000).toISOString(), b.id); // began a minute ago
  const d = startSession({ task_id: a.id });
  const e = startSession({ task_id: b.id });
  assert.ok(!("error" in undoSwitch(e.id, d.id)));
  assert.equal(repo.get<Task>("tasks", b.id)!.status, "in_progress", "it was in progress before this switch");
  assert.equal((await post({ action: "undo_switch", id: "x" })).status, 400);
});

// ---------- areas-3, areas-7 ----------

test("learning balance: focus on a build task is building; pure consumption is flagged", () => {
  reset();
  const p = repo.insert<Project>("projects", { name: "AI Engineering", kind: "learning" });
  const build = repo.createTask({ title: "Build inference endpoint on vLLM", project_id: p.id, estimate_min: 90 });
  for (const minutes of [70, 75]) {
    const s = startSession({ task_id: build.id, planned_min: 90 });
    backdateSession(s.id, minutes);
    stopSession({ complete: false });
  }
  let b = learningBalance(14);
  assert.deepEqual(b, { building: 145, consuming: 0, resources_done: 0, tasks_done: 0 });
  assert.ok(!detectPatterns(14).some((s) => s.kind === "passive_learning"), "a build in progress is not passive");
  repo.updateTask(build.id, { status: "done" });
  b = learningBalance(14);
  assert.equal(b.building, 145, "the completion doesn't count the focus time twice");
  assert.equal(b.tasks_done, 1);

  // Courses and reading with nothing built.
  reset();
  const q = repo.insert<Project>("projects", { name: "AI Engineering", kind: "learning" });
  repo.logActivity({ kind: "time_logged", summary: "Fast.ai lecture 3", project_id: q.id, minutes: 200 });
  b = learningBalance(14);
  assert.deepEqual(b, { building: 0, consuming: 200, resources_done: 0, tasks_done: 0 });
  const flag = detectPatterns(14).find((s) => s.kind === "passive_learning");
  assert.ok(flag);
  assert.match(flag.title, /^3\sh\s20\smin of learning, nothing built$/); // fmtDuration keeps its spaces non-breaking
});

test("a resource finished, undone and finished again counts once; deleting it takes it back", () => {
  reset();
  const r = repo.createEntity("resources", { title: "vLLM documentation, Quickstart", kind: "docs", status: "active" }) as { id: number };
  repo.updateEntity("resources", r.id, { status: "done" });
  repo.updateEntity("resources", r.id, { status: "active" }); // the toast's Undo
  repo.updateEntity("resources", r.id, { status: "done" });
  assert.equal(rows("resource_done").length, 1);
  assert.equal(learningBalance(14).resources_done, 1);
  repo.remove("resources", r.id);
  assert.equal(rows("resource_done").length, 0);
});

// ---------- areas-4 ----------

test("workout minutes in Review follow the workout's date, edits and deletes", () => {
  reset();
  const old = repo.createEntity("workouts", { date: day(-20), kind: "cardio", title: "Backfilled long run", duration_min: 45 }) as { id: number };
  const [entry] = rows("workout");
  assert.equal(isoDate(new Date(entry.created_at.replace(" ", "T") + "Z")), day(-20), "logged on the workout's own day");
  assert.equal(analytics(7).totals.minutes, 0, "not in this week");
  assert.equal(analytics(30).totals.minutes, 45);
  repo.updateEntity("workouts", old.id, { duration_min: 90 });
  assert.equal(analytics(30).totals.minutes, 90, "an edit changes the minutes");
  repo.remove("workouts", old.id);
  assert.equal(analytics(30).totals.minutes, 0, "a delete (or Undo of a create) takes them back");
  assert.equal(analytics(30).totals.workouts, 0);
  repo.createEntity("workouts", { date: day(0), kind: "strength", title: "Legs", duration_min: 50 });
  assert.equal(analytics(7).totals.minutes, 50);
});

// ---------- code_correctness-11, performance-2 ----------

test("indexes: finished-task minutes and Review's queries use an index, not a scan", () => {
  const names = (db().prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`).all() as { name: string }[]).map((r) => r.name);
  for (const n of ["idx_focus_task", "idx_activity_task", "idx_activity_kind_created", "idx_activity_ref"]) assert.ok(names.includes(n), n);
  const plan = (sql: string) => (db().prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join("\n");
  const minutes = plan(`SELECT *, CASE WHEN status = 'done' THEN COALESCE(
      (SELECT NULLIF(SUM(f.minutes), 0) FROM focus_sessions f WHERE f.task_id = tasks.id),
      (SELECT a.minutes FROM activity a WHERE a.task_id = tasks.id AND a.kind = 'task_completed' ORDER BY a.id DESC LIMIT 1)
    ) END AS minutes_spent FROM tasks WHERE status = 'done'`);
  assert.doesNotMatch(minutes, /SCAN f\b/);
  assert.doesNotMatch(minutes, /SCAN a\b/);
  assert.match(minutes, /idx_focus_task/);
  assert.match(minutes, /idx_activity_task/);
  assert.match(plan(`SELECT COUNT(*) FROM activity WHERE kind = 'plan' AND created_at >= datetime('now', '-7 days')`), /idx_activity_kind_created/);
});
