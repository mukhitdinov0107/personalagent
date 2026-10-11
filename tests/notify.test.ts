import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import { habitDay } from "../src/lib/habits";
import { addNotification, expireNotifications, listNotifications, runNotificationRules } from "../src/lib/notify";
import { saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { addDays, isoDate, isoDateTime } from "../src/lib/time";

// Inbox nudges: their copy (§6), and that a nudge whose condition no longer holds is dismissed
// before anyone can act on it. Nudges are stamped with the real clock, so "now" is 11:00 on the day
// that clock belongs to (lib/day dayKey): before the 04:00 rollover, the evening before, whose
// same-day nudges a 00:30 stamp still belongs to.
saveProfile({ workday_start: "07:00", workday_end: "23:00" });
const [y, m, d] = habitDay().split("-").map(Number);
const now = new Date(y, m - 1, d, 11);
const today = isoDate(now);
const monday = isoDate(addDays(now, -((now.getDay() + 6) % 7)));
const live = () => listNotifications(50);
const byKey = (key: string) => live().find((n) => n.key === key);

test("nudges: exam and fitness copy states facts, and an exam without prep opens its course", () => {
  repo.insert("workouts", { date: isoDate(addDays(now, -6)), kind: "strength" });
  const course = repo.insert<{ id: number }>("courses", { name: "Linear Algebra", code: "MAT 223" });
  repo.insert("assessments", { course_id: course.id, title: "Quiz 3", kind: "quiz", due_at: isoDate(addDays(now, 2)) });
  runNotificationRules(now);

  const exam = live().find((n) => n.kind === "exam");
  assert.equal(exam?.title, "Your MAT 223 quiz is 2 days away");
  assert.equal(exam?.body, "No prep started for “Quiz 3” yet.", "no question the row can't answer");
  // Its action opens the course, where Plan prep is, instead of spending an assistant run (assistant-9).
  assert.equal(exam?.url, `/university?panel=course:${course.id}`);
  assert.equal(exam?.meta?.ask, undefined);

  const gym = byKey(`gym:${today}`);
  assert.equal(gym?.title, "No workout in 6 days");
  assert.equal(gym?.body, "Today is light. A 45 min workout fits.");
  db().prepare(`DELETE FROM notifications`).run();
});

test("nudges: one whose condition no longer holds is dismissed", () => {
  const done = repo.insert<{ id: number }>("tasks", { title: "Start startup validation", status: "done", reschedule_count: 4 });
  const open = repo.insert<{ id: number }>("tasks", { title: "Write the pricing experiment", reschedule_count: 4 });
  const due = repo.insert<{ id: number }>("tasks", { title: "Email Prof. Lee", deadline: isoDate(addDays(now, 1)) });
  addNotification({ key: `avoid:${done.id}:4`, kind: "avoidance", title: "Deferred 4 times", task_id: done.id });
  addNotification({ key: `avoid:${open.id}:4`, kind: "avoidance", title: "Deferred 4 times", task_id: open.id });
  addNotification({ key: `due:${due.id}:${today}`, kind: "deadline", title: "Due tomorrow", task_id: due.id });
  addNotification({ key: "free:ended", kind: "free_window", title: "You have 1 h free", task_id: open.id, expires_at: isoDateTime(addDays(now, -1)) });
  addNotification({ key: "free:ahead", kind: "free_window", title: "You have 1 h free", task_id: open.id, expires_at: `${today}T23:59` });
  addNotification({ key: "pattern:task_hoarding:2020-01-06", kind: "pattern", title: "12 tasks added, 1 done" });
  addNotification({ key: `gym:${today}`, kind: "fitness", title: "No workout in 6 days" });

  expireNotifications(now);
  const keys = live().map((n) => n.key);
  assert.ok(!keys.includes(`avoid:${done.id}:4`), "the task is done: Start 10 min would start focus on it");
  assert.ok(keys.includes(`avoid:${open.id}:4`), "an open task's nudge stays");
  assert.equal(byKey(`avoid:${open.id}:4`)?.task_status, "todo", "the list carries the task's status for the row's verb");
  assert.ok(!keys.includes("free:ended"), "a free window that has ended");
  assert.ok(keys.includes("free:ahead"));
  assert.ok(!keys.includes("pattern:task_hoarding:2020-01-06"), "a pattern from an earlier week");
  assert.ok(keys.includes(`gym:${today}`), "no workout yet");
  assert.ok(keys.includes(`due:${due.id}:${today}`));

  // Older sessions backfilled leave the gap open; a workout today closes it.
  repo.insert("workouts", { date: isoDate(addDays(now, -40)), kind: "cardio" });
  expireNotifications(now);
  assert.ok(byKey(`gym:${today}`), "a backfill of old sessions keeps the nudge");
  // A workout logged, the deferred task deferred again, the due task started.
  repo.insert("workouts", { date: today, kind: "cardio" });
  db().prepare(`UPDATE tasks SET reschedule_count = 5 WHERE id = ?`).run(open.id);
  db().prepare(`UPDATE tasks SET status = 'in_progress' WHERE id = ?`).run(due.id);
  expireNotifications(now);
  const after = live().map((n) => n.key);
  assert.ok(!after.includes(`gym:${today}`), "a workout since the nudge");
  assert.ok(!after.includes(`avoid:${open.id}:4`), "the count it states has moved");
  assert.ok(!after.includes(`due:${due.id}:${today}`), "“hasn't been started” no longer holds");
  db().prepare(`DELETE FROM notifications`).run();
});

test("nudges: a pattern that still holds takes this week's numbers and its signal's icon", () => {
  const add = db().prepare(`INSERT INTO activity (kind, summary) VALUES ('task_created', 'x')`);
  for (let i = 0; i < 14; i++) add.run();
  addNotification({ key: `pattern:task_hoarding:${monday}`, kind: "pattern", title: "12 tasks added, 1 done", body: "old" });
  addNotification({ key: `pattern:over_planning:${monday}`, kind: "pattern", title: "6 plans, 0 tasks done this week" });
  expireNotifications(now);
  const hoarding = byKey(`pattern:task_hoarding:${monday}`);
  assert.match(hoarding?.title ?? "", /^\d+ tasks added, \d+ done$/);
  assert.notEqual(hoarding?.title, "12 tasks added, 1 done", "the numbers Today shows, not the ones from when it was sent");
  assert.equal(hoarding?.meta?.signal, "task_hoarding", "older rows read their signal from the key");
  assert.equal(byKey(`pattern:over_planning:${monday}`), undefined, "a pattern no longer detected");
});

test("nudges: a workout already on today's plan answers the workout gap", () => {
  for (const table of ["notifications", "tasks", "assessments", "workouts", "plans"]) db().prepare(`DELETE FROM ${table}`).run();
  repo.insert("workouts", { date: isoDate(addDays(now, -6)), kind: "strength" });
  repo.savePlan(today, [{ start: "17:30", end: "18:30", title: "Gym", kind: "gym" }]);
  runNotificationRules(now);
  assert.equal(byKey(`gym:${today}`), undefined, "the spine's Gym block already answers it");

  // A nudge sent before the workout was planned is dismissed once it is.
  db().prepare(`DELETE FROM plans`).run();
  runNotificationRules(now);
  assert.ok(byKey(`gym:${today}`), "with nothing planned, the gap is nudged");
  repo.insert("tasks", { title: "Upper body workout", scheduled_for: today });
  expireNotifications(now);
  assert.equal(byKey(`gym:${today}`), undefined, "an open workout task for today answers it too");
  db().prepare(`DELETE FROM notifications`).run();
});
