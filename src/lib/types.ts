export type Goal = {
  id: number;
  title: string;
  description: string | null;
  area: string;
  priority: number;
  target_date: string | null;
  progress: number;
  status: string;
  parent_id: number | null;
  created_at: string;
  updated_at: string;
};

export type Project = {
  id: number;
  name: string;
  kind: string;
  description: string | null;
  status: string;
  priority: number;
  goal_id: number | null;
  current_focus: string | null;
  next_action: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type Course = {
  id: number;
  code: string | null;
  name: string;
  professor: string | null;
  schedule: string | null;
  location: string | null;
  difficulty: number;
  target_grade: number | null;
  notes: string | null;
  project_id: number | null;
  /** The student's own sections where the course offers several of a kind ("PRA0102"; lib/timetable). */
  section?: string | null;
  created_at: string;
};

export type Assessment = {
  id: number;
  course_id: number;
  kind: string;
  title: string;
  due_at: string | null;
  weight: number | null;
  grade: number | null;
  topics: string | null;
  status: string;
  notes: string | null;
  /** When the assistant planned prep for it (steps or none); null = never planned. */
  prep_planned_at?: string | null;
  /**
   * The range the syllabus gave instead of a day, "YYYY-MM-DD/YYYY-MM-DD": due_at is then a
   * provisional day inside it until someone sets the real date. Null = due_at is the stated date.
   */
  due_window?: string | null;
  created_at: string;
};

export type Task = {
  id: number;
  title: string;
  description: string | null;
  project_id: number | null;
  goal_id: number | null;
  course_id: number | null;
  assessment_id: number | null;
  category: string | null;
  priority: number;
  deadline: string | null;
  scheduled_for: string | null;
  estimate_min: number | null;
  difficulty: number | null;
  energy: string | null;
  status: string;
  depends_on: number | null;
  recurrence: string | null;
  ai_notes: string | null;
  reschedule_count: number;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  /** Read only, on list reads of finished tasks: focus minutes, else the completion's logged minutes. */
  minutes_spent?: number | null;
  /** A repeating task's rhythm (lib/recurrence.ts): the day its series counts from, and the Do on day to deadline distance. */
  recurrence_anchor?: string | null;
  recurrence_due_offset?: number | null;
  /** The series date this occurrence stands for; moving it by hand keeps this. */
  recurrence_slot?: string | null;
  /** "assistant" when the assistant added it (Inspector: "Added by the assistant"); null = the person. */
  created_by?: string | null;
};

export type CalendarEvent = {
  id: number;
  title: string;
  start_at: string;
  end_at: string | null;
  location: string | null;
  kind: string;
  notes: string | null;
  source_id: number | null;
  uid: string | null;
  /** The course a class belongs to (lib/calendar links synced classes by their code). */
  course_id?: number | null;
  /** 'syllabus' for a class made from its course's schedule (lib/classes); null otherwise. */
  origin?: string | null;
  created_at: string;
};

export type CalendarSource = {
  id: number;
  name: string;
  url: string;
  last_synced: string | null;
  last_error: string | null;
  created_at: string;
};

export type FocusSession = {
  id: number;
  task_id: number | null;
  project_id: number | null;
  label: string | null;
  planned_min: number | null;
  started_at: string;
  ended_at: string | null;
  minutes: number | null;
  outcome: string | null;
  /** Set when a forgotten timer was capped: how long it really ran, of which `minutes` counted. */
  capped_from?: number | null;
};

/**
 * What GET /api/shell returns (docs/DESIGN.md §3.11): sidebar counts, the inbox badge, the running
 * focus session and assistant status. The shell polls it every 30s while the tab is visible.
 */
export type ShellData = {
  counts: { today: number; tasks: number };
  inbox: { unread: number; pending: number };
  focus: (FocusSession & { task_title: string | null }) | null;
  doneToday: number;
  /**
   * The free window the ranking uses right now (calendar events and plan commitments, until the
   * workday ends): its start and end ("YYYY-MM-DDTHH:MM") and minutes. Before the workday it starts
   * when the workday does; null after the workday (lib/day).
   */
  freeWindow?: { start?: string; end: string; minutes: number } | null;
  hasApiKey: boolean;
  model: string;
  /** The setup interview (/welcome): where it stands and how many of its topics are covered. */
  setup?: { status: "new" | "active" | "done" | "skipped"; covered: number; topics: number };
};

export type Habit = {
  id: number;
  name: string;
  cadence: "daily" | "weekly";
  target_per_week: number;
  goal_id: number | null;
  active: number;
  created_at: string;
};

/**
 * `day` is the "YYYY-MM-DD" the statuses are for (lib/day dayKey): until the day rolls over (04:00)
 * the night still counts for the day before, so `doneToday`, `last7` and `thisWeek` are that day's.
 * `training`: a logged workout checks this habit off (repo workoutHabits), so ticking it offers to
 * log the workout and counts as today's session for the workout gap.
 */
export type HabitStatus = Habit & { day?: string; doneToday: boolean; streak: number; thisWeek: number; last7: boolean[]; training?: boolean };

/** What a nudge carries besides its copy: the pattern it reports, or the request its action sends. */
export type NotificationMeta = {
  /** A pattern nudge's signal kind ("untouched_big_task"), for its icon. */
  signal?: string;
  /** The assistant request behind the nudge's action ("Study plan"). */
  ask?: { label: string; message: string; mode: string };
};

export type AppNotification = {
  id: number;
  key: string;
  kind: string;
  title: string;
  body: string | null;
  url: string | null;
  task_id: number | null;
  created_at: string;
  read_at: string | null;
  dismissed: number;
  /** Local "YYYY-MM-DDTHH:MM" after which the nudge no longer holds (a free window's end). */
  expires_at?: string | null;
  meta?: NotificationMeta | null;
  /** The linked task's status and estimate when listed, so the row's verb matches the task. */
  task_status?: Task["status"] | null;
  task_estimate?: number | null;
};

export type Metric = { id: number; project_id: number; name: string; value: number; date: string; note: string | null; created_at: string };

export type Experiment = {
  id: number;
  project_id: number;
  hypothesis: string;
  kind: string;
  channel: string | null;
  metric: string | null;
  status: string;
  result: string | null;
  learning: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
};

export const CONTENT_STATUSES = ["idea", "scripting", "filming", "editing", "scheduled", "published"] as const;

export type ContentItem = {
  id: number;
  title: string;
  hook: string | null;
  topic: string | null;
  script: string | null;
  platform: string | null;
  status: (typeof CONTENT_STATUSES)[number];
  publish_date: string | null;
  url: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  notes: string | null;
  project_id: number | null;
  created_at: string;
  updated_at: string;
};

export type Skill = {
  id: number;
  name: string;
  area: string | null;
  level: number;
  target_level: number;
  notes: string | null;
  project_id: number | null;
  created_at: string;
};

export type Resource = {
  id: number;
  title: string;
  url: string | null;
  kind: string;
  status: string;
  skill_id: number | null;
  project_id: number | null;
  notes: string | null;
  created_at: string;
};

export type Workout = {
  id: number;
  date: string;
  kind: string;
  title: string | null;
  duration_min: number | null;
  intensity: string | null;
  exercises: string | null;
  notes: string | null;
  created_at: string;
};

export type BodyMetric = {
  id: number;
  date: string;
  weight: number | null;
  body_fat: number | null;
  waist: number | null;
  chest: number | null;
  arms: number | null;
  notes: string | null;
  created_at: string;
};

export type NutritionLog = { id: number; date: string; calories: number | null; protein: number | null; water_l: number | null; notes: string | null; created_at: string };

export const MEMORY_TYPES = [
  "preference",
  "goal",
  "decision",
  "fact",
  "lesson",
  "project_context",
  "behavior_pattern",
  "commitment",
] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

export type Memory = {
  id: number;
  type: MemoryType;
  content: string;
  importance: number;
  source: string;
  project_id: number | null;
  course_id: number | null;
  created_at: string;
  last_confirmed: string;
};

export type Activity = {
  id: number;
  kind: string;
  summary: string;
  task_id: number | null;
  project_id: number | null;
  /** Tracked minutes only; a task finished without tracked time carries its estimate in estimate_min. */
  minutes: number | null;
  estimate_min?: number | null;
  /** The record the row is about ("workouts", "resources", "focus_sessions", "tasks"). */
  ref_table?: string | null;
  ref_id?: number | null;
  created_at: string;
};

export type PlanBlock = {
  start: string; // HH:MM
  end: string; // HH:MM
  title: string;
  kind?: string; // task | class | break | gym | free | event
  task_id?: number | null;
};

export type Plan = {
  id: number;
  date: string;
  blocks: PlanBlock[];
  summary: string | null;
  created_at: string;
};

export type PendingAction = {
  id: number;
  tool: string;
  input: string;
  description: string;
  status: string;
  created_at: string;
};

export type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  actions: string | null;
  created_at: string;
};

/**
 * Starts a stored user turn that the scheduler or a page button sent rather than a person
 * (docs/DESIGN.md §5.11). The assistant page strips it and shows an event row. It is
 * a data marker that is never rendered, so it is escaped rather than written as a glyph.
 */
export const AUTOMATIC_TURN_PREFIX = "\u23F1 (automatic) ";

/**
 * Ends a stored reply the person stopped (lib/ai/orchestrator runTurn): what finished is kept, and
 * this says the rest never ran. The thread drops it from a live run, whose trace already says so.
 */
export const STOPPED_NOTE = "_Stopped before finishing._";

export type ScoredTask = Task & {
  score: number;
  reasons: string[];
  project_name?: string | null;
  goal_title?: string | null;
  course_name?: string | null;
  blocked?: boolean;
  /** What lowered its rank, as phrases ("planned for Monday", "waits on “Set up vLLM”"). Never reasons to do it. */
  holds?: string[];
  /** Its "blocked by" chain leads back to itself; ranked as unblocked so it can still surface. */
  cycle?: boolean;
  /** Its own project is archived or done: it ranks after every task of live work and stays off Today's Up next. */
  shelved?: boolean;
  /** The date its urgency counts from: its deadline, or its item's due date (a prep step's). */
  ranked_due?: string | null;
};

export type DocumentRecord = {
  id: number;
  kind: string;
  course_id: number | null;
  filename: string;
  mime: string;
  size: number;
  path: string;
  status: "processing" | "imported" | "failed" | "undone";
  summary: string | null;
  result: string | null;
  error: string | null;
  created_at: string;
  /** The file's SHA-256 (imports from before it have none). */
  sha256?: string | null;
  /**
   * Response only, never stored: this upload was the same file as this earlier import, so nothing
   * was read or changed (POST /api/syllabus without `force`).
   */
  already_imported?: boolean;
  /** Response only, with `already_imported`: prep planned for the course's dated items that had none, and the tasks it scheduled now. */
  prep_planned?: { items: number; tasks: number };
};
