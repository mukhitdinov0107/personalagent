import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import { activeSession, startSession, stopSession } from "../src/lib/focus";
import { habitStatuses, setHabitDone } from "../src/lib/habits";
import { parseIcs } from "../src/lib/ics";
import { runNotificationRules } from "../src/lib/notify";
import { detectPatterns } from "../src/lib/patterns";
import { gradeSummary, scoreTasks } from "../src/lib/priority";
import { saveProfile } from "../src/lib/profile";
import { nextOccurrence, nextTaskDates } from "../src/lib/recurrence";
import * as repo from "../src/lib/repo";
import { addDays, isoDate } from "../src/lib/time";
import type { Course, Task } from "../src/lib/types";

const reset = () => {
  for (const t of ["tasks", "activity", "goals", "projects", "assessments", "courses", "habits", "habit_logs", "focus_sessions", "notifications", "events", "workouts"])
    db().prepare(`DELETE FROM ${t}`).run();
};

test("recurrence: rules and date shifting", () => {
  const thu = new Date(2026, 9, 8); // Thu Oct 8 2026
  assert.equal(isoDate(nextOccurrence("daily", thu)!), "2026-10-09");
  assert.equal(isoDate(nextOccurrence("weekdays", new Date(2026, 9, 9))!), "2026-10-12"); // Fri → Mon
  assert.equal(isoDate(nextOccurrence("weekly:mon,wed", thu)!), "2026-10-12");
  assert.equal(isoDate(nextOccurrence("every 3 days", thu)!), "2026-10-11");
  assert.equal(isoDate(nextOccurrence("monthly", thu)!), "2026-11-08");
  assert.equal(nextOccurrence("whenever", thu), null);
  // Deadline moves with the schedule; never lands in the past. Last week's ticked at the start of
  // Thursday leaves this week's (Thu, due Fri 17:00, still ahead), not next week's (gapfill-1).
  const r = nextTaskDates("weekly", { scheduled_for: "2026-10-01", deadline: "2026-10-02T17:00" }, thu)!;
  assert.equal(r.scheduled_for, "2026-10-08");
  assert.equal(r.deadline, "2026-10-09T17:00");
  const late = nextTaskDates("weekly", { scheduled_for: "2026-10-01", deadline: "2026-10-02T17:00" }, new Date(2026, 9, 9, 17, 30))!;
  assert.equal(late.deadline, "2026-10-16T17:00", "past this week's deadline: next week's");
});

test("recurring task: completing spawns the next occurrence", () => {
  reset();
  const today = isoDate();
  const t = repo.createTask({ title: "Weekly review", recurrence: "weekly", scheduled_for: today, estimate_min: 30 });
  repo.updateTask(t.id, { status: "done" });
  const open = repo.openTasks();
  assert.equal(open.length, 1);
  assert.equal(open[0].title, "Weekly review");
  assert.equal(open[0].scheduled_for, isoDate(addDays(new Date(), 7)));
  assert.equal(open[0].reschedule_count, 0);
});

test("task: restoring a completion keeps its time, logs once and spawns no second copy", () => {
  reset();
  const t = repo.createTask({ title: "Gym", recurrence: "daily", scheduled_for: isoDate() });
  const done = repo.updateTask(t.id, { status: "done" })!;
  const completedAt = done.completed_at;
  repo.updateTask(t.id, { status: "todo", completed_at: null });
  const back = repo.updateTask(t.id, { status: "done", completed_at: completedAt })!;
  assert.equal(back.completed_at, completedAt);
  const logged = db().prepare(`SELECT COUNT(*) AS n FROM activity WHERE kind = 'task_completed' AND task_id = ?`).get(t.id) as { n: number };
  assert.equal(logged.n, 1);
  const copies = db().prepare(`SELECT COUNT(*) AS n FROM tasks WHERE title = 'Gym'`).get() as { n: number };
  assert.equal(copies.n, 2, "the original and one next occurrence");
});

test("task lists: minutes spent on finished tasks, focus time first", () => {
  reset();
  const quick = repo.createTask({ title: "Email TA", estimate_min: 15 });
  const deep = repo.createTask({ title: "Problem set", estimate_min: 60 });
  const open = repo.createTask({ title: "Read ch 5", estimate_min: 30 });
  repo.updateTask(quick.id, { status: "done" });
  db().prepare(`INSERT INTO focus_sessions (task_id, started_at, ended_at, minutes) VALUES (?, ?, ?, 70)`).run(deep.id, new Date().toISOString(), new Date().toISOString());
  repo.updateTask(deep.id, { status: "done" });
  const spent = new Map(repo.list<Task>("tasks").map((t) => [t.id, t.minutes_spent]));
  assert.equal(spent.get(quick.id), null, "no focus and nothing reported: an estimate is not time spent");
  assert.equal(spent.get(deep.id), 70, "focus time");
  assert.equal(spent.get(open.id), null, "open tasks have none");
});

test("ics: timezones, weekly RRULE with EXDATE, overrides, all-day, cancelled", () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:class-1",
    "SUMMARY:CSC 263 Lecture",
    "DTSTART;TZID=America/Toronto:20261005T100000",
    "DTEND;TZID=America/Toronto:20261005T113000",
    "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6",
    "EXDATE;TZID=America/Toronto:20261007T100000",
    "LOCATION:Bahen\\, Room 1",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:class-1",
    "RECURRENCE-ID;TZID=America/Toronto:20261012T100000",
    "SUMMARY:CSC 263 Lecture (moved)",
    "DTSTART;TZID=America/Toronto:20261012T140000",
    "DTEND;TZID=America/Toronto:20261012T153000",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:holiday",
    "SUMMARY:Thanksgiving",
    "DTSTART;VALUE=DATE:20261012",
    "DTEND;VALUE=DATE:20261013",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:gone",
    "SUMMARY:Cancelled thing",
    "STATUS:CANCELLED",
    "DTSTART:20261009T150000Z",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:utc",
    "SUMMARY:Call with a very long title that con",
    " tinues on a folded line", // RFC 5545: unfolding removes CRLF + one space
    "DTSTART:20261009T150000Z",
    "DTEND:20261009T160000Z",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const evs = parseIcs(ics, new Date(2026, 9, 1), new Date(2026, 10, 30));
  const lectures = evs.filter((e) => e.uid.startsWith("class-1"));
  // 6 occurrences (Oct 5,7,12,14,19,21) − EXDATE Oct 7 − override replaces Oct 12 → 4 + 1 override
  assert.equal(lectures.length, 5);
  assert.ok(lectures.some((e) => e.title.endsWith("(moved)")));
  assert.equal(lectures[0].location, "Bahen, Room 1");
  const toLocal = (iso: string) => {
    const d = new Date(iso);
    return `${isoDate(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  assert.equal(lectures[0].start, toLocal("2026-10-05T14:00:00Z")); // 10:00 Toronto (EDT, UTC−4)
  assert.ok(evs.some((e) => e.allDay && e.start === "2026-10-12"));
  assert.ok(!evs.some((e) => e.title === "Cancelled thing"));
  assert.ok(evs.some((e) => e.title === "Call with a very long title that continues on a folded line" && e.start === toLocal("2026-10-09T15:00:00Z")));
});

test("habits: daily streak ignores an unfinished today; weekly counts", () => {
  reset();
  const h = repo.insert<{ id: number }>("habits", { name: "Read", cadence: "daily", target_per_week: 7 });
  // At noon: before the 04:00 rollover the habit day is still yesterday (lib/day), so a run at night would shift by one.
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  for (const n of [-1, -2, -3]) setHabitDone(h.id, isoDate(addDays(noon, n)), true);
  let [s] = habitStatuses(noon);
  assert.equal(s.doneToday, false);
  assert.equal(s.streak, 3);
  setHabitDone(h.id, isoDate(noon), true);
  [s] = habitStatuses(noon);
  assert.equal(s.streak, 4);
  assert.equal(s.last7.filter(Boolean).length, 4);
});

test("focus: session time is logged once, not double-counted on completion", () => {
  reset();
  const t = repo.createTask({ title: "Write essay", estimate_min: 90 });
  startSession({ task_id: t.id });
  assert.equal(repo.get<Task>("tasks", t.id)!.status, "in_progress");
  db().prepare(`UPDATE focus_sessions SET started_at = ? WHERE ended_at IS NULL`).run(new Date(Date.now() - 25 * 60_000).toISOString());
  stopSession({ complete: false }); // logs ~25 min
  startSession({ task_id: t.id });
  db().prepare(`UPDATE focus_sessions SET started_at = ? WHERE ended_at IS NULL`).run(new Date(Date.now() - 20 * 60_000).toISOString());
  stopSession({ complete: true }); // completes with ~20 min
  assert.equal(activeSession(), null);
  const minutes = (db().prepare(`SELECT SUM(minutes) m FROM activity WHERE task_id = ? AND kind IN ('time_logged','task_completed')`).get(t.id) as { m: number }).m;
  assert.ok(minutes >= 44 && minutes <= 46, `expected ~45 tracked minutes, got ${minutes}`);
  assert.equal(repo.get<Task>("tasks", t.id)!.status, "done");
});

test("priority: blocked tasks sink, unblockers and graded work rise", () => {
  reset();
  const course = repo.insert<Course>("courses", { name: "Algorithms", code: "CSC 263", difficulty: 4 });
  const exam = repo.insert<{ id: number }>("assessments", { course_id: course.id, kind: "exam", title: "Midterm", weight: 30, due_at: isoDate(addDays(new Date(), 4)) + "T10:00" });
  const base = repo.createTask({ title: "Setup", priority: 3 });
  repo.createTask({ title: "Build on setup", priority: 2, depends_on: base.id });
  repo.createTask({ title: "Study for midterm", priority: 3, assessment_id: exam.id, course_id: course.id });
  repo.createTask({ title: "Someday thing", priority: 5 });
  const ranked = scoreTasks();
  assert.equal(ranked[0].title, "Study for midterm");
  const pos = (title: string) => ranked.findIndex((t) => t.title === title);
  assert.ok(pos("Build on setup") > pos("Setup"), "a blocked P2 task ranks below the P3 task blocking it");
  assert.ok(ranked.find((t) => t.title === "Build on setup")!.blocked);
  assert.ok(ranked.find((t) => t.title === "Setup")!.reasons.includes("unblocks 1 task"));
});

test("grades: needed average on remaining weight", () => {
  reset();
  const c = repo.insert<Course>("courses", { name: "Linear Algebra", target_grade: 80 });
  repo.insert("assessments", { course_id: c.id, title: "A1", weight: 20, grade: 70, status: "graded" });
  repo.insert("assessments", { course_id: c.id, title: "Final", weight: 50 });
  const g = gradeSummary(c);
  assert.equal(g.current, 70);
  // earned 14 of 20; remaining 80 (50 listed + 30 unlisted) → need (80 − 14) / 80 = 82.5%
  assert.equal(g.remainingWeight, 80);
  assert.equal(g.neededForTarget, 82.5);
});

test("patterns: rescheduling, untouched big task, task hoarding", () => {
  reset();
  const t = repo.createTask({ title: "Validate idea", priority: 2 });
  // Not today on four days in a row (on one day, a task already set for tomorrow stays put).
  for (let i = 0; i < 4; i++) repo.deferTask(t.id, 1, addDays(new Date(), i));
  const big = repo.createTask({ title: "Write thesis chapter", estimate_min: 180 });
  db().prepare(`UPDATE tasks SET created_at = datetime('now', '-8 days') WHERE id = ?`).run(big.id);
  for (let i = 0; i < 12; i++) repo.createTask({ title: `Idea ${i}` });
  const kinds = detectPatterns().map((p) => p.kind);
  assert.ok(kinds.includes("rescheduling"));
  assert.ok(kinds.includes("untouched_big_task"));
  assert.ok(kinds.includes("task_hoarding"));
});

test("notifications: exam without prep, quiet hours, dedupe", () => {
  reset();
  saveProfile({ workday_start: "09:00", workday_end: "22:00" });
  const c = repo.insert<Course>("courses", { name: "Algorithms", code: "CSC 263" });
  const at = new Date();
  at.setHours(11, 0, 0, 0);
  repo.insert("assessments", { course_id: c.id, kind: "exam", title: "Midterm", due_at: isoDate(addDays(at, 5)) + "T10:00" });
  repo.createTask({ title: "Something to do", priority: 2, estimate_min: 30 });
  const night = new Date(at);
  night.setHours(23, 30);
  assert.equal(runNotificationRules(night).length, 0, "quiet hours");
  const first = runNotificationRules(at);
  assert.ok(first.some((n) => n.kind === "exam" && n.title.includes("5 days")), JSON.stringify(first.map((n) => n.title)));
  assert.ok(first.some((n) => n.kind === "free_window"));
  const again = runNotificationRules(at);
  assert.ok(!again.some((n) => n.kind === "exam"), "same nudge never repeats");
});
