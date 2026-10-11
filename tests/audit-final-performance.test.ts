import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { goalStats } from "../src/app/goals/_components/goals";
import { matches } from "../src/app/tasks/_components/views";
import { URLS } from "../src/app/university/_components/data";
import { listQuery } from "../src/lib/data-query";
import { db } from "../src/lib/db";
import { neglectedGoals } from "../src/lib/priority";
import * as repo from "../src/lib/repo";
import { COURSE_WORK_URL, listTakes, tasksUrl } from "../src/lib/task-cache";
import { holdsWords, searchText, searchWords } from "../src/lib/task-search";
import type { Assessment, Course, Goal, Project, Task } from "../src/lib/types";

// Final re-verification, area "performance": University's course work and the Tasks search read
// only what they show (performance-3), and Today's neglect check reads the done tasks once per
// snapshot, not once per goal (the neglectedGoals regression).

const ROOT = path.resolve(__dirname, "..");
const now = new Date(2026, 9, 10, 15, 0); // Sat Oct 10 2026, 15:00 local
const DAY = 86_400_000;
const stamp = (daysAgo: number) => new Date(now.getTime() - daysAgo * DAY).toISOString();

const reset = () => {
  for (const t of ["tasks", "activity", "focus_sessions", "assessments", "courses", "projects", "goals", "workouts", "habits", "habit_logs"])
    db().prepare(`DELETE FROM ${t}`).run();
};

/** A done task finished `daysAgo` days before `now` (or at an exact stored stamp). */
function done(fields: Partial<Task>, at: number | string): Task {
  const t = repo.createTask({ title: "Done", ...fields });
  db().prepare(`UPDATE tasks SET status = 'done', completed_at = ? WHERE id = ?`).run(typeof at === "number" ? stamp(at) : at, t.id);
  return repo.get<Task>("tasks", t.id)!;
}

/** What GET /api/data/tasks answers for `url`, as its route builds it (lib/data-query over repo.list). */
function getTasks(url: string): { status: number; rows: Task[]; error?: string } {
  const q = listQuery("tasks", new URL(url, "http://x").searchParams);
  if ("error" in q) return { status: 400, rows: [], error: q.error };
  return { status: 200, rows: repo.list<Task>("tasks", q.where, q.values, q.limit ? `id DESC LIMIT ${q.limit}` : "id DESC") };
}
const ids = (rows: readonly { id: number }[]) => rows.map((r) => r.id).sort((a, b) => a - b);

/** The SQL statements `fn` prepares on the shared connection. */
function preparedBy(fn: () => void): string[] {
  const conn = db();
  const seen: string[] = [];
  const prepare = conn.prepare;
  conn.prepare = ((sql: string) => {
    seen.push(sql);
    return prepare.call(conn, sql);
  }) as typeof conn.prepare;
  try {
    fn();
  } finally {
    conn.prepare = prepare;
  }
  return seen;
}

// ---------- Regression: neglectedGoals per snapshot ----------

test("neglectedGoals reads the done tasks once per snapshot: no subquery over tasks runs once per goal", () => {
  reset();
  for (let i = 0; i < 12; i++) {
    const g = repo.insert<Goal>("goals", { title: `Goal ${i}`, area: i % 3 ? "career" : "education" });
    repo.insert<Goal>("goals", { title: `Sub ${i}`, area: "career", parent_id: g.id });
  }
  const sqls = preparedBy(() => neglectedGoals(7, now));
  const onTasks = sqls.filter((sql) => /\bFROM tasks\b/.test(sql));
  assert.equal(onTasks.length, 1, "one statement reads the tasks");
  for (const sql of sqls) {
    const plan = (db().prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => null)) as { detail: string }[])
      .map((r) => r.detail)
      .join("\n");
    // The regression: a correlated MAX() per active goal that searched every done task each time.
    assert.doesNotMatch(plan, /CORRELATED/, `no per-goal subquery:\n${sql}\n${plan}`);
  }
});

test("neglectedGoals stays fast with many goals and a long history", () => {
  reset();
  const goals = Array.from({ length: 40 }, (_, i) => repo.insert<Goal>("goals", { title: `Goal ${i}`, area: "career" }));
  const insert = db().prepare(`INSERT INTO tasks (title, goal_id, status, completed_at) VALUES (?, ?, 'done', ?)`);
  db().transaction(() => {
    for (let i = 0; i < 4000; i++) insert.run(`Done ${i}`, goals[i % goals.length].id, stamp(1 + (i % 400)));
  })();
  neglectedGoals(7, now);
  const start = performance.now();
  for (let i = 0; i < 5; i++) neglectedGoals(7, now);
  const ms = (performance.now() - start) / 5;
  // The per-goal subquery took about 60 ms here (40 goals × 4,000 done tasks); one pass takes a few.
  assert.ok(ms < 25, `neglectedGoals took ${ms.toFixed(1)} ms`);
});

test("neglectedGoals gives each done task the one goal Goals gives it, so Today's last done day is Goals' lastDoneAt", () => {
  reset();
  const career = repo.insert<Goal>("goals", { title: "Land ML role", area: "career" });
  const brand = repo.insert<Goal>("goals", { title: "Build an audience", area: "brand" });
  const school = repo.insert<Goal>("goals", { title: "Keep an A- average", area: "education" });
  const sub = repo.insert<Goal>("goals", { title: "Ship a portfolio", area: "career", parent_id: career.id });
  const loopA = repo.insert<Goal>("goals", { title: "Loop A", area: "personal" });
  const loopB = repo.insert<Goal>("goals", { title: "Loop B", area: "personal", parent_id: loopA.id });
  db().prepare(`UPDATE goals SET parent_id = ? WHERE id = ?`).run(loopB.id, loopA.id);
  db().prepare(`UPDATE goals SET created_at = ?`).run("2026-01-01 00:00:00");
  const channel = repo.insert<Project>("projects", { name: "Channel", kind: "content", goal_id: brand.id });
  const course = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures" });

  // Its own goal is career's sub-goal; its project serves brand. It moves the sub-goal (and so
  // career) only: brand has had nothing for 20 days.
  done({ goal_id: sub.id, project_id: channel.id }, 1);
  done({ project_id: channel.id }, 20);
  // Course work with no goal of its own moves the one education goal.
  done({ course_id: course.id }, 2);
  // Stamps both ways on one goal: the later one wins by time, not by how the string sorts.
  done({ goal_id: loopB.id }, "2026-10-09 20:00:00");
  done({ goal_id: loopB.id }, "2026-10-09T08:00:00.000Z");

  const today = new Map(neglectedGoals(-1e6, now).map((g) => [g.id, g.last_done]));
  const stats = goalStats(repo.list<Goal>("goals"), repo.list<Project>("projects"), repo.list<Task>("tasks"), [], now, repo.list<Course>("courses"));
  for (const g of repo.list<Goal>("goals")) assert.equal(today.get(g.id), stats.get(g.id)!.lastDoneAt, g.title);
  assert.equal(today.get(brand.id), stamp(20), "the task with its own goal no longer moves its project's goal");
  assert.equal(today.get(career.id), stamp(1), "work under a sub-goal moves the parent");
  assert.equal(today.get(school.id), stamp(2));
  assert.equal(today.get(loopA.id), "2026-10-09 20:00:00", "a parent loop ends, and 20:00 beats 08:00");
  assert.deepEqual(
    neglectedGoals(7, now).map((g) => g.id),
    [brand.id],
    "only brand is neglected",
  );
});

// ---------- performance-3: University reads open course work, not every course task ever ----------

test("performance-3: University reads open course work and the done prep of items still to come", () => {
  reset();
  assert.equal(URLS.tasks, COURSE_WORK_URL);
  assert.equal(COURSE_WORK_URL, "/api/data/tasks?course_id=any&done_prep=live&status=todo,in_progress");
  const course = repo.insert<Course>("courses", { code: "CCT211", name: "UI Programming" });
  const coming = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "project", title: "Project 1", weight: 20, due_at: "2026-10-20" });
  const graded = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "quiz", title: "Quiz 1", weight: 5, due_at: "2026-09-20" });
  db().prepare(`UPDATE assessments SET status = 'graded', grade = 80 WHERE id = ?`).run(graded.id);
  const markedDone = repo.insert<Assessment>("assessments", { course_id: course.id, kind: "assignment", title: "Lab 1", weight: 2, due_at: "2026-10-01" });
  db().prepare(`UPDATE assessments SET status = 'done' WHERE id = ?`).run(markedDone.id);

  const open = repo.createTask({ title: "Read chapter 3", course_id: course.id });
  const openPrep = repo.createTask({ title: "Sketch screens", course_id: course.id, assessment_id: coming.id });
  const donePrep = done({ title: "Pick a topic", course_id: course.id, assessment_id: coming.id }, 3);
  // A term's worth of finished course work: none of it is on the page.
  for (let i = 0; i < 200; i++) done({ title: `Old work ${i}`, course_id: course.id }, 10 + i);
  done({ title: "Study for quiz", course_id: course.id, assessment_id: graded.id }, 25);
  done({ title: "Lab write-up", course_id: course.id, assessment_id: markedDone.id }, 9);
  const cancelled = repo.createTask({ title: "Dropped", course_id: course.id });
  repo.updateTask(cancelled.id, { status: "cancelled" });
  repo.createTask({ title: "Not course work" });

  const res = getTasks(COURSE_WORK_URL);
  assert.equal(res.status, 200);
  assert.deepEqual(ids(res.rows), ids([open, openPrep, donePrep]));

  // Up next counts prep the same from it as from every course task (its "1 of 2 prep").
  const every = getTasks(tasksUrl({ course_id: "any", status: ["todo", "in_progress", "done"] })).rows;
  assert.equal(every.length, 205);
  const prepOf = (rows: Task[], a: Assessment) => ids(rows.filter((t) => t.assessment_id === a.id && t.status !== "cancelled"));
  assert.deepEqual(prepOf(res.rows, coming), prepOf(every, coming));

  // An optimistic new course task joins it; a search can't be judged, so nothing joins one.
  const fresh = { ...open, id: -1 };
  assert.equal(listTakes(COURSE_WORK_URL, fresh), true);
  assert.equal(listTakes(tasksUrl({ status: "done", q: "read" }), { ...fresh, status: "done" }), false);
  assert.equal(getTasks(tasksUrl({ done_prep: "all" })).error, "done_prep must be live.");
});

test("performance-3: a syllabus import's panel reads its to-dos by id, so old finished ones still show", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/app/university/_components/ImportPanel.tsx"), "utf8");
  assert.match(src, /tasksUrl\(\{ ids: todoIds/);
  assert.doesNotMatch(src, /u\.tasks\?\.find/);
});

// ---------- performance-3: a Tasks search reads its matches, not every finished task ----------

test("performance-3: ?q= returns exactly the finished tasks the Tasks page's search matches", () => {
  reset();
  const project = repo.insert<Project>("projects", { name: "Zamon Prep", kind: "startup" });
  const course = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures" });
  const rows = [
    done({ title: "Draft the essay", course_id: course.id }, 1),
    done({ title: "Draft pitch deck", project_id: project.id }, 2),
    done({ title: "École notes" }, 3),
    done({ title: "Problem set 2", course_id: course.id }, 4),
    done({ title: "Groceries" }, 5),
    ...Array.from({ length: 50 }, (_, i) => done({ title: `Filler ${i}` }, 6 + i)),
  ];
  const lookups = { projects: repo.list<Project>("projects"), courses: repo.list<Course>("courses"), goals: [] };
  const allDone = getTasks(tasksUrl({ status: "done" })).rows;
  assert.equal(allDone.length, rows.length);
  for (const q of ["draft", "DRAFT essay", "csc263", "csc 263 problem", "zamon", "structures draft", "école", "ÉCOLE", "nothing here", "  draft  "]) {
    const res = getTasks(tasksUrl({ status: "done", q }));
    assert.equal(res.status, 200, q);
    assert.deepEqual(ids(res.rows), ids(allDone.filter(matches(q, lookups))), q);
  }
  assert.equal(getTasks(tasksUrl({ status: "done", q: "draft" })).rows.length, 2, "two rows, not every finished task");
  // Combined with the other filters, and a blank search is the caller's mistake.
  assert.deepEqual(ids(getTasks(tasksUrl({ status: "done", q: "draft", course_id: course.id })).rows), [rows[0].id]);
  assert.equal(getTasks("/api/data/tasks?q=%20%20").error, "q needs a word to look for.");
  assert.equal("error" in listQuery("goals", new URLSearchParams("q=x")), false, "q is a task filter only");
});

test("performance-3: the shared match is the one views.ts ran", () => {
  assert.deepEqual(searchWords("  CSC263   Problem "), ["csc263", "problem"]);
  assert.equal(searchText(["Problem set", null, "CSC 263", undefined, ""]), "Problem set CSC 263");
  assert.equal(holdsWords("Problem set CSC 263", ["csc263", "problem"]), true);
  assert.equal(holdsWords("Problem set CSC 263", ["csc263", "essay"]), false);
});

test("performance-3: the Tasks page sends its search to the server once typing pauses, never a bare done list", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/app/tasks/_components/TasksView.tsx"), "utf8");
  assert.match(src, /tasksUrl\(\{ status, q: sought \}\)/);
  assert.match(src, /const sought = useSettled\(q\.trim\(\), SEARCH_SETTLE_MS\)/);
  assert.doesNotMatch(src, /searchingAll \? tasksUrl\(\{ status \}\)/);
});
