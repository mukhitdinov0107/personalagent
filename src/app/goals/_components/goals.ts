// Goal hierarchy, health and copy for /goals and the goal Inspector (docs/DESIGN.md §5.7).
// Pure: the page and the panel compute everything from the lists they already hold.

import type { Field } from "@/components/EntityForm";
import { quoted } from "@/components/ui/utils";
import { parseUtc, pluralize } from "@/lib/format";
import { countsWorkouts, daysSince, goalHealth, workoutInstant, type Health } from "@/lib/health";
import { areaOf, type Area } from "@/lib/area";
import { taskAlignment } from "@/lib/alignment";
import type { Course, Goal, Project, Task, Workout } from "@/lib/types";

export const GOAL_AREAS = ["education", "career", "business", "health", "brand", "personal"] as const;

export const AREA_LABEL: Record<string, string> = {
  education: "Education",
  career: "Career",
  business: "Business",
  health: "Health",
  brand: "Personal brand",
  personal: "Personal",
};

export const areaLabel = (area: string) => AREA_LABEL[area] ?? area.charAt(0).toUpperCase() + area.slice(1);
export const goalArea = (g: Pick<Goal, "area">): Area => areaOf(g.area);

export const GOAL_STATUS_LABEL: Record<string, string> = {
  active: "Active",
  paused: "Paused",
  done: "Done",
  dropped: "Archived",
};

/** Goal priority is a word only for 1 and 2 (§4.6); 3 to 5 render blank in lists. */
export const priorityWord = (p: number) => (p === 1 ? "Critical" : p === 2 ? "High" : "");

const PRIORITY_OPTIONS = [
  { value: 1, label: "Critical" },
  { value: 2, label: "High" },
  { value: 3, label: "Normal" },
  { value: 4, label: "Low" },
  { value: 5, label: "Someday" },
];

const DAY_MS = 86_400_000;
const isOpen = (t: Pick<Task, "status">) => t.status === "todo" || t.status === "in_progress";

// ---------- Tree ----------

/** Every goal under `id`, at any depth, cycle-safe. */
export function descendantsOf(goals: readonly Goal[], id: number): Set<number> {
  const out = new Set<number>();
  const stack = [id];
  while (stack.length) {
    const at = stack.pop()!;
    for (const g of goals)
      if (g.parent_id === at && g.id !== id && !out.has(g.id)) {
        out.add(g.id);
        stack.push(g.id);
      }
  }
  return out;
}

export type GoalNode = { goal: Goal; depth: number; parent: Goal | null };

/**
 * The visible goals as a depth-first tree: each goal exactly once, under its parent when the parent
 * is visible too, otherwise as a root. Members of a parent cycle become roots, so nothing is lost.
 */
export function goalTree(visible: readonly Goal[]): { roots: Goal[]; children: Map<number, Goal[]> } {
  const ids = new Set(visible.map((g) => g.id));
  const byRank = (a: Goal, b: Goal) => a.priority - b.priority || a.id - b.id;
  const children = new Map<number, Goal[]>();
  const roots: Goal[] = [];
  for (const g of visible) {
    if (g.parent_id && g.parent_id !== g.id && ids.has(g.parent_id)) {
      const list = children.get(g.parent_id) ?? [];
      list.push(g);
      children.set(g.parent_id, list);
    } else roots.push(g);
  }
  for (const list of children.values()) list.sort(byRank);
  roots.sort(byRank);
  // Goals only reachable through a cycle never hang off a root: promote one per cycle.
  const reached = new Set<number>();
  const walk = (g: Goal) => {
    if (reached.has(g.id)) return;
    reached.add(g.id);
    for (const c of children.get(g.id) ?? []) walk(c);
  };
  roots.forEach(walk);
  for (const g of [...visible].sort(byRank))
    if (!reached.has(g.id)) {
      for (const list of children.values()) {
        const i = list.indexOf(g);
        if (i >= 0) list.splice(i, 1);
      }
      roots.push(g);
      walk(g);
    }
  return { roots, children };
}

/** Flattens one root's subtree depth-first. */
export function flatten(root: Goal, children: Map<number, Goal[]>): GoalNode[] {
  const out: GoalNode[] = [];
  const seen = new Set<number>();
  const visit = (g: Goal, depth: number, parent: Goal | null) => {
    if (seen.has(g.id)) return;
    seen.add(g.id);
    out.push({ goal: g, depth, parent });
    for (const c of children.get(g.id) ?? []) visit(c, depth + 1, g);
  };
  visit(root, 0, null);
  return out;
}

// ---------- Roll-up ----------

/**
 * A goal with everything under it: its own work and its sub-goals' (§5.7 roll-up). A parent whose
 * next step lives in "Squat 100 kg" is not short of one, and work done there moves the parent too.
 */
export type GoalStats = {
  /** Open tasks of the goal itself (its own, through a linked project, or course work: goalOfTask). */
  open: Task[];
  /** Active sub-goals at any depth that hold open tasks, most important first, with those tasks. */
  sub: { goal: Goal; open: Task[] }[];
  /** Tasks done in the last 7 days, sub-goals' included, plus workouts (`workoutsLast7`). */
  doneLast7: number;
  /** The last done task in the goal or under it, or its last workout when that is later. */
  lastDoneAt: string | null;
  /** What `lastDoneAt` was: a done task or a logged workout. */
  lastDoneKind: "task" | "workout" | null;
  /** Workouts in the last 7 days when the goal or a sub-goal is a health goal; 0 otherwise. */
  workoutsLast7: number;
  projects: Project[];
  health: Health;
};

/** Open tasks in the goal and under it: what Activity counts and what decides "No next step". */
export const openCount = (s: Pick<GoalStats, "open" | "sub">) => s.open.length + s.sub.reduce((n, x) => n + x.open.length, 0);

/** The sub-goal that holds the next step when the goal has no open task of its own, else null. */
export const nextStepVia = (s: Pick<GoalStats, "open" | "sub">): Goal | null => (s.open.length ? null : (s.sub[0]?.goal ?? null));

/** The courses goalStats reads: a course task moves its course's project's goal. */
export type GoalCourse = Pick<Course, "id" | "project_id">;

/**
 * The goal a task moves (§5.7 "goalOf"), as ranking and Today's neglect read it (lib/alignment): its
 * own, else its project's, else its course's project's, else for course work the one active
 * education goal. So a "#CCT203" capture or a prep step moves "Keep an A- average" here too.
 */
export function goalOfTask(
  t: Pick<Task, "goal_id" | "project_id" | "course_id">,
  lookups: { goals: readonly Goal[]; projects: readonly Project[]; courses: readonly GoalCourse[] },
): number | null {
  return taskAlignment(t, lookups).goal?.id ?? null;
}

/**
 * The workouts as progress: how many fall in the last 7 days and when the last one was. A workout
 * has a day, not a time, so it counts at local noon that day, never later than now, and one dated
 * after today is a plan, not progress (`workoutInstant`, the instant Today's `neglectedGoals` uses).
 * Which goals they count for is `countsWorkouts` (§5.7).
 */
function workoutProgress(workouts: readonly Pick<Workout, "date">[], now: Date): { last7: number; lastAt: Date | null } {
  const weekAgo = now.getTime() - 7 * DAY_MS;
  let last7 = 0;
  let lastAt: Date | null = null;
  for (const w of workouts) {
    const at = w.date ? workoutInstant(w.date, now) : null;
    if (!at) continue;
    if (at.getTime() >= weekAgo) last7++;
    if (!lastAt || at > lastAt) lastAt = at;
  }
  return { last7, lastAt };
}

/**
 * Open tasks, recent completions, linked projects and health for every goal, rolled up through its
 * sub-goals (§5.7): a parent counts the open tasks of its active sub-goals at any depth, and the
 * work done under any of them, so "Be strong by summer" with a live "Squat 100 kg" reads On track,
 * not No next step. Each task belongs to one goal (goalOfTask), so nothing counts twice. A health
 * goal's workouts count as done work, once per goal even when its sub-goals are health goals too,
 * so Goals, the goal Inspector and Today agree on it. Course work needs `courses` to reach its goal.
 */
export function goalStats(
  goals: readonly Goal[],
  projects: readonly Project[],
  tasks: readonly Task[],
  workouts: readonly Pick<Workout, "date">[],
  now: Date,
  courses: readonly GoalCourse[] = [],
): Map<number, GoalStats> {
  const lookups = { goals, projects, courses };
  const weekAgo = now.getTime() - 7 * DAY_MS;
  // Each goal's own work first.
  type Own = { open: Task[]; doneLast7: number; lastDoneAt: string | null };
  const own = new Map<number, Own>(goals.map((g) => [g.id, { open: [], doneLast7: 0, lastDoneAt: null }]));
  for (const t of tasks) {
    const id = goalOfTask(t, lookups);
    const s = id === null ? undefined : own.get(id);
    if (!s) continue;
    if (isOpen(t)) s.open.push(t);
    else if (t.status === "done" && t.completed_at) {
      if (parseUtc(t.completed_at).getTime() >= weekAgo) s.doneLast7++;
      if (!s.lastDoneAt || parseUtc(t.completed_at) > parseUtc(s.lastDoneAt)) s.lastDoneAt = t.completed_at;
    }
  }
  const trained = workoutProgress(workouts, now);
  const byRank = (a: Goal, b: Goal) => a.priority - b.priority || a.id - b.id;

  const stats = new Map<number, GoalStats>();
  for (const g of goals) {
    const mine = own.get(g.id)!;
    const below = [...descendantsOf(goals, g.id)].map((id) => goals.find((x) => x.id === id)!).sort(byRank);
    const s: GoalStats = {
      open: mine.open,
      sub: below.filter((d) => d.status === "active" && own.get(d.id)!.open.length).map((d) => ({ goal: d, open: own.get(d.id)!.open })),
      doneLast7: mine.doneLast7,
      lastDoneAt: mine.lastDoneAt,
      lastDoneKind: mine.lastDoneAt ? "task" : null,
      workoutsLast7: 0,
      projects: projects.filter((p) => p.goal_id === g.id),
      health: { tone: "none", label: "" },
    };
    // Work done under a sub-goal of any status moved the parent when it was done.
    for (const d of below) {
      const done = own.get(d.id)!;
      s.doneLast7 += done.doneLast7;
      if (done.lastDoneAt && (!s.lastDoneAt || parseUtc(done.lastDoneAt) > parseUtc(s.lastDoneAt))) {
        s.lastDoneAt = done.lastDoneAt;
        s.lastDoneKind = "task";
      }
    }
    if ((countsWorkouts(g) || below.some(countsWorkouts)) && trained.lastAt) {
      s.workoutsLast7 = trained.last7;
      s.doneLast7 += trained.last7;
      if (!s.lastDoneAt || trained.lastAt > parseUtc(s.lastDoneAt)) {
        s.lastDoneAt = trained.lastAt.toISOString();
        s.lastDoneKind = "workout";
      }
    }
    s.health =
      g.status === "active"
        ? goalHealth({ open: openCount(s), doneLast7: s.doneLast7, lastDoneAt: s.lastDoneAt, createdAt: g.created_at }, now)
        : g.status === "done"
          ? { tone: "good", label: "Done" }
          : { tone: "none", label: GOAL_STATUS_LABEL[g.status] ?? "Paused" };
    stats.set(g.id, s);
  }
  return stats;
}

/** The Activity column: "4 open", sub-goals' tasks included. Linked projects list in the Inspector. */
export const activityText = (s: GoalStats) => `${openCount(s)} open`;

/**
 * The Inspector's health explanation, in the wording Goals, Projects and Today share ("Last task
 * done 9 days ago."): where the next step is when a sub-goal holds it, what moved in the last 7
 * days, then when the goal last moved.
 */
export function healthSentence(s: GoalStats, now: Date): string {
  let last = "No task done yet.";
  if (s.lastDoneAt) {
    const days = Math.max(0, daysSince(s.lastDoneAt, now));
    const what = s.lastDoneKind === "workout" ? "Last workout" : "Last task done";
    last = days === 0 ? `${what} today.` : `${what} ${pluralize(days, "day")} ago.`;
  }
  if (!openCount(s)) return `No open tasks. ${last}`;
  const via = nextStepVia(s);
  const where = via ? `Next step is in ${quoted(via.title)}. ` : "";
  const tasksDone = s.doneLast7 - s.workoutsLast7;
  const moved = [tasksDone > 0 && `${pluralize(tasksDone, "task")} done`, s.workoutsLast7 > 0 && `${pluralize(s.workoutsLast7, "workout")} logged`]
    .filter(Boolean)
    .join(" and ");
  return where + (moved ? `${moved.charAt(0).toUpperCase()}${moved.slice(1)} in the last 7 days. ${last}` : last);
}

// ---------- Dates ----------

export { monthYear } from "./dates";

/** "in 8 months", "in 3 weeks", "2 months ago", "today". */
export function targetDistance(iso: string, now: Date): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const target = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((target.getTime() - today.getTime()) / DAY_MS);
  const span = Math.abs(days);
  if (span === 0) return "today";
  const text = span < 14 ? pluralize(span, "day") : span < 60 ? pluralize(Math.round(span / 7), "week") : pluralize(Math.round(span / 30.44), "month");
  return days > 0 ? `in ${text}` : `${text} ago`;
}

export const isPast = (iso: string, now: Date) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d + 1).getTime() <= now.getTime();
};

// ---------- Forms ----------

export function goalFields(goals: readonly Goal[], editing?: Goal | null): Field[] {
  const excluded = editing ? new Set([editing.id, ...descendantsOf(goals, editing.id)]) : new Set<number>();
  return [
    { name: "title", label: "Goal", required: true, placeholder: "An outcome you want this year" },
    { name: "area", label: "Area", type: "select", required: true, half: true, options: GOAL_AREAS.map((a) => ({ value: a, label: AREA_LABEL[a] })) },
    { name: "priority", label: "Priority", type: "select", required: true, half: true, options: PRIORITY_OPTIONS },
    { name: "target_date", label: "Target date", type: "date", half: true },
    {
      name: "parent_id",
      label: "Part of",
      type: "select",
      half: true,
      options: goals.filter((g) => !excluded.has(g.id)).map((g) => ({ value: g.id, label: g.title })),
    },
    { name: "description", label: "Why it matters", type: "textarea", placeholder: "What done looks like, and why it's worth the time" },
  ];
}

export function habitFields(goals: readonly Goal[]): Field[] {
  return [
    { name: "name", label: "Habit", required: true, placeholder: "Read 20 minutes" },
    {
      name: "cadence",
      label: "Cadence",
      type: "select",
      required: true,
      half: true,
      options: [
        { value: "daily", label: "Daily" },
        { value: "weekly", label: "Weekly" },
      ],
    },
    // Shown only for a weekly habit, where a target is what the week is counted against.
    { name: "target_per_week", label: "Target per week", type: "number", required: true, half: true, min: 1, max: 7 },
    { name: "goal_id", label: "Supports goal", type: "select", half: true, options: goals.map((g) => ({ value: g.id, label: g.title })) },
    {
      name: "active",
      label: "Status",
      type: "select",
      required: true,
      half: true,
      options: [
        { value: 1, label: "Active" },
        { value: 0, label: "Archived" },
      ],
    },
  ];
}

// ---------- Assistant prompts ----------

// The same label and message as the palette's global "ask:alignment" and Review's Ask menu.
export const ALIGNMENT_PROMPT = {
  label: "Check goal alignment",
  message:
    "Am I spending my time on the things I say matter to me? Compare my goals' priorities with what I completed and logged over the last two weeks. What am I neglecting, and what should I stop doing?",
  mode: "chat",
};

export const breakDownPrompt = (g: Pick<Goal, "title">) => ({
  label: "Break into next actions",
  message: `My goal "${g.title}" has no open tasks. Turn it into a concrete project or 2–4 practical next tasks (not passive learning), create them linked to this goal, and tell me the first one.`,
  mode: "chat",
});

