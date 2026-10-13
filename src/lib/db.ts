import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

const DATA_DIR = path.join(process.cwd(), "data");
/** The database file; files that belong with the data (lib/app-token's key) sit next to it. */
export const DB_PATH = process.env.PERSONAL_OS_DB ?? path.join(DATA_DIR, "personal-os.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  area TEXT NOT NULL DEFAULT 'career',          -- career, business, education, health, brand, personal
  priority INTEGER NOT NULL DEFAULT 3,          -- 1 (highest) .. 5
  target_date TEXT,
  progress INTEGER NOT NULL DEFAULT 0,          -- 0..100
  status TEXT NOT NULL DEFAULT 'active',        -- active, paused, done, dropped
  parent_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'personal',        -- startup, learning, content, university, personal
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active',        -- active, paused, done, archived
  priority INTEGER NOT NULL DEFAULT 3,
  goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  current_focus TEXT,
  next_action TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT,
  name TEXT NOT NULL,
  professor TEXT,
  schedule TEXT,
  location TEXT,
  difficulty INTEGER NOT NULL DEFAULT 3,        -- 1..5
  target_grade REAL,
  notes TEXT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS assessments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'assignment',      -- assignment, exam, quiz, presentation, project
  title TEXT NOT NULL,
  due_at TEXT,
  weight REAL,                                  -- percent of final grade
  grade REAL,                                   -- percent scored, null = not graded yet
  topics TEXT,
  status TEXT NOT NULL DEFAULT 'upcoming',      -- upcoming, done, graded
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
  assessment_id INTEGER REFERENCES assessments(id) ON DELETE SET NULL,
  category TEXT,
  priority INTEGER NOT NULL DEFAULT 3,          -- 1 (highest) .. 5
  deadline TEXT,                                -- ISO date or datetime
  scheduled_for TEXT,                           -- ISO date the user plans to do it
  estimate_min INTEGER,
  difficulty INTEGER,                           -- 1..5
  energy TEXT,                                  -- low, medium, high
  status TEXT NOT NULL DEFAULT 'todo',          -- todo, in_progress, done, cancelled
  depends_on INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  recurrence TEXT,
  ai_notes TEXT,
  reschedule_count INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT,
  location TEXT,
  kind TEXT NOT NULL DEFAULT 'event',           -- class, meeting, event, block
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,                           -- preference, goal, decision, fact, lesson, project_context, behavior_pattern, commitment
  content TEXT NOT NULL,
  importance REAL NOT NULL DEFAULT 0.5,         -- 0..1
  source TEXT NOT NULL DEFAULT 'user',          -- user, ai
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_confirmed TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                           -- task_created, task_completed, task_deferred, note, review, plan ...
  summary TEXT NOT NULL,
  task_id INTEGER,
  project_id INTEGER,
  minutes INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,                    -- YYYY-MM-DD
  blocks TEXT NOT NULL,                         -- JSON [{start,end,title,task_id?,kind}]
  summary TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL,                           -- user, assistant
  content TEXT NOT NULL,
  actions TEXT,                                 -- JSON summary of tool actions taken
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS pending_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool TEXT NOT NULL,
  input TEXT NOT NULL,                          -- JSON
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',       -- pending, approved, rejected
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ---------- Focus / time tracking ----------
CREATE TABLE IF NOT EXISTS focus_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  label TEXT,
  planned_min INTEGER,
  started_at TEXT NOT NULL,                     -- ISO
  ended_at TEXT,
  minutes INTEGER,
  outcome TEXT                                  -- completed, stopped
);

-- ---------- Habits ----------
CREATE TABLE IF NOT EXISTS habits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  cadence TEXT NOT NULL DEFAULT 'daily',        -- daily, weekly
  target_per_week INTEGER NOT NULL DEFAULT 7,
  goal_id INTEGER REFERENCES goals(id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS habit_logs (
  habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  PRIMARY KEY (habit_id, date)
);

-- ---------- Calendar sources / notifications ----------
CREATE TABLE IF NOT EXISTS calendar_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  last_synced TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- A calendar imported from a downloaded .ics file (its source's url is "file:<name>"): the file's
-- text, read again at every sync so the window moves on, and replaced by importing a new file.
CREATE TABLE IF NOT EXISTS calendar_files (
  source_id INTEGER PRIMARY KEY REFERENCES calendar_sources(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  ics TEXT NOT NULL,
  imported_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,                     -- dedupe key
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  url TEXT,
  task_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at TEXT,
  dismissed INTEGER NOT NULL DEFAULT 0
);

-- ---------- Startup workspace ----------
CREATE TABLE IF NOT EXISTS metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                           -- revenue, users, customers, conversion, costs, …
  value REAL NOT NULL,
  date TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS experiments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  hypothesis TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'validation',      -- validation, product, growth, marketing, pricing
  channel TEXT,
  metric TEXT,                                  -- what decides success
  status TEXT NOT NULL DEFAULT 'planned',       -- planned, running, done, abandoned
  result TEXT,
  learning TEXT,
  started_at TEXT,
  ended_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------- Content ----------
CREATE TABLE IF NOT EXISTS content_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  hook TEXT,
  topic TEXT,
  script TEXT,
  platform TEXT,                                -- youtube, tiktok, instagram, x, linkedin, blog, …
  status TEXT NOT NULL DEFAULT 'idea',          -- idea, scripting, filming, editing, scheduled, published
  publish_date TEXT,
  url TEXT,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  notes TEXT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------- Learning ----------
CREATE TABLE IF NOT EXISTS skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  area TEXT,
  level INTEGER NOT NULL DEFAULT 0,             -- 0..5
  target_level INTEGER NOT NULL DEFAULT 3,
  notes TEXT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  url TEXT,
  kind TEXT NOT NULL DEFAULT 'article',         -- course, book, video, article, docs, paper
  status TEXT NOT NULL DEFAULT 'queued',        -- queued, active, done, dropped
  skill_id INTEGER REFERENCES skills(id) ON DELETE SET NULL,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------- Documents (uploaded syllabi) ----------
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'syllabus',
  course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  path TEXT NOT NULL,                           -- file under data/uploads
  status TEXT NOT NULL DEFAULT 'processing',    -- processing, imported, failed, undone
  summary TEXT,
  result TEXT,                                  -- JSON: what was created/updated (for undo)
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------- Prep plans (steps toward an assessment, scheduled as tasks when they come near) ----------
CREATE TABLE IF NOT EXISTS prep_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assessment_id INTEGER NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,          -- order within the plan, earliest first
  title TEXT NOT NULL,
  days_before INTEGER NOT NULL,                 -- planned day = due date − days_before
  estimate_min INTEGER,
  energy TEXT,                                  -- low, medium, high
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  scheduled_at TEXT,                            -- when it became a task (or was skipped as too late); null = waiting
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_prep_steps_assessment ON prep_steps(assessment_id);

-- ---------- Fitness ----------
CREATE TABLE IF NOT EXISTS workouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'strength',        -- strength, cardio, sport, mobility, other
  title TEXT,
  duration_min INTEGER,
  intensity TEXT,                               -- easy, moderate, hard
  exercises TEXT,                               -- free text: "Bench 3x8 60kg, Rows 3x10 …"
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS body_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  weight REAL,
  body_fat REAL,
  waist REAL,
  chest REAL,
  arms REAL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS nutrition_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  calories INTEGER,
  protein INTEGER,
  water_l REAL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------- Sample data (every row Load sample data added, so Remove sample data takes exactly those) ----------
CREATE TABLE IF NOT EXISTS sample_rows (
  table_name TEXT NOT NULL,
  row_id INTEGER NOT NULL,
  PRIMARY KEY (table_name, row_id)
);

-- ---------- Assistant usage (one row per Claude request, lib/ai/usage.ts; Settings shows the spend) ----------
CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,                         -- chat, scheduler, prep, syllabus
  mode TEXT,                                    -- the chat mode (plan, capture …)
  model TEXT NOT NULL,                          -- the model that answered
  step INTEGER,                                 -- the request's place in its turn's tool loop, from 1
  input_tokens INTEGER NOT NULL DEFAULT 0,      -- uncached input
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_1h_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage(created_at);
`;

/** Columns added after the first release; applied to existing databases. */
const ADDED_COLUMNS: [table: string, column: string, def: string][] = [
  ["events", "source_id", "INTEGER REFERENCES calendar_sources(id) ON DELETE CASCADE"],
  ["events", "uid", "TEXT"],
  ["events", "notes", "TEXT"],
  ["memories", "project_id", "INTEGER REFERENCES projects(id) ON DELETE SET NULL"],
  ["memories", "course_id", "INTEGER REFERENCES courses(id) ON DELETE CASCADE"],
  ["notifications", "expires_at", "TEXT"],
  ["notifications", "meta", "TEXT"],
  // When the assistant last planned prep for it (with or without steps); null = never planned.
  ["assessments", "prep_planned_at", "TEXT"],
  // Who added the task: 'assistant' for the assistant's tools; null = the person (or before this).
  ["tasks", "created_by", "TEXT"],
  // An approved delete's snapshot (lib/undo.ts DeleteSnapshot JSON), so its Undo can put it back.
  ["pending_actions", "undo", "TEXT"],
  // A repeating task's rhythm (lib/recurrence.ts): the day its series counts from, and the days from
  // the Do on day to the deadline. Copied to every occurrence; moving one occurrence keeps them.
  ["tasks", "recurrence_anchor", "TEXT"],
  ["tasks", "recurrence_due_offset", "INTEGER"],
  // A forgotten timer's real length in minutes when only part of it was counted (lib/focus.ts).
  ["focus_sessions", "capped_from", "INTEGER"],
  // The record an activity row is about ("workouts", 12), so it follows that record's edits and deletes.
  ["activity", "ref_table", "TEXT"],
  ["activity", "ref_id", "INTEGER"],
  // A task finished without tracked time: its estimate, kept apart from minutes (which are tracked).
  ["activity", "estimate_min", "INTEGER"],
  // Blocks taken off this plan when their task moved to a later day ({task_id: blocks}), put back if it returns.
  ["plans", "held_blocks", "TEXT"],
  // A syllabus file's SHA-256, so the same file imported again is recognised without reading it twice.
  ["documents", "sha256", "TEXT"],
  // The range a syllabus gave instead of a day ("2026-10-19/2026-10-23"): due_at is then provisional
  // until someone sets the real date, which clears it. Null = the date is the stated one.
  ["assessments", "due_window", "TEXT"],
  // The course an event belongs to: a synced class whose title carries the course's code, or a
  // class the app made from a syllabus. Null for everything else.
  ["events", "course_id", "INTEGER REFERENCES courses(id) ON DELETE SET NULL"],
  // The series date a repeating task's occurrence stands for (lib/recurrence.ts). Moving the
  // occurrence by hand keeps it, so finishing it early or late never makes a second copy of a date.
  ["tasks", "recurrence_slot", "TEXT"],
  // The student's own sections where a course offers several of a kind ("PRA0102", "LEC0101
  // TUT0103"; lib/timetable). Null until chosen: only those sections' meetings become classes.
  ["courses", "section", "TEXT"],
  // What made a local event: 'syllabus' for a class made from its course's schedule (lib/classes),
  // which rewrites those rows when the schedule changes. Null for everything else.
  ["events", "origin", "TEXT"],
  // When prep retired this step because its item was done, graded or over (lib/prep retirePrep):
  // the stamp it closed the step, or cancelled its untouched task, with. Reopening the item brings
  // back exactly those steps. Null for a step closed for any other reason.
  ["prep_steps", "retired_at", "TEXT"],
  // Who wrote an activity row: 'scheduler' for a plan saved by an automatic run (lib/scheduler), so
  // over-planning (lib/patterns) counts only the person's plans. Null = the person (or before this).
  ["activity", "created_by", "TEXT"],
];

function migrate(db: Database.Database) {
  db.exec(SCHEMA);
  for (const [table, column, def] of ADDED_COLUMNS) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_events_source_uid ON events(source_id, uid) WHERE source_id IS NOT NULL`);
  // Task lists read each finished task's minutes from these (repo MINUTES_SPENT), Review reads by kind and time.
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_focus_task ON focus_sessions(task_id);
    CREATE INDEX IF NOT EXISTS idx_focus_open ON focus_sessions(id) WHERE ended_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_activity_task ON activity(task_id, kind);
    CREATE INDEX IF NOT EXISTS idx_activity_kind_created ON activity(kind, created_at);
    CREATE INDEX IF NOT EXISTS idx_activity_ref ON activity(ref_table, ref_id);
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_documents_sha256 ON documents(sha256) WHERE sha256 IS NOT NULL`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_events_origin ON events(origin, course_id) WHERE origin IS NOT NULL`);
}

declare global {
  var __personalOsDb: Database.Database | undefined;
}

function open(): Database.Database {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  return db;
}

let migrated = false;

/** Singleton connection; survives Next dev hot reloads. Migrations run once per module load. */
export function db(): Database.Database {
  if (!globalThis.__personalOsDb) globalThis.__personalOsDb = open();
  if (!migrated) {
    migrate(globalThis.__personalOsDb);
    migrated = true;
  }
  return globalThis.__personalOsDb;
}

