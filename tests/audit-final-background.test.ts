import "./setup";
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { buildContext } from "../src/lib/ai/context";
import { importFile, syncSource } from "../src/lib/calendar";
import { ensureClasses, syncCourseClasses } from "../src/lib/classes";
import { db } from "../src/lib/db";
import { listNotifications } from "../src/lib/notify";
import { saveAutomation, saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { noteAppSeen, tick, type RunTurn } from "../src/lib/scheduler";
import type { Assessment, CalendarSource, Course } from "../src/lib/types";

// Final re-verification, background area: two servers on one database (next dev beside next
// start) must not lose scheduled work to "database is locked", and a failure notice never keeps
// promising a retry that can no longer come. Times are October 2026 in a zone west of UTC; no
// real assistant call is made (the turn is a stand-in, and fetch refuses).
process.env.TZ = "America/Toronto";
process.env.ANTHROPIC_API_KEY = "test-key";
globalThis.fetch = (async () => {
  throw new Error("no network in tests");
}) as typeof fetch;

const BETTER_SQLITE3 = path.resolve(__dirname, "..", "node_modules", "better-sqlite3");

/** Local October 2026. */
const at = (day: number, h: number, m = 0) => new Date(2026, 9, day, h, m);
const sqlUtc = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
const live = () => listNotifications(100);
const notice = (key: string) => live().find((n) => n.key === key);
const BUSY = "The assistant is busy right now. Try again in a few minutes.";

function reset() {
  for (const t of ["notifications", "prep_steps", "tasks", "assessments", "events", "courses", "plans", "activity", "settings", "chat_messages"]) db().prepare(`DELETE FROM ${t}`).run();
  saveProfile({ workday_start: "09:00", workday_end: "22:00" });
  saveAutomation({ auto_plan: true, weekly_review: true, weekly_review_day: 0, weekly_review_time: "18:00", notifications: true });
}

/** A course with Friday lectures all term (its syllabus Schedule lines carry the dates), so its classes are made. */
function lectures(): Course {
  const notes = [
    "--- Syllabus (syllabus.pdf, imported 2026-10-09) ---",
    "Term: Fall 2026",
    "",
    "Schedule:",
    ...["09-11", "09-18", "09-25", "10-02", "10-09", "10-16", "10-23", "11-06", "11-13", "11-20", "11-27"].map((d, i) => `• 2026-${d} (Week ${i + 1}): Ch ${i + 1}`),
    "--- end syllabus ---",
  ].join("\n");
  return repo.insert<Course>("courses", { code: "CCT224H5 F", name: "Organizational Studies I", schedule: "Fri 13:00–15:00 (lecture)", location: "IB 245", notes });
}
const classRooms = (courseId: number) =>
  (db().prepare(`SELECT location FROM events WHERE origin = 'syllabus' AND course_id = ?`).all(courseId) as { location: string | null }[]).map((e) => e.location);

/**
 * Another server on this database: a second connection, in a worker thread, that takes the write
 * lock, writes a setting and holds the lock until `holdMs` passes or release() is called. Resolves
 * once the lock is held.
 */
async function otherServerWrites(holdMs: number): Promise<{ release: () => Promise<void>; released: Promise<void> }> {
  const worker = new Worker(
    `const { parentPort, workerData } = require("node:worker_threads");
     const Database = require(workerData.mod);
     const d = new Database(workerData.file);
     d.exec("BEGIN IMMEDIATE");
     d.prepare("INSERT INTO settings (key, value) VALUES ('other_server', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(Date.now()));
     parentPort.postMessage("locked");
     let done = false;
     const release = () => { if (done) return; done = true; d.exec("COMMIT"); d.close(); parentPort.postMessage("released"); setImmediate(() => process.exit(0)); };
     const timer = setTimeout(release, workerData.holdMs);
     parentPort.on("message", () => { clearTimeout(timer); release(); });`,
    { eval: true, workerData: { mod: BETTER_SQLITE3, file: process.env.PERSONAL_OS_DB, holdMs } },
  );
  let onReleased!: () => void;
  const released = new Promise<void>((resolve) => (onReleased = resolve));
  await new Promise<void>((resolve, reject) => {
    worker.on("message", (m) => (m === "locked" ? resolve() : m === "released" ? onReleased() : undefined));
    worker.on("error", reject);
  });
  return {
    released,
    release: () => {
      worker.postMessage("release");
      return released;
    },
  };
}

// ---------- background-10: reads and writes beside a second server ----------

test("background-10: ensureClasses only reads when nothing changed, and a change waits behind another server's write instead of failing", async () => {
  reset();
  const c = lectures();
  ensureClasses();
  assert.ok(classRooms(c.id).length >= 10, "the term's Friday lectures are on the calendar");
  assert.ok(classRooms(c.id).every((r) => r === "IB 245"));

  const other = await otherServerWrites(4000);
  // The failure mode itself, as a control: a deferred transaction that reads and then writes fails
  // at once while another connection holds the write lock (no busy wait once it has read).
  assert.throws(
    () =>
      db().transaction(() => {
        db().prepare(`SELECT 1 FROM settings`).get();
        db().prepare(`DELETE FROM events WHERE id = -1`).run();
      })(),
    /database is locked/,
  );
  // Nothing changed: ensureClasses (every read of the free window and the calendar) only reads, so
  // it neither fails nor waits for the other server's lock.
  const t0 = performance.now();
  ensureClasses();
  assert.ok(performance.now() - t0 < 1000, "no wait for the write lock");
  await other.release();

  // The room moved: the classes are written again, in an immediate transaction that waits its turn.
  db().prepare(`UPDATE courses SET location = ? WHERE id = ?`).run("DV 2074", c.id);
  const busy = await otherServerWrites(300);
  ensureClasses();
  await busy.released;
  assert.ok(classRooms(c.id).every((r) => r === "DV 2074"), "the classes follow the course's room");

  // The same for one course's classes written after an import or a section change.
  db().prepare(`UPDATE courses SET location = ? WHERE id = ?`).run("MN 1270", c.id);
  const again = await otherServerWrites(300);
  assert.equal(syncCourseClasses(c.id)?.course_id, c.id);
  await again.released;
  assert.ok(classRooms(c.id).every((r) => r === "MN 1270"));

  // The read-only check still notices a deleted course: its classes go.
  db().prepare(`DELETE FROM courses WHERE id = ?`).run(c.id);
  ensureClasses();
  assert.equal((db().prepare(`SELECT COUNT(*) n FROM events WHERE origin = 'syllabus'`).get() as { n: number }).n, 0);
});

test("background-10: the scheduler's calendar sync waits behind another server's write instead of storing an error", async () => {
  reset();
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:dentist-1", "DTSTART:20261014T150000Z", "DTEND:20261014T160000Z", "SUMMARY:Dentist", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const imported = importFile({ fileName: "personal.ics", text: ics });
  assert.ok(imported.ok);
  const other = await otherServerWrites(300);
  const synced = await syncSource(imported.id);
  await other.released;
  assert.deepEqual(synced, { events: 1, name: null });
  assert.equal(repo.get<CalendarSource>("calendar_sources", imported.id)?.last_error, null);
});

test("background-10: the morning plan is made while another server writes, never lost to 'database is locked'", async () => {
  reset();
  const c = lectures();
  repo.insert<Assessment>("assessments", { course_id: c.id, kind: "project", title: "Project 1", weight: 20, due_at: "2026-10-13T23:59", status: "upcoming" });
  buildContext("warm up"); // the one-time tidies and the hourly prep check, done before the race
  noteAppSeen(at(10, 9));
  const calls: string[] = [];
  // The assistant's turn reads the context (snapshot, free window, classes) the moment the other
  // server writes, with a class change to write: the verifier's lost-plan stack.
  const run: RunTurn = async (text) => {
    calls.push(text);
    db().prepare(`UPDATE courses SET location = ? WHERE id = ?`).run("DV 2074", c.id);
    const other = await otherServerWrites(300);
    buildContext(text);
    await other.released;
    repo.savePlan("2026-10-10", [{ start: "10:00", end: "11:00", title: "Project 1", kind: "focus" }], "Top priority today: Project 1.");
    return "Planned.";
  };
  await tick(at(10, 9, 5), run);
  assert.deepEqual(calls, ["Plan my day."]);
  assert.equal(notice("plan:2026-10-10")?.title, "Your plan for today is ready");
  assert.ok(classRooms(c.id).every((r) => r === "DV 2074"));
});

test("background-10: a turn that throws outside the request is told and retried, never a silently lost day or week", async () => {
  reset();
  repo.insert<Assessment>("assessments", { course_id: lectures().id, kind: "project", title: "Project 1", weight: 20, due_at: "2026-10-13T23:59", status: "upcoming" });
  noteAppSeen(at(10, 9));
  let broken = true;
  const calls: string[] = [];
  const run: RunTurn = async (text, mode) => {
    calls.push(text);
    // What buildContext threw beside a second server, before runTurn's own try.
    if (broken) throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
    if (mode === "weekly") repo.logActivity({ kind: "review_weekly", summary: "A quiet week." });
    else repo.savePlan("2026-10-10", [{ start: "10:00", end: "11:00", title: "Project 1", kind: "focus" }], "Top priority today: Project 1.");
    return "Done.";
  };
  await tick(at(10, 9, 5), run);
  assert.equal(repo.getSetting("auto_plan_last"), "2026-10-10", "the day was claimed");
  const failed = notice("plan_failed:2026-10-10");
  assert.equal(failed?.title, "Couldn't make today's plan");
  assert.equal(failed?.body, "The assistant request didn't go through. Try again. Trying again at 09:50.");
  assert.equal(repo.getSetting("auto_plan_retry"), "2026-10-10@2026-10-10T09:50");

  broken = false;
  await tick(at(10, 9, 50), run);
  assert.deepEqual(calls, ["Plan my day.", "Plan my day."], "the one retry ran");
  assert.equal(notice("plan:2026-10-10")?.title, "Your plan for today is ready");
  assert.equal(notice("plan_failed:2026-10-10"), undefined, "the failure no longer holds");

  // The weekly review the same way.
  broken = true;
  noteAppSeen(at(18, 9));
  repo.logActivity({ kind: "task_completed", summary: "Lab 5" }, sqlUtc(at(17, 12)));
  await tick(at(18, 18, 5), run);
  assert.equal(notice("weekly_failed:2026-10-12")?.body, "The assistant request didn't go through. Try again. Trying again at 18:50.");
  broken = false;
  await tick(at(18, 18, 50), run);
  assert.equal(notice("weekly:2026-10-12")?.title, "Your weekly review is ready");
});

// ---------- background-2 follow-up: a retry that can't come is not promised ----------

test("background-2: a retry slept through is dropped, and the notice stops promising it", async () => {
  reset();
  repo.insert<Assessment>("assessments", { course_id: lectures().id, kind: "project", title: "Project 1", weight: 20, due_at: "2026-10-13T23:59", status: "upcoming" });
  noteAppSeen(at(11, 23, 30));
  const calls: string[] = [];
  const run: RunTurn = async (text, _mode, emit) => {
    calls.push(text);
    emit({ type: "error", error: BUSY });
    return BUSY;
  };
  await tick(at(12, 9, 0), run);
  await tick(at(12, 9, 25), run);
  assert.equal(notice("plan_failed:2026-10-12")?.body, `${BUSY} Trying again at 09:45.`);

  // Asleep from 09:30 to 15:00: the plan window (09:00 to 14:00) closed before the retry could run.
  for (let m = 15 * 60; m <= 22 * 60; m += 60) await tick(at(12, Math.floor(m / 60), m % 60), run);
  assert.equal(calls.filter((t) => t === "Plan my day.").length, 1, "no retry outside the window");
  assert.equal(notice("plan_failed:2026-10-12")?.body, BUSY, "the reason and its Plan my day verb, no stale promise");
  assert.equal(repo.getSetting("auto_plan_retry"), undefined);

  // A plan made by hand before the retry's time: the retry is dropped, never paid for.
  reset();
  repo.insert<Assessment>("assessments", { course_id: lectures().id, kind: "project", title: "Project 1", weight: 20, due_at: "2026-10-16T23:59", status: "upcoming" });
  noteAppSeen(at(13, 9));
  calls.length = 0;
  await tick(at(13, 9, 5), run);
  assert.equal(repo.getSetting("auto_plan_retry"), "2026-10-13@2026-10-13T09:50");
  repo.savePlan("2026-10-13", [{ start: "10:00", end: "11:00", title: "Project 1", kind: "focus" }], "Planned by hand.");
  await tick(at(13, 9, 50), run);
  assert.equal(calls.filter((t) => t === "Plan my day.").length, 1, "no paid retry once there is a plan");
  assert.equal(repo.getSetting("auto_plan_retry"), undefined);
  assert.equal(notice("plan_failed:2026-10-13"), undefined, "and the failure is gone");

  // The weekly review: off from Sunday evening until Thursday, past the three days a review catches up.
  reset();
  noteAppSeen(at(18, 9));
  repo.logActivity({ kind: "task_completed", summary: "Lab 5" }, sqlUtc(at(17, 12)));
  calls.length = 0;
  await tick(at(18, 18, 5), run);
  assert.equal(notice("weekly_failed:2026-10-12")?.body, `${BUSY} Trying again at 18:50.`);
  await tick(at(22, 9, 0), run);
  assert.deepEqual(calls, ["Run my weekly review."], "no retry three days late");
  assert.equal(notice("weekly_failed:2026-10-12")?.body, BUSY);
  assert.equal(repo.getSetting("weekly_review_retry"), undefined);
});
