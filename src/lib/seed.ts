import { db } from "./db";
import { getIntake } from "./onboarding";
import { DEFAULT_PROFILE, getProfile } from "./profile";
import * as repo from "./repo";
import { addDays, isoDate } from "./time";
import type { Assessment, Course, Goal, Project, Task } from "./types";

/*
 * Sample data ("Load sample data" on Today's first run and in Settings › Data). It only ever goes
 * into a truly empty database and never touches the profile or settings. Every row it adds is
 * listed in sample_rows, so "Remove sample data" takes back exactly those and nothing the person
 * added since.
 */

// ---------- Tables ----------

/** Tables that hold nothing the person made: settings (the profile is checked on its own), nudges, the sample registry, the assistant's token log. */
const BOOKKEEPING = new Set(["settings", "notifications", "sample_rows", "ai_usage"]);

/** Rows that are part of their parent row (a habit's ticks, an assessment's prep plan) and go with it. */
const PART_OF_PARENT = new Set(["habit_logs", "prep_steps"]);

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;
const json = (ids: Iterable<number>) => JSON.stringify([...ids]);

/** Every ordinary table, including ones added later; not virtual tables or their shadow tables. */
function tables(): string[] {
  const rows = db().prepare(`PRAGMA table_list`).all() as { schema: string; name: string; type: string }[];
  return rows.filter((t) => t.schema === "main" && t.type === "table" && !t.name.startsWith("sqlite_")).map((t) => t.name);
}

/** Tables keyed by an INTEGER PRIMARY KEY id, so (table, id) names one row for good. */
function idTables(): string[] {
  const keyed = (t: string) =>
    (db().prepare(`PRAGMA table_info(${q(t)})`).all() as { name: string; type: string; pk: number }[]).some(
      (c) => c.name === "id" && c.pk === 1 && c.type.toUpperCase() === "INTEGER",
    );
  return tables().filter((t) => !BOOKKEEPING.has(t) && keyed(t));
}

// ---------- Status ----------

/** Any profile field the person (or the setup interview) has set. */
function profileCustomised(): boolean {
  const profile = getProfile() as Record<string, unknown>;
  const defaults = DEFAULT_PROFILE as Record<string, unknown>;
  const set = (v: unknown) => v !== undefined && v !== null && v !== "";
  return [...new Set([...Object.keys(defaults), ...Object.keys(profile)])].some((k) =>
    k in defaults ? JSON.stringify(profile[k]) !== JSON.stringify(defaults[k]) : set(profile[k]),
  );
}

/**
 * Truly empty: no row in any table the person fills (tasks, goals, projects, courses, assessments,
 * memories, events, chat, documents, plans, habits, fitness, content, learning, startup metrics,
 * and any table added later), the profile untouched, and setup never started or skipped. Sample
 * data loads only then, so it never mixes with real data; Today and Settings offer it on this test.
 */
export function isDatabaseEmpty(): boolean {
  const intake = getIntake().status;
  if (intake !== "new" && intake !== "skipped") return false;
  if (profileCustomised()) return false;
  return tables().every((t) => BOOKKEEPING.has(t) || db().prepare(`SELECT 1 FROM ${q(t)} LIMIT 1`).get() === undefined);
}

/** The tagged rows still here, by table (the person may have deleted some by hand). */
function sampleRows(): Map<string, Set<number>> {
  const known = new Set(tables());
  const out = new Map<string, Set<number>>();
  for (const t of db().prepare(`SELECT DISTINCT table_name FROM sample_rows`).pluck().all() as string[]) {
    if (!known.has(t)) continue;
    const ids = db()
      .prepare(`SELECT id FROM ${q(t)} WHERE id IN (SELECT row_id FROM sample_rows WHERE table_name = ?)`)
      .pluck()
      .all(t) as number[];
    if (ids.length) out.set(t, new Set(ids));
  }
  return out;
}

/** True while any sample row is still here, so Remove sample data has something to take back. */
export function hasSampleData(): boolean {
  return sampleRows().size > 0;
}

/** What GET /api/seed answers: Load sample data applies when `empty`, Remove sample data when `loaded`. */
export type SampleStatus = { empty: boolean; loaded: boolean };

export function sampleStatus(): SampleStatus {
  return { empty: isDatabaseEmpty(), loaded: hasSampleData() };
}

// ---------- Load ----------

/**
 * Loads the sample data, dated around `now`, and tags every row it adds. Refuses (false, nothing
 * written) unless the database is truly empty, whatever the page showed. Never touches the profile.
 */
export function seed(now = new Date()): boolean {
  return db().transaction(() => {
    if (!isDatabaseEmpty()) return false;
    // No sample row survives in an empty database: entries left are for rows deleted by hand.
    db().prepare(`DELETE FROM sample_rows`).run();
    const before = new Map(idTables().map((t) => [t, db().prepare(`SELECT COALESCE(MAX(id), 0) FROM ${q(t)}`).pluck().get() as number]));
    insertSample(now);
    // All of it ran in this transaction on the one connection, so every row past a table's old
    // maximum id is a sample row: the tasks and the activity their creation logged alike.
    for (const [t, max] of before) {
      db().prepare(`INSERT OR IGNORE INTO sample_rows (table_name, row_id) SELECT ?, id FROM ${q(t)} WHERE id > ?`).run(t, max);
    }
    return true;
  })();
}

/** The first date on or after `from` that falls on one of `weekdays` (0 = Sunday). */
function nextOn(from: Date, weekdays: number[]): Date {
  let day = from;
  while (!weekdays.includes(day.getDay())) day = addDays(day, 1);
  return day;
}

/** The sample person: a CS student building a startup, matching the product spec. Classes fall on their weekdays. */
function insertSample(now: Date) {
  const d = (n: number) => isoDate(addDays(now, n));
  const CSC_DAYS = [1, 3]; // Mon/Wed 10:00–11:30
  const MAT_DAYS = [2, 4]; // Tue/Thu 13:00–14:00
  const midterm = isoDate(nextOn(addDays(now, 4), CSC_DAYS));
  const quiz = isoDate(nextOn(addDays(now, 2), MAT_DAYS));

  const g = (title: string, area: string, priority: number, progress: number, target_date?: string) =>
    repo.insert<Goal>("goals", { title, area, priority, progress, target_date });
  const gAI = g("Become an AI engineer", "career", 1, 25, d(240));
  const gStartup = g("Build a profitable startup", "business", 2, 15);
  const gGrad = g("Graduate successfully", "education", 1, 60);
  const gFit = g("Reach fitness goal", "health", 3, 10);
  const gBrand = g("Build an online audience", "brand", 4, 5);

  const p = (name: string, kind: string, priority: number, goal_id: number, extra: Record<string, unknown> = {}) =>
    repo.insert<Project>("projects", { name, kind, priority, goal_id, ...extra });
  const pZamon = p("ZamonPrep", "startup", 2, gStartup.id, { current_focus: "User retention", next_action: "Interview 3 churned users" });
  const pAI = p("AI Engineering", "learning", 1, gAI.id, { current_focus: "LLM inference", next_action: "Set up vLLM locally" });
  const pContent = p("YouTube channel", "content", 4, gBrand.id, { next_action: "Script first video" });
  const pUni = p("University", "university", 1, gGrad.id);

  const csc = repo.insert<Course>("courses", { code: "CSC 263", name: "Data Structures & Analysis", professor: "Prof. Lee", schedule: "Mon/Wed 10:00–11:30", difficulty: 4, target_grade: 80, project_id: pUni.id });
  const mat = repo.insert<Course>("courses", { code: "MAT 223", name: "Linear Algebra", professor: "Prof. Ahmed", schedule: "Tue/Thu 13:00–14:00", difficulty: 3, target_grade: 75, project_id: pUni.id });
  repo.insert<Assessment>("assessments", { course_id: csc.id, kind: "assignment", title: "A1 — Heaps", weight: 10, grade: 78, status: "graded" });
  // The midterm and the quiz sit in their course's class slot, so never on a weekend.
  const cscMid = repo.insert<Assessment>("assessments", { course_id: csc.id, kind: "exam", title: "Midterm", due_at: `${midterm}T10:00`, weight: 30, topics: "Chapters 4–6: heaps, BSTs, hashing" });
  const cscA2 = repo.insert<Assessment>("assessments", { course_id: csc.id, kind: "assignment", title: "A2 — Hash tables", due_at: `${d(9)}T23:59`, weight: 10 });
  repo.insert<Assessment>("assessments", { course_id: mat.id, kind: "quiz", title: "Quiz 3", due_at: `${quiz}T13:00`, weight: 5, topics: "Eigenvalues" });

  const t = (title: string, extra: Record<string, unknown>) => repo.createTask({ title, ...extra }) as Task;
  t("Study CSC — Chapter 5 (BSTs)", { course_id: csc.id, assessment_id: cscMid.id, project_id: pUni.id, priority: 2, estimate_min: 50, energy: "high", deadline: midterm });
  t("CSC A2 — implement hash table", { course_id: csc.id, assessment_id: cscA2.id, project_id: pUni.id, priority: 2, estimate_min: 120, energy: "high", deadline: d(9) });
  t("Review eigenvalue problems for MAT quiz", { course_id: mat.id, project_id: pUni.id, priority: 3, estimate_min: 40, energy: "medium", deadline: quiz });
  const vllm = t("Set up vLLM locally", { project_id: pAI.id, goal_id: gAI.id, priority: 2, estimate_min: 60, energy: "high" });
  t("Build inference endpoint on vLLM", { project_id: pAI.id, goal_id: gAI.id, priority: 2, estimate_min: 90, energy: "high", depends_on: vllm.id });
  const val = t("Start startup validation: list 5 potential customers", { project_id: pZamon.id, goal_id: gStartup.id, priority: 2, estimate_min: 20, energy: "low", scheduled_for: d(0) });
  db().prepare("UPDATE tasks SET reschedule_count = 4 WHERE id = ?").run(val.id);
  t("Interview 3 churned ZamonPrep users", { project_id: pZamon.id, goal_id: gStartup.id, priority: 3, estimate_min: 60, energy: "medium" });
  t("Email Prof. Lee about midterm coverage", { course_id: csc.id, project_id: pUni.id, priority: 3, estimate_min: 10, energy: "low", deadline: d(1) });
  t("Gym — upper body", { goal_id: gFit.id, priority: 3, estimate_min: 60, energy: "medium", scheduled_for: d(0) });
  t("Script first YouTube video", { project_id: pContent.id, goal_id: gBrand.id, priority: 4, estimate_min: 45, energy: "medium" });

  // This week's classes, on the course's own days (the schedule above), from today on.
  for (const day of [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(now, n))) {
    const date = isoDate(day);
    if (CSC_DAYS.includes(day.getDay())) repo.insert("events", { title: "CSC 263 lecture", start_at: `${date}T10:00`, end_at: `${date}T11:30`, kind: "class" });
    if (MAT_DAYS.includes(day.getDay())) repo.insert("events", { title: "MAT 223 tutorial", start_at: `${date}T13:00`, end_at: `${date}T14:00`, kind: "class" });
  }

  // Memories speak to the person, as the assistant reads them back.
  repo.insert("memories", { type: "preference", content: "You do your best deep work in the morning and prefer 45–90 minute focus sessions.", importance: 0.85 });
  repo.insert("memories", { type: "behavior_pattern", content: "You tend to put off startup validation work and drift to passive learning (watching tutorials) instead of building.", importance: 0.8 });
  repo.insert("memories", { type: "decision", content: "You decided to put AI engineering ahead of new startup ideas this semester. ZamonPrep stays in maintenance and validation mode.", importance: 0.75, project_id: pZamon.id });

  // Habits, fitness, content, learning and the startup workspace, linked to the sample goals and
  // projects by id (never looked up by name, which could find one of the person's own).
  const habit = (name: string, cadence: string, target_per_week: number, goal_id?: number) =>
    repo.insert<{ id: number }>("habits", { name, cadence, target_per_week, goal_id });
  const tick = db().prepare(`INSERT OR IGNORE INTO habit_logs (habit_id, date) VALUES (?, ?)`);
  const read = habit("Read 20 minutes", "daily", 7, gAI.id);
  const gym = habit("Gym", "weekly", 3, gFit.id);
  habit("Plan tomorrow before bed", "daily", 7);
  for (const n of [-1, -2, -3, -5]) tick.run(read.id, d(n));
  tick.run(gym.id, d(-6));

  repo.insert("workouts", { date: d(-6), kind: "strength", title: "Upper body", duration_min: 55, intensity: "moderate", exercises: "Bench 3×8 @ 60kg, Rows 3×10, Pull-ups 3×6" });
  repo.insert("workouts", { date: d(-10), kind: "cardio", title: "5k run", duration_min: 32, intensity: "moderate" });
  [[-28, 74.2], [-21, 73.9], [-14, 73.6], [-7, 73.8], [-1, 73.3]].forEach(([n, w]) => repo.insert("body_metrics", { date: d(n), weight: w }));
  repo.insert("nutrition_logs", { date: d(-1), calories: 2350, protein: 120 });
  repo.insert("nutrition_logs", { date: d(-2), calories: 2100, protein: 95 });

  const c = (title: string, extra: Record<string, unknown>) => repo.insert("content_items", { title, project_id: pContent.id, ...extra });
  c("I deployed an LLM on my laptop — here's what broke", { status: "idea", platform: "youtube", hook: "I tried to run a 7B model locally and my laptop nearly took off.", topic: "LLM inference" });
  c("3 things I learned building an edtech startup as a student", { status: "scripting", platform: "youtube", hook: "Nobody tells you that students won't pay for features.", topic: "startups", publish_date: d(5) });
  c("Study system for exam week", { status: "idea", platform: "tiktok", hook: "This is how I study for 3 exams in 5 days without burning out." });
  c("Why I stopped watching tutorials", { status: "published", platform: "youtube", views: 1240, likes: 87, comments: 14, publish_date: d(-12) });

  repo.insert("skills", { name: "LLM inference (vLLM)", area: "AI engineering", level: 1, target_level: 4, project_id: pAI.id });
  repo.insert("skills", { name: "Docker", area: "AI engineering", level: 2, target_level: 4, project_id: pAI.id });
  repo.insert("skills", { name: "Quantization", area: "AI engineering", level: 0, target_level: 3, project_id: pAI.id });
  repo.insert("skills", { name: "Customer interviews", area: "Startups", level: 1, target_level: 3, project_id: pZamon.id });
  repo.insert("resources", { title: "vLLM documentation — Quickstart", url: "https://docs.vllm.ai", kind: "docs", status: "active", project_id: pAI.id });
  repo.insert("resources", { title: "The Mom Test", kind: "book", status: "queued", project_id: pZamon.id });

  [[-28, 310, 0], [-21, 342, 120], [-14, 365, 180], [-7, 371, 180], [0, 380, 240]].forEach(([n, users, revenue]) => {
    repo.insert("metrics", { project_id: pZamon.id, name: "users", value: users, date: d(n) });
    repo.insert("metrics", { project_id: pZamon.id, name: "revenue", value: revenue, date: d(n) });
  });
  repo.insert("experiments", { project_id: pZamon.id, hypothesis: "Churned users left because mock tests didn't match the real exam format", kind: "validation", status: "running", metric: "≥3 of 5 interviewees name format mismatch", channel: "Telegram DMs", started_at: d(-3) });
  repo.insert("experiments", { project_id: pZamon.id, hypothesis: "A free diagnostic test converts visitors to signups at ≥15%", kind: "growth", status: "planned", metric: "signup rate on the landing page reaches 15%", channel: "Landing page" });
}

// ---------- Remove ----------

/** What removal did: sample rows deleted, and sample rows kept because something of the person's needs them. */
export type SampleRemoval = { removed: number; kept: number };

/** A foreign key whose child rows go with (or block deleting) the parent: anything but SET NULL. */
type HoldingRef = { child: string; column: string; parent: string; nullable: boolean };

function holdingRefs(): HoldingRef[] {
  const refs: HoldingRef[] = [];
  for (const child of tables()) {
    if (PART_OF_PARENT.has(child) || BOOKKEEPING.has(child)) continue;
    const cols = db().prepare(`PRAGMA table_info(${q(child)})`).all() as { name: string; notnull: number }[];
    for (const fk of db().prepare(`PRAGMA foreign_key_list(${q(child)})`).all() as { table: string; from: string; on_delete: string }[]) {
      if (fk.on_delete === "SET NULL" || fk.on_delete === "SET DEFAULT") continue;
      refs.push({ child, column: fk.from, parent: fk.table, nullable: !cols.find((c) => c.name === fk.from)?.notnull });
    }
  }
  return refs;
}

/** Drops plan blocks for these tasks; each plan keeps its other blocks. */
function dropPlanBlocks(taskIds: ReadonlySet<number>) {
  if (!taskIds.size) return;
  for (const plan of db().prepare(`SELECT id, blocks FROM plans`).all() as { id: number; blocks: string }[]) {
    let blocks: unknown;
    try {
      blocks = JSON.parse(plan.blocks);
    } catch {
      continue;
    }
    if (!Array.isArray(blocks)) continue;
    const left = blocks.filter((b: { task_id?: number | null } | null) => b?.task_id == null || !taskIds.has(b.task_id));
    if (left.length !== blocks.length) db().prepare(`UPDATE plans SET blocks = ? WHERE id = ?`).run(JSON.stringify(left), plan.id);
  }
}

const total = (rows: Map<string, Set<number>>) => [...rows.values()].reduce((n, ids) => n + ids.size, 0);

/**
 * Removes the sample data: every tagged row still here, and nothing the person added since.
 * - What belongs to a sample row goes with it: a sample habit's ticks, a sample assessment's prep
 *   steps, the log entries, focus sessions, nudges and plan blocks of a sample task, and the log
 *   entries that describe a sample workout or book (as repo.remove takes them).
 * - A row of theirs that only points at a sample row stays, unlinked: a task or memory on a sample
 *   project or course.
 * - A sample row that something of theirs can't exist without stays and becomes theirs: the sample
 *   project they logged a real metric on, the sample course they added an assessment to.
 * The registry is cleared, so hasSampleData() is false afterwards.
 */
export function removeSampleData(): SampleRemoval {
  return db().transaction((): SampleRemoval => {
    const doomed = sampleRows();
    const found = total(doomed);
    const refs = holdingRefs();

    // Keep each sample row that a row staying behind can't exist without. Keeping one can hold its
    // own parent in turn, so repeat until nothing changes.
    for (let changed = true; changed; ) {
      changed = false;
      for (const r of refs) {
        const parents = doomed.get(r.parent);
        if (r.nullable || !parents?.size) continue;
        const going = doomed.get(r.child);
        const children = db()
          .prepare(`SELECT rowid AS id, ${q(r.column)} AS ref FROM ${q(r.child)} WHERE ${q(r.column)} IN (SELECT value FROM json_each(?))`)
          .all(json(parents)) as { id: number; ref: number }[];
        for (const c of children) if (!going?.has(c.id) && parents.delete(c.ref)) changed = true;
      }
    }
    // A row of theirs that would go with a removed parent but can stand alone (a memory the
    // assistant filed on a sample course) is unlinked instead.
    for (const r of refs) {
      const parents = doomed.get(r.parent);
      if (!r.nullable || !parents?.size) continue;
      db()
        .prepare(`UPDATE ${q(r.child)} SET ${q(r.column)} = NULL WHERE ${q(r.column)} IN (SELECT value FROM json_each(?)) AND rowid NOT IN (SELECT value FROM json_each(?))`)
        .run(json(parents), json(doomed.get(r.child) ?? []));
    }

    // What belongs to a sample task but has no foreign key to take it along.
    const tasks = doomed.get("tasks") ?? new Set<number>();
    for (const table of ["activity", "focus_sessions", "notifications"]) {
      db().prepare(`DELETE FROM ${table} WHERE task_id IN (SELECT value FROM json_each(?))`).run(json(tasks));
    }
    for (const id of doomed.get("assessments") ?? []) db().prepare(`DELETE FROM notifications WHERE key LIKE ?`).run(`exam:${id}:%`);
    dropPlanBlocks(tasks);

    // Rows may reference each other in any order; check the keys once, at the end. A record goes
    // the way deleting it by hand does (repo.remove), so what describes it goes too: a sample
    // workout's log entry, the "finished" entry of a sample book they moved to Done.
    db().pragma("defer_foreign_keys = ON");
    const records = new Set<string>(repo.TABLES);
    for (const [t, ids] of doomed) {
      if (records.has(t)) for (const id of ids) repo.remove(t as repo.Table, id);
      else db().prepare(`DELETE FROM ${q(t)} WHERE id IN (SELECT value FROM json_each(?))`).run(json(ids));
    }
    db().prepare(`DELETE FROM sample_rows`).run();
    const removed = total(doomed);
    return { removed, kept: found - removed };
  })();
}
