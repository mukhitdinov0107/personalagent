import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { POST as createRow } from "../src/app/api/data/[table]/route";
import { PATCH as patchRow } from "../src/app/api/data/[table]/[id]/route";
import { estimateSentence } from "../src/app/analytics/_components/review";
import { movePatch } from "../src/app/content/_components/content";
import { activityText, goalStats, healthSentence, nextStepVia, openCount } from "../src/app/goals/_components/goals";
import { confirmedDay, sortMemories } from "../src/app/memory/_components/memory";
import { fmtMetric, fmtPercentChange, metricAxis } from "../src/app/projects/_components/project";
import { draftStamps, emptyColumn, withoutBlanks } from "../src/components/EntityForm";
import { HeaderBar } from "../src/components/ui/PageHeader";
import { clipMessage } from "../src/components/ui/Toast";
import { alignmentRows, analytics } from "../src/lib/analytics";
import { ApiError, preload, readCache, refreshCache } from "../src/lib/client";
import { db } from "../src/lib/db";
import { shiftDay } from "../src/lib/day";
import { fitnessSummary, nutritionDays, workoutOnToday } from "../src/lib/fitness";
import { habitDay } from "../src/lib/habits";
import { formatDay, parseUtc, percentChange, sqliteNow } from "../src/lib/format";
import { daysSince, goalHealth, projectHealth } from "../src/lib/health";
import { listNotifications, runNotificationRules } from "../src/lib/notify";
import { neglectedGoals } from "../src/lib/priority";
import { saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { isoDate } from "../src/lib/time";
import type { Goal, Memory, Task } from "../src/lib/types";
import { isWorkoutTask, workoutPlannedToday, WORKOUT_WORDS } from "../src/lib/workout";

// The Oct 10 2026 audit, "areas" cluster: entity forms, goal roll-up, Review, Fitness, Content.

const ROOT = path.resolve(__dirname, "..");
const now = new Date(2026, 9, 10, 15, 0); // Sat Oct 10 2026, 15:00 local
const reset = () => {
  for (const t of ["tasks", "activity", "goals", "projects", "habits", "habit_logs", "focus_sessions", "plans", "workouts", "nutrition_logs", "skills", "events"])
    db().prepare(`DELETE FROM ${t}`).run();
};

// ---------- areas-1, assistant-1: a new record's optimistic row renders like a saved one ----------

test("areas-1: a new project's draft row carries its stamps, so its health reads New instead of crashing", () => {
  const stamps = draftStamps("projects", now);
  assert.match(String(stamps.created_at), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, "SQLite's own shape");
  assert.equal(stamps.created_at, stamps.updated_at);
  assert.equal(parseUtc(String(stamps.created_at)).getTime(), Math.floor(now.getTime() / 1000) * 1000, "it reads back as now");
  // ProjectsView's call for the draft row of the audit's repro: no done tasks, so health reads created_at.
  const draft: Record<string, unknown> = { name: "Areas Audit Startup", kind: "startup", ...stamps, id: -1 };
  assert.deepEqual(projectHealth({ open: [], lastDoneAt: null, createdAt: String(draft.created_at) }, now), {
    tone: "none",
    label: "New, nothing done yet",
  });
  // A row that still lacks a stamp (another client's draft) no longer throws anywhere on the way.
  assert.doesNotThrow(() => projectHealth({ open: [], lastDoneAt: null, createdAt: undefined }, now));
  assert.equal(projectHealth({ open: [], lastDoneAt: null, createdAt: undefined }, now).label, "New, nothing done yet");
  assert.equal(daysSince(undefined, now), 0, "a missing stamp is now");
  assert.ok(Number.isNaN(parseUtc(undefined).getTime()));
  assert.ok(Number.isNaN(parseUtc(null).getTime()));
  assert.equal(formatDay(undefined, now), "");
  assert.equal(goalHealth({ open: 1, doneLast7: 0, lastDoneAt: null, createdAt: undefined }, now).label, "New, nothing done yet");
});

test("assistant-1: a memory's draft row has last_confirmed, and the list helpers tolerate one without", () => {
  const stamps = draftStamps("memories", now);
  assert.equal(stamps.last_confirmed, sqliteNow(now));
  assert.equal(confirmedDay(String(stamps.last_confirmed), now), "today");
  assert.equal(confirmedDay(undefined, now), "", "the row's meta column, before the fix: parseUtc(undefined).trim()");
  const saved = { id: 4, content: "a", importance: 0.9, type: "lesson", last_confirmed: "2026-10-09 10:00:00", created_at: "2026-10-09 10:00:00" };
  const draft = { id: -5, content: "b", importance: 0.9, type: "lesson" };
  for (const by of ["important", "confirmed", "newest"] as const) {
    const sorted = sortMemories([saved, draft] as unknown as Memory[], by);
    assert.equal(sorted.length, 2, `sorting by ${by} keeps both`);
  }
  // Tables without the column don't get one.
  assert.equal("last_confirmed" in draftStamps("projects", now), false);
});

test("assistant-1: Try again refreshes every cached list first, mounted or not, so a crash on stale data recovers", async () => {
  let served: unknown = [{ id: -1, content: "draft without stamps" }];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(served), { status: 200 })) as typeof fetch;
  try {
    await preload("/api/data/memories?audit=1");
    assert.deepEqual(readCache("/api/data/memories?audit=1"), [{ id: -1, content: "draft without stamps" }]);
    served = [{ id: 6, content: "saved", last_confirmed: "2026-10-10 14:00:00" }];
    // No component reads the URL (the error page replaced the view), so refreshAll would skip it.
    await refreshCache();
    assert.deepEqual(readCache("/api/data/memories?audit=1"), served);
  } finally {
    globalThis.fetch = realFetch;
  }
  const boundary = fs.readFileSync(path.join(ROOT, "src/app/error.tsx"), "utf8");
  assert.match(boundary, /refreshCache\(\)\.finally\(retry\)/, "the route error boundary's Try again runs it first");
});

// ---------- areas-5: blank optional numbers ----------

const call = async (res: Response | Promise<Response>) => {
  const r = await res;
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const post = (table: string, body: unknown) =>
  call(
    createRow(new Request(`http://localhost/api/data/${table}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), {
      params: Promise.resolve({ table }),
    }),
  );

test("areas-5: a blank level or weekly target takes the column's default instead of a 400", async () => {
  reset();
  // The form leaves blanks out (withoutBlanks); the server also treats a null on a new row as left out.
  assert.deepEqual(withoutBlanks({ name: "PyTorch internals", level: null, target_level: 9, area: undefined }), { name: "PyTorch internals", target_level: 9 });
  const skill = await post("skills", { name: "PyTorch internals", area: "AI engineering", level: null, target_level: 5 });
  assert.equal(skill.status, 201, JSON.stringify(skill.body));
  assert.deepEqual([skill.body.level, skill.body.target_level], [0, 5]);
  const habit = await post("habits", { name: "Long run", cadence: "weekly", target_per_week: null, active: 1 });
  assert.equal(habit.status, 201, JSON.stringify(habit.body));
  assert.equal(habit.body.target_per_week, 7);
  // A required column with no default still says so.
  assert.equal((await post("skills", { name: null, level: 2 })).status, 400);
});

test("areas-5: clearing a NOT NULL field on an edit names the field, so the form keeps the dialog open and says so beside it", async () => {
  reset();
  const skill = repo.createEntity("skills", { name: "CUDA", level: 1, target_level: 3 }) as { id: number };
  const res = await call(
    patchRow(new Request(`http://localhost/api/data/skills/${skill.id}`, { method: "PATCH", body: JSON.stringify({ target_level: null }), headers: { "content-type": "application/json" } }), {
      params: Promise.resolve({ table: "skills", id: String(skill.id) }),
    }),
  );
  assert.equal(res.status, 400);
  const failure = new ApiError("The server hit an error. Retry, or reload the page.", 400, String(res.body.error));
  assert.equal(emptyColumn(failure), "target_level", "EntityForm marks this field “This can't be empty.”");
  assert.equal(emptyColumn(new ApiError("x", null, null)), null);
  assert.equal(emptyColumn(new Error("NOT NULL constraint failed: skills.level")), null, "only a server's answer");
  // The form returns the save to the Dialog (spinner, failure under the fields) and closes only on success.
  const form = fs.readFileSync(path.join(ROOT, "src/components/EntityForm.tsx"), "utf8");
  assert.match(form, /return mutate<Row>\(`\/api\/data\/\$\{table\}`, "POST", withoutBlanks\(body\)/);
  assert.match(form, /\(created\) => \{\n {8}onClose\(\);/, "the create closes once the server has it");
  assert.match(form, /toast: false/, "failures show in the dialog, not as a toast whose Retry re-sends the same body");
  assert.match(
    fs.readFileSync(path.join(ROOT, "src/app/goals/_components/goals.ts"), "utf8"),
    /name: "target_per_week", label: "Target per week", type: "number", required: true/,
    "a weekly habit's target is asked for in the form",
  );
});

// ---------- areas-2: goals roll up through sub-goals ----------

const goal = (id: number, over: Partial<Goal> = {}): Goal =>
  ({ id, title: `g${id}`, area: "health", status: "active", priority: 2, progress: 0, parent_id: null, target_date: null, description: null, created_at: "2026-09-01 09:00:00", ...over }) as Goal;
const task = (id: number, goal_id: number | null, status = "todo", completed_at: string | null = null, project_id: number | null = null): Task =>
  ({ id, title: `t${id}`, goal_id, project_id, status, completed_at, deadline: null, scheduled_for: null }) as unknown as Task;

test("areas-2: a parent whose sub-goal holds the next step is not short of one", () => {
  const strong = goal(6, { title: "Be physically strong by summer" });
  const squat = goal(7, { title: "Squat 100 kg", parent_id: 6 });
  const tasks = [task(15, 7), task(16, 7, "done", "2026-10-10T09:00:00.000Z"), task(17, 7, "done", "2026-10-09T09:00:00.000Z")];
  const stats = goalStats([strong, squat], [], tasks, [], now);
  const parent = stats.get(6)!;
  assert.equal(parent.open.length, 0, "its own list stays its own");
  assert.equal(openCount(parent), 1);
  assert.equal(activityText(parent), "1 open", "was “0 open”");
  assert.equal(parent.health.label, "On track, 2 done", "was “No next step”");
  assert.equal(nextStepVia(parent)?.title, "Squat 100 kg");
  assert.equal(healthSentence(parent, now), "Next step is in “Squat 100 kg”. 2 tasks done in the last 7 days. Last task done today.");
  // The sub-goal itself is unchanged.
  assert.equal(stats.get(7)!.health.label, "On track, 2 done");
  assert.equal(openCount(stats.get(7)!), 1);
  // A parent with its own work names no via.
  const own = goalStats([strong, squat], [], [...tasks, task(20, 6)], [], now).get(6)!;
  assert.equal(nextStepVia(own), null);
  assert.equal(openCount(own), 2);
});

test("areas-2: the roll-up goes any depth, skips paused sub-goals' open work, counts workouts once, and never counts a task twice", () => {
  const top = goal(1, { area: "personal", title: "Top" });
  const mid = goal(2, { parent_id: 1, title: "Mid", area: "health" });
  const leaf = goal(3, { parent_id: 2, title: "Leaf", area: "health" });
  const paused = goal(4, { parent_id: 1, title: "Paused", status: "paused", area: "career" });
  const tasks = [task(10, 3), task(11, 4), task(12, 4, "done", "2026-10-08T09:00:00.000Z")];
  const stats = goalStats([top, mid, leaf, paused], [], tasks, [{ date: "2026-10-09" }, { date: "2026-10-10" }], now);
  const s = stats.get(1)!;
  assert.deepEqual(s.sub.map((x) => x.goal.title), ["Leaf"], "only active sub-goals' open tasks are next steps");
  assert.equal(openCount(s), 1);
  // One task done under the paused sub-goal, plus 2 workouts once (both Mid and Leaf are health goals).
  assert.equal(s.workoutsLast7, 2);
  assert.equal(s.doneLast7, 3);
  assert.equal(s.health.label, "On track, 3 done");
  const total = [...stats.values()].reduce((n, x) => n + x.open.length, 0);
  assert.equal(total, 2, "each open task sits in exactly one goal's own list");
  // A parent loop never hangs.
  const a = goal(30, { parent_id: 31 });
  const b = goal(31, { parent_id: 30 });
  assert.doesNotThrow(() => goalStats([a, b], [], [task(40, 31)], [], now));
});

test("areas-2: Goals only offers the paid “Break into next actions” when nothing is open in the goal or under it", () => {
  const list = fs.readFileSync(path.join(ROOT, "src/app/goals/_components/GoalList.tsx"), "utf8");
  const panel = fs.readFileSync(path.join(ROOT, "src/app/goals/_components/GoalPanel.tsx"), "utf8");
  const page = fs.readFileSync(path.join(ROOT, "src/app/goals/_components/GoalsPage.tsx"), "utf8");
  assert.match(list, /needsStep = g\.status === "active" && openCount\(s\) === 0/);
  assert.match(panel, /variant=\{openCount\(s\) \? "secondary" : "primary"\}/);
  assert.match(page, /openCount\(stats\.get\(g\.id\)!\) === 0/, "the header's “needs a next step” count agrees");
});

test("areas-2: Today's neglectedGoals rolls up through sub-goals as Goals does, so the two agree", () => {
  reset();
  const at = new Date();
  const created = sqliteNow(new Date(at.getTime() - 20 * 86_400_000));
  const old = (title: string, over: Partial<Goal> = {}) => {
    const g = repo.insert<Goal>("goals", { title, area: "career", ...over });
    db().prepare(`UPDATE goals SET created_at = ? WHERE id = ?`).run(created, g.id);
    return g;
  };
  const land = old("Land ML role");
  const portfolio = old("Ship a portfolio", { parent_id: land.id });
  const demo = old("Inference demo", { parent_id: portfolio.id });
  const done = repo.createTask({ title: "Record the demo", goal_id: demo.id });
  repo.updateTask(done.id, { status: "done" });
  repo.createTask({ title: "Write the README", goal_id: demo.id });
  const ids = () => neglectedGoals(7, at).map((g) => g.id);
  assert.deepEqual(ids(), [], "was [Land ML role, Ship a portfolio]: work two levels down moved them today");
  // Goals says the same of the parent.
  const goals = repo.list<Goal>("goals");
  const parent = goalStats(goals, [], repo.list<Task>("tasks"), [], at).get(land.id)!;
  assert.equal(parent.health.label, "On track, 1 done");
  // Through a sub-goal's project too.
  db().prepare(`DELETE FROM tasks`).run();
  const project = repo.insert<{ id: number }>("projects", { name: "Demo site", kind: "personal", goal_id: demo.id });
  const viaProject = repo.createTask({ title: "Deploy", project_id: project.id });
  repo.updateTask(viaProject.id, { status: "done" });
  assert.deepEqual(ids(), []);
  // A workout credits a parent whose sub-goal is a health goal, as goalStats does.
  db().prepare(`DELETE FROM tasks`).run();
  const life = old("Live well", { area: "personal" });
  old("Get strong", { area: "health", parent_id: life.id });
  assert.ok(ids().includes(life.id));
  repo.insert("workouts", { date: isoDate(at), kind: "strength" });
  assert.ok(!ids().includes(life.id), "the sub-goal's workout moves the parent");
  // A parent loop still answers.
  const a = old("Loop A");
  const b = old("Loop B", { parent_id: a.id });
  db().prepare(`UPDATE goals SET parent_id = ? WHERE id = ?`).run(b.id, a.id);
  assert.ok(ids().includes(a.id) && ids().includes(b.id));
});

// ---------- areas-6: Review alignment weighs top-level goals ----------

test("areas-6: a sub-goal adds no target share of its own and its time counts in its parent's row", () => {
  reset();
  const ai = repo.insert<Goal>("goals", { title: "Become an AI engineer", area: "career", priority: 1 });
  const grad = repo.insert<Goal>("goals", { title: "Graduate successfully", area: "education", priority: 1 });
  const strong = repo.insert<Goal>("goals", { title: "Be physically strong by summer", area: "health", priority: 2 });
  const squat = repo.insert<Goal>("goals", { title: "Squat 100 kg", area: "health", priority: 2, parent_id: strong.id });
  const fit = repo.insert<Goal>("goals", { title: "Reach fitness goal", area: "health", priority: 3 });
  const t = repo.createTask({ title: "Squat program week 1", goal_id: squat.id });
  repo.logActivity({ kind: "task_completed", summary: t.title, task_id: t.id, minutes: 45 });
  const a = analytics(7);
  assert.deepEqual(
    a.alignment.map((r) => r.title),
    ["Become an AI engineer", "Graduate successfully", "Be physically strong by summer", "Reach fitness goal"],
    "the sub-goal is not a peer row",
  );
  const row = (id: number) => a.alignment.find((r) => r.id === id)!;
  // Weights 5 + 5 + 4 + 3 = 17: 29%, 29%, 24%, 18% (health 41% → 42% before, from the extra 4).
  assert.deepEqual([row(ai.id).expectedShare, row(grad.id).expectedShare, row(strong.id).expectedShare, row(fit.id).expectedShare], [29, 29, 24, 18]);
  assert.equal(row(strong.id).minutes, 45, "the squat time rolls up");
  assert.equal(row(strong.id).actualShare, 100);
  assert.equal(row(strong.id).subGoals, 1);
});

test("areas-6: alignmentRows follows a finished sub-goal to its active parent and survives a loop", () => {
  const g = (id: number, parent_id: number | null, status = "active", priority = 3) => ({ id, parent_id, status, priority }) as Goal;
  const rows = alignmentRows([g(1, null), g(2, 1, "done"), g(3, 2), g(4, null, "paused"), g(5, 4), g(6, 7), g(7, 6)]);
  assert.equal(rows.rowOf(2), 1, "a done sub-goal's time counts for its parent");
  assert.equal(rows.rowOf(3), 1, "through a done middle goal");
  assert.equal(rows.rowOf(5), 5, "under a paused top goal it is its own row");
  assert.equal(rows.rowOf(4), null, "nothing active on the chain");
  assert.deepEqual(
    rows.roots.map((r) => r.id).filter((id) => id < 6),
    [1, 5],
  );
  assert.equal(rows.subGoals.get(1), 1, "goal 3");
  assert.doesNotThrow(() => rows.rowOf(6), "a parent loop");
});

// ---------- areas-8: nutrition per day ----------

test("areas-8: the assistant's nutrition week averages days, not log entries", () => {
  reset();
  // The summary's today is the habit day (before the 04:00 rollover, the evening before), as Fitness's.
  const today = habitDay();
  const yesterday = shiftDay(today, -1);
  repo.insert("nutrition_logs", { date: yesterday, calories: 2400, protein: 140 });
  for (const [calories, protein] of [[600, 40], [900, 50], [900, 50]]) repo.insert("nutrition_logs", { date: today, calories, protein });
  assert.deepEqual(fitnessSummary().nutritionWeek, { days: 2, avgCalories: 2400, avgProtein: 140 }, "was {days: 4, 1200 kcal, 70 g}");
  // A day's protein-only entry doesn't drag its calories to null; a future-dated entry is not this week.
  assert.deepEqual(
    nutritionDays([{ date: "2026-10-10", calories: 500, protein: null }, { date: "2026-10-10", calories: null, protein: 30 }, { date: "2026-10-11", calories: 900, protein: 9 }], "2026-10-10"),
    [{ date: "2026-10-10", calories: 500, protein: 30 }],
  );
});

// ---------- areas-9: publishing dates the piece today ----------

test("areas-9: publishing replaces a future publish date with today and keeps a past one", () => {
  assert.deepEqual(movePatch({ publish_date: "2026-10-15" }, "published", now), { status: "published", publish_date: "2026-10-10" }, "was kept as Oct 15");
  assert.deepEqual(movePatch({ publish_date: null }, "published", now), { status: "published", publish_date: "2026-10-10" });
  assert.deepEqual(movePatch({ publish_date: "2026-10-03" }, "published", now), { status: "published" }, "logging a piece that went out last week");
  assert.deepEqual(movePatch({ publish_date: "2026-10-10" }, "published", now), { status: "published" });
  assert.deepEqual(movePatch({ publish_date: "2026-10-15" }, "editing", now), { status: "editing" });
});

// ---------- areas-11, code_correctness-10: workouts on the task list ----------

test("areas-11: a training task under a health goal, or one titled as a workout, is today's workout", () => {
  const TODAY = isoDate(now);
  const day = {
    plan: null,
    events: [],
    projects: [
      { id: 2, kind: "startup", goal_id: 3 },
      { id: 5, kind: "personal", goal_id: 4 },
    ],
    goals: [
      { id: 3, area: "career" },
      { id: 4, area: "health" },
    ],
  };
  const t = (title: string, over: Partial<Task> = {}) => ({ ...task(1, null), title, scheduled_for: TODAY, ...over }) as Task;
  const planned = (x: Task) => workoutPlannedToday({ ...day, topTasks: [x] }, now);
  for (const title of ["Leg day", "Push day", "Squat program week 1", "Run 5k"]) assert.equal(planned(t(title, { goal_id: 4 })), true, `${title} under the health goal`);
  assert.equal(planned(t("Squat program week 1", { project_id: 5 })), true, "through its project's health goal");
  for (const title of ["Training — upper body", "Lift: push day", "Run 5 km", "Gym — legs", "Leg day"]) assert.equal(planned(t(title)), true, title);
  assert.equal(planned(t("Train the classifier", { goal_id: 3 })), false, "a training word under an AI goal is work");
  assert.equal(planned(t("Run the migration", { project_id: 2 })), false, "and in a startup project");
  assert.equal(planned(t("Squat program week 1", { goal_id: 4, scheduled_for: "2026-10-11" })), false, "tomorrow's");
  assert.equal(isWorkoutTask({ title: "Write the essay", project_id: null, goal_id: null }, day), false);
  assert.equal(planned(t("Legs", { project_id: 5 })), true, "a split's name under the health goal");
  // A training word alone, or a health goal alone, is not a workout: these must not silence the gap.
  const personal = { ...day, projects: [...day.projects, { id: 6, kind: "personal", goal_id: null }] };
  const no = (title: string, over: Partial<Task> = {}) => isWorkoutTask({ title, project_id: null, goal_id: null, ...over }, personal);
  assert.equal(no("Run the migration"), false, "was true: an unlinked training word");
  assert.equal(no("Train new hire"), false, "was true");
  assert.equal(no("Run payroll", { project_id: 6 }), false, "was true: a personal project");
  assert.equal(no("Book physio appointment", { goal_id: 4 }), false, "was true: any task under a health goal");
  assert.equal(no("Meal prep for the week", { goal_id: 4 }), false);
  assert.equal(no("Train legs", { goal_id: 4 }), true);
  assert.equal(no("Mobility and stretching", { project_id: 5 }), true);
  assert.equal(planned(t("Book physio appointment", { goal_id: 4 })), false);
  // repo.ts checks off workout habits by the same words.
  for (const name of ["Gym", "Run 3×", "Strength", "Training"]) assert.ok(WORKOUT_WORDS.test(name), name);
});

test("code_correctness-10: the server's workout check (the Inbox nudge and Fitness) sees a training task under the health goal", () => {
  reset();
  const health = repo.insert<Goal>("goals", { title: "Get strong", area: "health" });
  const today = isoDate(new Date());
  assert.equal(workoutOnToday(new Date()), false);
  repo.createTask({ title: "Leg day", goal_id: health.id, scheduled_for: today });
  assert.equal(workoutOnToday(new Date()), true, "was false: it looked for a goal area or project kind 'fitness'");
});

test("code_correctness-10: the Inbox no longer nudges about a workout gap while a training task is planned today", () => {
  reset();
  db().prepare(`DELETE FROM notifications`).run();
  saveProfile({ workday_start: "07:00", workday_end: "23:00" });
  const at = new Date();
  at.setHours(10, 0, 0, 0);
  const today = isoDate(at);
  repo.insert("workouts", { date: isoDate(new Date(at.getTime() - 7 * 86_400_000)), kind: "strength" });
  runNotificationRules(at);
  assert.ok(listNotifications(50).some((n) => n.key === `gym:${today}`), "with nothing planned, the gap is nudged");
  db().prepare(`DELETE FROM notifications`).run();
  const health = repo.insert<Goal>("goals", { title: "Get strong", area: "health" });
  repo.createTask({ title: "Training — upper body", goal_id: health.id, scheduled_for: today, priority: 1 });
  runNotificationRules(at);
  assert.equal(listNotifications(50).find((n) => n.key === `gym:${today}`), undefined, "the planned training answers it");
  db().prepare(`DELETE FROM notifications`).run();
});

// ---------- areas-12: estimate accuracy ----------

test("areas-12: Review says nothing about estimates from one task, and never “0×”", () => {
  reset();
  const finish = (est: number, minutes: number) => {
    const t = repo.createTask({ title: `t${est}-${minutes}`, estimate_min: est });
    db().prepare(`INSERT INTO focus_sessions (task_id, started_at, ended_at, minutes, outcome) VALUES (?, ?, ?, ?, 'completed')`).run(t.id, new Date().toISOString(), new Date().toISOString(), minutes);
    repo.updateTask(t.id, { status: "done" });
  };
  finish(30, 1);
  let a = analytics(30);
  assert.deepEqual([a.estimateRatio, a.estimateCount], [null, 1], "one quick task is no sample");
  assert.equal(estimateSentence(a.estimateRatio, a.estimateCount), null);
  finish(30, 1);
  finish(30, 1);
  a = analytics(30);
  assert.equal(a.estimateCount, 3);
  assert.equal(a.estimateRatio, 0.03);
  assert.equal(estimateSentence(a.estimateRatio, a.estimateCount), "Tasks take under a tenth of your estimate (3 tasks). Your estimates run long; trim them.");
  assert.equal(estimateSentence(0.45, 5), "Tasks take 0.45× your estimate (5 tasks). Your estimates run long; trim them.");
  assert.equal(estimateSentence(1.4, 12), "Tasks take 1.4× your estimate (12 tasks). Pad estimates or split tasks.");
  assert.equal(estimateSentence(1, 4), "Tasks take 1× your estimate (4 tasks), which is close.");
});

// ---------- areas-15: Log reading on a phone ----------

test("areas-15: Log reading gives the date a row of its own, at every width", () => {
  // The final re-verification found the 2fr/3fr row still clipped a prior-year date on desktop
  // ("Tue, Sep 30, 202" in 158px); tests/audit-final-areas.test.ts renders the form.
  const src = fs.readFileSync(path.join(ROOT, "src/app/projects/_components/LogReading.tsx"), "utf8");
  assert.doesNotMatch(src, /grid-cols-\[minmax\(0,2fr\)_minmax\(0,3fr\)\]/);
  assert.doesNotMatch(src, /"grid grid-cols-2 gap-3"/);
});

// ---------- areas-16: long names and extreme values ----------

test("areas-16: toasts clip a long message, readings compact huge values, and a percent change caps", () => {
  const project = "Areas Audit Startup with a very long name that keeps going ".repeat(2).trim();
  const message = `Added “Email TA” for tomorrow in ${project}`;
  const shown = clipMessage(message);
  assert.ok(shown.length <= 101, `${shown.length} characters`);
  assert.ok(shown.endsWith("…"));
  assert.equal(clipMessage("Added “Quiz 2”"), "Added “Quiz 2”");
  assert.equal(clipMessage(`Added “${"x".repeat(120)}”`).slice(-2), "…”", "a quote the cut leaves open is closed");
  assert.equal(fmtMetric("revenue", 1_000_000_000_000), "$1T");
  assert.equal(fmtMetric("users", 2_400_000), "2.4M");
  assert.equal(fmtMetric("revenue", 240), "$240");
  assert.equal(fmtMetric("users", 999_999), "999,999");
  assert.equal(fmtPercentChange(1_000_000_000_000, -50), "+999%+", "was +2000000000100%");
  assert.equal(percentChange(0.171), "17%");
  assert.equal(percentChange(9.99), "999%");
  assert.equal(percentChange(10), "999%+");
  // The breadcrumb's root keeps its width; the long title truncates instead.
  const html = renderToStaticMarkup(createElement(HeaderBar, { title: project, breadcrumb: [{ label: "Projects", href: "/projects" }] }));
  assert.match(html, /class="flex max-w-60 shrink-0 items-center gap-1\.5 max-md:hidden"/);
  assert.match(html, /<h1 class="truncate/);
});

test("areas-16: the Metrics chart's axis reads a trillion as $1T, in the metric's units", () => {
  const axis = metricAxis("revenue", [-50, 1_000_000_000_000])!;
  assert.deepEqual([1e12, 8e11, 2e11, 0, -2e11].map(axis), ["$1T", "$800B", "$200B", "$0", "−$200B"], "was 1,000,000,000,000 and no $");
  // Exact, so close ticks never print alike ("1M" twice for 1,000,000 and 1,005,000).
  assert.deepEqual([1_000_000, 1_005_000, 1_250_000, 500_000].map(metricAxis("users", [1_250_000])!), ["1M", "1.005M", "1.25M", "500K"]);
  // Below a million the chart keeps its own tick text (the step's decimals on every tick).
  assert.equal(metricAxis("revenue", [240, 380]), undefined);
  const tab = fs.readFileSync(path.join(ROOT, "src/app/projects/_components/MetricsTab.tsx"), "utf8");
  assert.match(tab, /tickFormat=\{metricAxis\(selected\.name, inRange\.map\(\(r\) => r\.value\)\)\}/);
});

// ---------- design_ux-6: project health never claims On track with nothing done ----------

test("design_ux-6: a project with nothing done is New for a week, then Stalled; never On track", () => {
  const open = [{ reschedule_count: 0, deadline: null }];
  const ago = (days: number) => sqliteNow(new Date(now.getTime() - days * 86_400_000));
  assert.deepEqual(projectHealth({ open, lastDoneAt: null, createdAt: ago(2) }, now), { tone: "none", label: "New, nothing done yet" }, "was On track");
  assert.deepEqual(projectHealth({ open: [], lastDoneAt: null, createdAt: ago(2) }, now), { tone: "none", label: "New, nothing done yet" }, "Up next already says No next step");
  assert.deepEqual(projectHealth({ open, lastDoneAt: null, createdAt: ago(30) }, now), { tone: "none", label: "Stalled", detail: "No task done yet." });
  assert.deepEqual(projectHealth({ open: [], lastDoneAt: null, createdAt: ago(30) }, now), { tone: "warn", label: "No next step" });
  assert.deepEqual(projectHealth({ open, lastDoneAt: ago(1), createdAt: ago(30) }, now), { tone: "good", label: "On track" });
  for (const created of [0, 3, 8, 40]) assert.notEqual(projectHealth({ open, lastDoneAt: null, createdAt: ago(created) }, now).label, "On track");
});

test("design_ux-6: the Health columns on Projects and Goals fit “New, nothing done yet” beside its dot", () => {
  // The label measures 135px at text-ui (13px); the dot and its gap take 12px. 128px clipped it to “New, nothing do…”.
  const row = fs.readFileSync(path.join(ROOT, "src/app/projects/_components/ProjectRow.tsx"), "utf8");
  const list = fs.readFileSync(path.join(ROOT, "src/app/goals/_components/GoalList.tsx"), "utf8");
  assert.match(row, /grid-cols-\[minmax\(0,240px\)_minmax\(0,1fr\)_152px_120px_72px_32px\]/);
  assert.match(row, /@max-\[920px\]:grid-cols-\[minmax\(0,200px\)_minmax\(0,1fr\)_152px_32px\]/);
  assert.match(list, /md:grid-cols-\[minmax\(0,1fr\)_64px_152px_120px\]/);
  assert.match(list, /@min-\[680px\]:md:grid-cols-\[minmax\(0,1fr\)_64px_72px_152px_120px_72px\]/);
  assert.doesNotMatch(row + list, /_128px_|_136px_/, "no narrower Health column left");
});

// ---------- design_ux-12: empty states state what the section holds ----------

test("design_ux-12: no slogan empty states", () => {
  const files = [
    "src/app/learning/_components/LearningPage.tsx",
    "src/app/learning/_components/Library.tsx",
    "src/app/projects/_components/ExperimentsTab.tsx",
    "src/app/projects/_components/OverviewTab.tsx",
    "src/app/projects/_components/MetricsTab.tsx",
    "src/app/goals/_components/GoalsPage.tsx",
  ];
  const all = files.map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n");
  for (const slogan of [
    "Learning sticks when it ships something.",
    "Every risky assumption should become a cheap test.",
    "Keep the queue short.",
    "Everything else gets ranked against them.",
    "Track one number that tells you this project is working.",
  ])
    assert.ok(!all.includes(slogan), slogan);
  for (const plain of ["No experiments yet.", "No goals yet.", "No resources yet.", "No readings yet."]) assert.ok(all.includes(plain), plain);
});
