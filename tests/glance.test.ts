import "./setup";
import "./next-als";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import { startSession, stopSession } from "../src/lib/focus";
import { eventSpan, glance, type Glance } from "../src/lib/glance";
import { habitDue, habitStatuses } from "../src/lib/habits";
import { leadNow } from "../src/lib/lead";
import { readyNow } from "../src/lib/priority";
import * as repo from "../src/lib/repo";
import { seed } from "../src/lib/seed";
import { buildSnapshot } from "../src/lib/snapshot";

// GET /api/glance: the Mac app's slim "what now" read. The same Now task as Today (buildSnapshot's
// `next`), the calendar until the end of tomorrow with instants, and nothing written.

/** Runs a route handler where connection() resolves, as it does inside a real request. */
async function inRequest<T>(fn: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  return workAsyncStorage.run({ forceStatic: true, route: "/test" } as never, fn);
}

// Wednesday, October 14 2026, 10:30: the sample's CSC 263 lecture (10:00–11:30) is under way.
const now = new Date(2026, 9, 14, 10, 30);
const at = (day: number, h = 0, min = 0) => new Date(2026, 9, day, h, min).getTime();
const changes = () => db().prepare(`SELECT total_changes()`).pluck().get() as number;

assert.equal(seed(now), true, "the sample data loads into the empty test database");

test("glance: the Now task and Up next are Today's, from the same ranking", () => {
  const snapshot = buildSnapshot(now);
  const g = glance(now);
  assert.ok(snapshot.next, "the sample has a Now task");
  assert.equal(g.next?.id, snapshot.next.id);
  assert.equal(g.next?.title, snapshot.next.title);
  assert.equal(g.next?.estimate_min, snapshot.next.estimate_min);
  assert.equal(g.next?.deadline, snapshot.next.deadline);
  assert.equal(g.next?.context, snapshot.next.course_name ?? snapshot.next.project_name ?? null);
  assert.ok(g.next?.reason && /\.$/.test(g.next.reason), `a why-line sentence: ${g.next?.reason}`);
  assert.deepEqual(
    g.upNext,
    readyNow(snapshot.topTasks)
      .slice(1, 4)
      .map((t) => ({ id: t.id, title: t.title, estimate_min: t.estimate_min })),
  );
  assert.equal(g.now, now.toISOString());
  assert.equal(g.day, "2026-10-14");
  assert.deepEqual(g.freeWindow, snapshot.freeWindow && { start: snapshot.freeWindow.start, end: snapshot.freeWindow.end, minutes: snapshot.freeWindow.minutes });
  const lead = leadNow(now);
  assert.deepEqual(g.lead, lead && { title: lead.title, due: lead.due, context: lead.course });

  // A blocked or shelved task never leads, here as on Today.
  const top = repo.get<{ id: number; project_id: number | null }>("tasks", snapshot.next.id)!;
  const blocker = repo.createTask({ title: "Something first", priority: 5 }) as { id: number };
  repo.updateTask(top.id, { depends_on: blocker.id });
  const after = glance(now);
  assert.notEqual(after.next?.id, top.id);
  assert.equal(after.next?.id, buildSnapshot(now).next?.id);
  repo.updateTask(top.id, { depends_on: null });
  repo.remove("tasks", blocker.id);
});

test("glance: events from now to the end of tomorrow, with the instants the free window reads", () => {
  const add = (title: string, start_at: string, end_at: string | null) => repo.insert<{ id: number }>("events", { title, start_at, end_at, kind: "event" }).id;
  const ids = {
    over: add("Breakfast", "2026-10-14T08:00", "2026-10-14T09:00"),
    allDay: add("Reading week", "2026-10-14", "2026-10-15"),
    longAllDay: add("Conference", "2026-10-09", "2026-10-17"),
    late: add("Late call", "2026-10-15T23:00", "2026-10-15T23:30"),
    night: add("Night shift", "2026-10-16T03:00", null), // before Friday's 04:00 rollover: still tomorrow
    friday: add("Friday standup", "2026-10-16T09:00", "2026-10-16T09:15"),
  };
  const g = glance(now);
  const titles = g.events.map((e) => e.title);
  assert.ok(!titles.includes("Breakfast"), "an event that ended is gone");
  assert.ok(!titles.includes("Friday standup"), "the day after tomorrow is out");
  for (const t of ["Reading week", "Conference", "CSC 263 lecture", "MAT 223 tutorial", "Late call", "Night shift"]) assert.ok(titles.includes(t), t);
  assert.ok(g.events.length <= 12);
  const starts = g.events.map((e) => e.start_ms);
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b), "in order");

  const lecture = g.events.find((e) => e.title === "CSC 263 lecture")!;
  assert.deepEqual(
    { start_ms: lecture.start_ms, end_ms: lecture.end_ms, all_day: lecture.all_day, kind: lecture.kind },
    { start_ms: at(14, 10), end_ms: at(14, 11, 30), all_day: false, kind: "class" },
    "the lecture in progress, as local wall-clock times",
  );
  const week = g.events.find((e) => e.id === ids.allDay)!;
  assert.deepEqual({ start_ms: week.start_ms, end_ms: week.end_ms, all_day: week.all_day }, { start_ms: at(14), end_ms: at(15), all_day: true });
  const night = g.events.find((e) => e.id === ids.night)!;
  assert.deepEqual({ start_ms: night.start_ms, end_ms: night.end_ms, end_at: night.end_at }, { start_ms: at(16, 3), end_ms: null, end_at: null });
  // An event stored with its zone is that instant.
  assert.equal(eventSpan({ start_at: "2026-10-14T14:00:00Z", end_at: null })!.start.getTime(), Date.UTC(2026, 9, 14, 14));

  for (const id of Object.values(ids)) repo.remove("events", id);
});

test("glance: today's due habits, the running session and the Inbox counts", () => {
  const habits = habitStatuses(now).filter(habitDue);
  assert.ok(habits.length > 0, "the sample has habits");
  assert.deepEqual(
    glance(now).habits,
    habits.map((h) => ({ id: h.id, name: h.name, doneToday: h.doneToday })),
  );

  const task = repo.createTask({ title: "Read chapter 4" }) as { id: number };
  startSession({ task_id: task.id, planned_min: 25 });
  repo.createPendingAction("delete_task", { id: task.id }, "Delete “Read chapter 4”");
  const g = glance(now);
  assert.equal(g.focus?.task_id, task.id);
  assert.equal(g.focus?.task_title, "Read chapter 4");
  const unread = db().prepare(`SELECT COUNT(*) FROM notifications WHERE dismissed = 0 AND read_at IS NULL`).pluck().get() as number;
  assert.deepEqual(g.inbox, { unread, pending: repo.pendingActions().length });
  stopSession({ complete: false });
});

test("glance: GET reads only, however often the app polls", async () => {
  const { GET } = await import("../src/app/api/glance/route");
  glance(now); // the first read may bring classes up to date, as every free-window read does
  const before = changes();
  const res = await inRequest(() => GET());
  assert.equal(res.status, 200);
  const body = (await res.json()) as Glance;
  assert.deepEqual(Object.keys(body).sort(), ["day", "events", "focus", "freeWindow", "habits", "inbox", "lead", "next", "now", "upNext"]);
  glance(now);
  assert.equal(changes(), before, "no prep refresh, import tidying or nudge dismissal");
});
