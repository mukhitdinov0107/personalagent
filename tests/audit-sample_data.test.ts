import "./setup";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DELETE, POST } from "../src/app/api/seed/route";
import { NowBlock } from "../src/components/today/NowBlock";
import { db } from "../src/lib/db";
import { skipIntake, startIntake } from "../src/lib/onboarding";
import { getProfile, saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { hasSampleData, isDatabaseEmpty, removeSampleData, sampleStatus, seed } from "../src/lib/seed";
import { buildSnapshot } from "../src/lib/snapshot";
import { isoDate } from "../src/lib/time";
import type { Assessment, Course, Memory, Project, Task } from "../src/lib/types";

// Audit Oct 10 2026, cluster sample_data: Load sample data only goes into a truly empty database,
// never touches the profile, tags every row it adds, and Remove sample data takes back exactly
// those rows. Sample classes fall on their weekdays; sample memories speak to the person.

const tables = () =>
  (db().prepare(`PRAGMA table_list`).all() as { schema: string; name: string; type: string }[])
    .filter((t) => t.schema === "main" && t.type === "table" && !t.name.startsWith("sqlite_"))
    .map((t) => t.name);

const count = (table: string, where = "1=1", ...params: unknown[]) =>
  db().prepare(`SELECT COUNT(*) FROM "${table}" WHERE ${where}`).pluck().get(...params) as number;

/** Every row of every table, so "nothing changed" can be asserted wholesale. */
const dump = () => Object.fromEntries(tables().map((t) => [t, db().prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all()]));

function wipe() {
  db().pragma("foreign_keys = OFF");
  for (const t of tables()) db().prepare(`DELETE FROM "${t}"`).run();
  db().pragma("foreign_keys = ON");
}

beforeEach(wipe);

/** Saturday Oct 10 2026, 02:46: the audit's night on which the sample put a lecture on a Saturday. */
const SATURDAY_NIGHT = new Date(2026, 9, 10, 2, 46);

test("sample data: the audit's real-data state (courses, assessments, memories; no tasks or goals) is refused and left untouched", async () => {
  saveProfile({ deep_work: "evening", session_min: 90 });
  const course = repo.insert<Course>("courses", { code: "CCT203", name: "Designing Information Systems" });
  repo.insert("assessments", { course_id: course.id, title: "Project proposal", kind: "project", due_at: "2026-10-20" });
  repo.insert("memories", { type: "preference", content: "You do your best deep work late in the evening.", importance: 0.8 });
  const before = dump();

  assert.equal(isDatabaseEmpty(), false);
  assert.equal(seed(SATURDAY_NIGHT), false);
  const res = await POST();
  assert.equal(res.status, 409, "refused server-side, whatever the page showed");
  assert.equal(((await res.json()) as { error: string }).error, "Sample data only loads into an empty database.");
  assert.deepEqual(dump(), before, "not one row or setting changed");
  assert.deepEqual(sampleStatus(), { empty: false, loaded: false });
  assert.equal(getProfile().deep_work, "evening");
});

test("sample data: any user table with a row, a customised profile or a started setup makes the database not empty", () => {
  const blockers: [string, () => void][] = [
    ["memories", () => repo.insert("memories", { type: "fact", content: "You study at UofT." })],
    ["courses", () => repo.insert("courses", { name: "Linear Algebra" })],
    ["projects", () => repo.insert("projects", { name: "ZamonPrep" })],
    ["events", () => repo.insert("events", { title: "Dentist", start_at: "2026-10-12T09:00" })],
    ["habits", () => repo.insert("habits", { name: "Read" })],
    ["workouts", () => repo.insert("workouts", { date: "2026-10-09" })],
    ["chat_messages", () => db().prepare(`INSERT INTO chat_messages (role, content) VALUES ('user', 'hi')`).run()],
    ["documents", () => db().prepare(`INSERT INTO documents (filename, mime, size, path) VALUES ('s.pdf', 'application/pdf', 1, 'x')`).run()],
    ["plans", () => db().prepare(`INSERT INTO plans (date, blocks) VALUES ('2026-10-10', '[]')`).run()],
    ["focus_sessions", () => db().prepare(`INSERT INTO focus_sessions (label, started_at) VALUES ('Reading', '2026-10-09T10:00')`).run()],
    ["calendar_sources", () => repo.insert("calendar_sources", { name: "School", url: "https://example.com/a.ics" })],
    ["profile", () => saveProfile({ about: "CS student" })],
    ["setup in progress", () => startIntake()],
  ];
  for (const [what, add] of blockers) {
    for (const t of tables()) db().prepare(`DELETE FROM "${t}"`).run();
    assert.equal(isDatabaseEmpty(), true, `empty before adding ${what}`);
    add();
    assert.equal(isDatabaseEmpty(), false, `${what} makes it not empty`);
    assert.equal(seed(SATURDAY_NIGHT), false, `seed refuses with ${what}`);
  }

  // Bookkeeping isn't the person's data: a nudge, a skipped setup, today's energy, a default profile.
  for (const t of tables()) db().prepare(`DELETE FROM "${t}"`).run();
  db().prepare(`INSERT INTO notifications (key, kind, title) VALUES ('k', 'tip', 'Hello')`).run();
  skipIntake();
  repo.setSetting("day_state", JSON.stringify({ date: "2026-10-10", energy: "low", available_min: null }));
  saveProfile({});
  assert.equal(isDatabaseEmpty(), true);
});

test("sample data: loads into an empty database without touching the profile or settings, and tags every row", () => {
  skipIntake(); // the usual first run: Skip for now, then Load sample data
  const settings = db().prepare(`SELECT * FROM settings ORDER BY key`).all();
  assert.deepEqual(sampleStatus(), { empty: true, loaded: false });

  assert.equal(seed(SATURDAY_NIGHT), true);
  assert.deepEqual(db().prepare(`SELECT * FROM settings ORDER BY key`).all(), settings, "profile and settings untouched");
  assert.equal(repo.getSetting("profile"), undefined);
  assert.ok(count("goals") > 0 && count("tasks") > 0 && count("metrics") > 0);

  // Every row in every table with an id is listed as a sample row (habit ticks go with their habit).
  for (const t of tables()) {
    if (["settings", "sample_rows", "habit_logs"].includes(t) || count(t) === 0) continue;
    assert.equal(count(t, `id NOT IN (SELECT row_id FROM sample_rows WHERE table_name = ?)`, t), 0, `every ${t} row is tagged`);
  }
  assert.deepEqual(sampleStatus(), { empty: false, loaded: true });
  assert.equal(seed(SATURDAY_NIGHT), false, "never twice");

  // Memories speak to the person, like the ones the assistant files.
  const memories = repo.list<Memory>("memories");
  assert.ok(memories.length > 0);
  for (const m of memories) assert.match(m.content, /^You\b/, m.content);
});

test("sample data: classes, the midterm and the quiz fall on their course's weekdays, never on a weekend", () => {
  for (let i = 0; i < 7; i++) {
    for (const t of tables()) db().prepare(`DELETE FROM "${t}"`).run();
    const now = new Date(2026, 9, 10 + i, 2, 46);
    assert.equal(seed(now), true);
    const dayOf = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00`).getDay();
    const events = repo.list<{ title: string; start_at: string }>("events");
    assert.equal(events.length, 4, "this week's two lectures and two tutorials");
    for (const e of events) {
      const days = e.title.startsWith("CSC 263") ? [1, 3] : [2, 4];
      assert.ok(days.includes(dayOf(e.start_at)), `${e.title} on ${e.start_at} (seeded ${now.toDateString()})`);
      assert.ok(e.start_at.slice(0, 10) >= isoDate(now), "from today on");
    }
    const midterm = repo.list<Assessment>("assessments", "title = 'Midterm'")[0];
    const quiz = repo.list<Assessment>("assessments", "title = 'Quiz 3'")[0];
    assert.ok([1, 3].includes(dayOf(midterm.due_at!)), `midterm on a CSC day: ${midterm.due_at}`);
    assert.ok([2, 4].includes(dayOf(quiz.due_at!)), `quiz on a MAT day: ${quiz.due_at}`);
    const studyTask = repo.list<Task>("tasks", "assessment_id = ?", [midterm.id])[0];
    assert.equal(studyTask.deadline, midterm.due_at!.slice(0, 10), "the study task is due on the midterm's day");
  }
});

test("sample data: Undo right after loading leaves a truly empty database, ready to offer it again", async () => {
  skipIntake();
  assert.equal((await POST()).status, 201);
  const res = await DELETE();
  const removal = (await res.json()) as { removed: number; kept: number };
  assert.ok(removal.removed > 50, `removed ${removal.removed}`);
  assert.equal(removal.kept, 0);
  for (const t of tables()) if (!["settings", "notifications", "sample_rows"].includes(t)) assert.equal(count(t), 0, `${t} is empty again`);
  assert.equal(count("sample_rows"), 0);
  assert.deepEqual(sampleStatus(), { empty: true, loaded: false });
  assert.equal(seed(SATURDAY_NIGHT), true, "and it can be loaded again");
});

test("sample data: Remove takes back the sample rows and nothing the person added afterwards", () => {
  skipIntake();
  assert.equal(seed(SATURDAY_NIGHT), true);
  const project = (name: string) => repo.list<Project>("projects", "name = ?", [name])[0];
  const course = (code: string) => repo.list<Course>("courses", "code = ?", [code])[0];
  const zamon = project("ZamonPrep");
  const ai = project("AI Engineering");
  const csc = course("CSC 263");
  const mat = course("MAT 223");
  const sampleTask = repo.list<Task>("tasks", "title = 'Gym — upper body'")[0];
  const otherSampleTask = repo.list<Task>("tasks", "title = 'Set up vLLM locally'")[0];
  const midterm = repo.list<Assessment>("assessments", "title = 'Midterm'")[0];
  const gymHabit = repo.list<{ id: number }>("habits", "name = 'Gym'")[0];

  // What the person adds while exploring.
  const ownGoal = repo.insert<{ id: number }>("goals", { title: "Ship ZamonPrep v2" });
  const ownTask = repo.createTask({ title: "Real task on a sample project", project_id: ai.id });
  const ownMetric = repo.insert<{ id: number }>("metrics", { project_id: zamon.id, name: "users", value: 512, date: "2026-10-10" });
  const ownAssessment = repo.insert<Assessment>("assessments", { course_id: csc.id, title: "Real lab", kind: "assignment" });
  const ownMemory = repo.insert<Memory>("memories", { type: "fact", content: "You sit at the front in MAT 223.", course_id: mat.id, source: "ai" });
  const freeMemory = repo.insert<Memory>("memories", { type: "fact", content: "You work best with music." });
  db().prepare(`INSERT INTO habit_logs (habit_id, date) VALUES (?, '2026-10-10')`).run(gymHabit.id);
  repo.updateTask(sampleTask.id, { status: "done" });
  db().prepare(`INSERT INTO focus_sessions (task_id, label, started_at, minutes) VALUES (?, 'Gym', '2026-10-10T09:00', 30)`).run(sampleTask.id);
  db().prepare(`INSERT INTO focus_sessions (label, started_at, minutes) VALUES ('Reading', '2026-10-10T11:00', 20)`).run();
  const blocks = [
    { start: "09:00", end: "10:00", title: "vLLM", task_id: otherSampleTask.id, kind: "task" },
    { start: "10:00", end: "11:00", title: "Real task", task_id: ownTask.id, kind: "task" },
    { start: "12:00", end: "13:00", title: "Lunch", kind: "break" },
  ];
  db().prepare(`INSERT INTO plans (date, blocks) VALUES ('2026-10-10', ?)`).run(JSON.stringify(blocks));
  db().prepare(`INSERT INTO notifications (key, kind, title, task_id) VALUES ('avoid:x', 'avoid', 'Avoided', ?)`).run(otherSampleTask.id);
  db().prepare(`INSERT INTO notifications (key, kind, title) VALUES (?, 'exam', 'Your CSC 263 exam is 4 days away')`).run(`exam:${midterm.id}:4`);
  db().prepare(`INSERT INTO notifications (key, kind, title) VALUES ('gym:2026-10-10', 'gym', 'Gym day')`).run();

  const removal = removeSampleData();
  assert.equal(removal.kept, 2, "ZamonPrep (holds a real metric) and CSC 263 (holds a real assessment) stay");

  // Everything of the person's is still here.
  assert.ok(repo.get("goals", ownGoal.id));
  assert.equal(repo.get<Task>("tasks", ownTask.id)?.project_id, null, "their task stays, unlinked from the removed sample project");
  assert.ok(repo.get("metrics", ownMetric.id));
  assert.ok(repo.get("assessments", ownAssessment.id));
  assert.equal(repo.get<Memory>("memories", ownMemory.id)?.course_id, null, "the assistant's memory stays, unlinked from the removed course");
  assert.ok(repo.get("memories", freeMemory.id));
  assert.equal(count("focus_sessions"), 1, "the focus session on a sample task went; the free one stayed");
  assert.deepEqual(
    (JSON.parse(db().prepare(`SELECT blocks FROM plans`).pluck().get() as string) as { title: string }[]).map((b) => b.title),
    ["Real task", "Lunch"],
  );
  assert.deepEqual(db().prepare(`SELECT key FROM notifications`).pluck().all(), ["gym:2026-10-10"]);

  // The rows they built on stay and are theirs now; only their own children remain under them.
  assert.ok(repo.get("projects", zamon.id));
  assert.ok(repo.get("courses", csc.id));
  assert.deepEqual(db().prepare(`SELECT id FROM metrics`).pluck().all(), [ownMetric.id], "the sample metrics went");
  assert.equal(count("experiments"), 0);
  assert.deepEqual(db().prepare(`SELECT id FROM assessments`).pluck().all(), [ownAssessment.id]);

  // Everything else of the sample is gone, with what belonged to it.
  assert.equal(count("projects"), 1);
  assert.equal(count("courses"), 1);
  assert.equal(count("goals"), 1);
  assert.equal(count("tasks"), 1);
  assert.equal(count("memories"), 2);
  for (const t of ["events", "habits", "habit_logs", "workouts", "body_metrics", "nutrition_logs", "content_items", "skills", "resources"]) {
    assert.equal(count(t), 0, `${t} sample rows went`);
  }
  assert.equal(count("activity", "task_id IS NOT NULL AND task_id != ?", ownTask.id), 0, "no log entries about removed sample tasks");
  assert.equal(count("sample_rows"), 0);
  assert.equal(hasSampleData(), false);
  assert.deepEqual(removeSampleData(), { removed: 0, kept: 0 }, "nothing left to remove");
  assert.equal(isDatabaseEmpty(), false, "their own data stays, so sample data isn't offered again");
});

test("sample data: rows the person deleted by hand don't count as sample data still loaded", () => {
  skipIntake();
  seed(SATURDAY_NIGHT);
  db().pragma("foreign_keys = OFF");
  for (const t of tables()) if (t !== "sample_rows" && t !== "settings") db().prepare(`DELETE FROM "${t}"`).run();
  db().pragma("foreign_keys = ON");
  assert.ok(count("sample_rows") > 0);
  assert.equal(hasSampleData(), false);
  assert.deepEqual(sampleStatus(), { empty: true, loaded: false });
});

test("sample data: Today offers Load sample data on the test the server enforces, not on goals and open tasks (firstrun-3)", () => {
  const now = new Date(2026, 9, 12, 11, 0); // Monday 11:00, inside the workday
  const offered = () => {
    const html = renderToStaticMarkup(createElement(NowBlock, { snapshot: buildSnapshot(now), shell: null, now, shortcuts: false }));
    return html.replace(/<[^>]+>/g, " ").includes("Load sample data");
  };

  // The audit's half-finished setup: the interview filed a profile, projects, courses and a memory; no goals or tasks.
  startIntake();
  saveProfile({ deep_work: "evening", session_min: 90, workday_start: "10:00", workday_end: "01:00" });
  for (const name of ["ZamonPrep", "YouTube channel", "AI Engineering"]) repo.insert("projects", { name });
  repo.insert("courses", { code: "CCT203", name: "Designing Information Systems" });
  repo.insert("courses", { code: "CCT211", name: "Fundamentals of User Interface Programming" });
  repo.insert("memories", { type: "preference", content: "You do your best deep work late in the evening.", importance: 0.8 });
  assert.equal(buildSnapshot(now).openTaskCount + buildSnapshot(now).goals.length, 0, "the old test (no goals, no open tasks) would offer it");
  assert.deepEqual(buildSnapshot(now).sample, { empty: false, loaded: false });
  assert.equal(offered(), false, "no button the server would refuse");
  assert.equal(seed(now), false);

  // The audit's real data: imported syllabi and memories, setup skipped.
  wipe();
  skipIntake();
  const course = repo.insert<Course>("courses", { code: "CCT203", name: "Designing Information Systems" });
  repo.insert("assessments", { course_id: course.id, title: "Project 1", kind: "project", weight: 20, due_at: "2026-10-13T23:59" });
  repo.insert("memories", { type: "fact", content: "You study at UTM." });
  assert.equal(offered(), false);

  // A truly empty database: offered, and the server loads it.
  wipe();
  skipIntake();
  assert.deepEqual(buildSnapshot(now).sample, { empty: true, loaded: false });
  assert.equal(offered(), true);
  assert.equal(seed(now), true);
  assert.deepEqual(buildSnapshot(now).sample, { empty: false, loaded: true });
});

test("sample data: Remove takes the log entries that describe sample records, as deleting them by hand does", () => {
  skipIntake();
  assert.equal(seed(SATURDAY_NIGHT), true);
  const book = repo.list<{ id: number }>("resources", "title = 'The Mom Test'")[0];
  const run = repo.list<{ id: number }>("workouts", "title = '5k run'")[0];

  // While exploring they finish the sample book and log the sample run, and finish a book of their own.
  repo.updateEntity("resources", book.id, { status: "done" });
  repo.logActivity({ kind: "workout", summary: "5k run workout", minutes: 32, ref_table: "workouts", ref_id: run.id });
  const own = repo.insert<{ id: number }>("resources", { title: "Designing Data-Intensive Applications", kind: "book", status: "active" });
  repo.updateEntity("resources", own.id, { status: "done" });
  assert.equal(count("activity", "kind = 'resource_done'"), 2);

  removeSampleData();
  assert.equal(count("activity", "ref_table = 'resources' AND ref_id = ?", book.id), 0, "the sample book's entry went with it");
  assert.equal(count("activity", "ref_table = 'workouts' AND ref_id = ?", run.id), 0, "so did the sample run's");
  assert.equal(count("activity", "kind = 'resource_done' AND ref_id = ?", own.id), 1, "their own book's entry stays");
  for (const t of repo.TABLES) {
    assert.equal(count("activity", `ref_table = ? AND ref_id NOT IN (SELECT id FROM "${t}")`, t), 0, `no entry about a removed ${t} row`);
  }
});
