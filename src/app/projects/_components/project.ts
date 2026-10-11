import { BookOpen, Clapperboard, FolderKanban, GraduationCap, type LucideIcon } from "lucide-react";
import type { Field } from "@/components/EntityForm";
import { formatDay, percentChange, pluralize, SKIP_REASONS } from "@/lib/format";
import type { ContentItem, Goal, Metric, Project, ScoredTask, Task } from "@/lib/types";
import { WEIGHT_OPTIONS, WEIGHT_VALUE } from "@/app/memory/_components/memory";

// Words, icons, forms and assistant prompts shared by the project list and the workspace.

export const KIND_LABEL: Record<string, string> = {
  startup: "Startup",
  learning: "Learning",
  content: "Content",
  university: "University",
  personal: "Personal",
};
export const KINDS = Object.keys(KIND_LABEL);

const KIND_ICON: Record<string, LucideIcon> = {
  startup: FolderKanban,
  learning: BookOpen,
  content: Clapperboard,
  university: GraduationCap,
  personal: FolderKanban,
};
export const kindIcon = (kind: string): LucideIcon => KIND_ICON[kind] ?? FolderKanban;

export const STATUS_LABEL: Record<string, string> = { active: "Active", paused: "Paused", done: "Done", archived: "Archived" };
export const STATUSES = Object.keys(STATUS_LABEL);

/**
 * Done and archived projects (the Done tab): the work stopped, so they have a status, not a health,
 * and what is left open in them is shelved, not up next (lib/priority).
 */
export const isClosedProject = (p: Pick<Project, "status">) => p.status === "done" || p.status === "archived";

const PRIORITY_WORDS = ["", "Critical", "High", "Normal", "Low", "Someday"];
/** Goal and project lists show only Critical and High (§4.6); 3 to 5 render blank. */
export const priorityWord = (p: number) => (p === 1 || p === 2 ? PRIORITY_WORDS[p] : "");

export const isOpenTask = (t: Pick<Task, "status">) => t.status === "todo" || t.status === "in_progress";

/** The engine's goal reason ("moves “Graduate successfully”"). */
const GOAL_REASON = /^moves "/;

/**
 * A task as rows inside one project show it: always scored (a task created a moment ago is in the
 * ranked cache without a score or reasons until the server ranks it), and without the goal reason,
 * because the project's goal is already on the page. The next reason that adds something shows
 * instead ("30% of CSC 263 grade", "Unblocks 1 task").
 */
export function inProject(t: Task | ScoredTask): ScoredTask {
  const reasons = (t as Partial<ScoredTask>).reasons ?? [];
  return { ...t, score: (t as Partial<ScoredTask>).score ?? 0, reasons: reasons.filter((r) => !GOAL_REASON.test(r)) };
}

// ---------- Forms (EntityForm) ----------

export const projectFields = (goals: readonly Pick<Goal, "id" | "title">[]): Field[] => [
  { name: "name", label: "Name", required: true, half: true },
  {
    name: "kind",
    label: "Kind",
    type: "select",
    required: true,
    half: true,
    options: KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] })),
  },
  { name: "description", label: "Description", type: "textarea" },
  { name: "goal_id", label: "Goal", type: "select", half: true, options: goals.map((g) => ({ value: g.id, label: g.title })) },
  {
    name: "priority",
    label: "Priority",
    type: "select",
    required: true,
    half: true,
    options: [1, 2, 3, 4, 5].map((n) => ({ value: n, label: PRIORITY_WORDS[n] })),
  },
  { name: "current_focus", label: "Current focus", placeholder: "The one thing you're pushing on", half: true },
  {
    name: "status",
    label: "Status",
    type: "select",
    required: true,
    half: true,
    options: STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
  },
  { name: "next_action", label: "Next action", placeholder: "The next concrete step" },
  { name: "notes", label: "Notes", type: "textarea", hint: "Strategy, hypotheses and lessons. The assistant reads them." },
];

export const NEW_PROJECT = { kind: "personal", priority: 3, status: "active" };

export const EXPERIMENT_KINDS = ["validation", "product", "growth", "marketing", "pricing"];
export const EXPERIMENT_STATUS: Record<string, string> = {
  planned: "Planned",
  running: "Running",
  done: "Concluded",
  abandoned: "Abandoned",
};
export const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const experimentFields = (projects?: readonly Pick<Project, "id" | "name">[]): Field[] => [
  ...(projects
    ? [
        {
          name: "project_id",
          label: "Project",
          type: "select",
          required: true,
          options: projects.map((p) => ({ value: p.id, label: p.name })),
        } satisfies Field,
      ]
    : []),
  {
    name: "hypothesis",
    label: "Hypothesis",
    type: "textarea",
    required: true,
    placeholder: "If we add a free trial, at least 20% of visitors will sign up",
  },
  {
    name: "kind",
    label: "Type",
    type: "select",
    required: true,
    half: true,
    options: EXPERIMENT_KINDS.map((k) => ({ value: k, label: capitalize(k) })),
  },
  {
    name: "status",
    label: "Status",
    type: "select",
    required: true,
    half: true,
    options: Object.entries(EXPERIMENT_STATUS).map(([value, label]) => ({ value, label })),
  },
  { name: "channel", label: "Channel", half: true, placeholder: "Telegram, cold email, landing page" },
  { name: "metric", label: "Success if", half: true, placeholder: "Signup rate is at least 20%" },
  { name: "started_at", label: "Started", type: "date", half: true },
  { name: "ended_at", label: "Ended", type: "date", half: true },
  { name: "result", label: "Result", type: "textarea" },
  { name: "learning", label: "What we learned", type: "textarea" },
];

export const DECISION_TYPES: Record<string, { label: string; plural: string }> = {
  decision: { label: "Decision", plural: "Decisions" },
  lesson: { label: "Lesson", plural: "Lessons" },
  project_context: { label: "Context", plural: "Context" },
  commitment: { label: "Commitment", plural: "Commitments" },
};

export const decisionFields = (projects?: readonly Pick<Project, "id" | "name">[]): Field[] => [
  ...(projects
    ? [
        {
          name: "project_id",
          label: "Project",
          type: "select",
          required: true,
          options: projects.map((p) => ({ value: p.id, label: p.name })),
        } satisfies Field,
      ]
    : []),
  {
    name: "type",
    label: "Type",
    type: "select",
    required: true,
    half: true,
    options: Object.entries(DECISION_TYPES).map(([value, t]) => ({ value, label: t.label })),
  },
  // Memory's own words and values (§5.13): Minor, Useful, Always, stored as 0.3 / 0.6 / 0.9.
  {
    name: "importance",
    label: "Weight",
    type: "select",
    required: true,
    half: true,
    options: WEIGHT_OPTIONS.map((o) => ({ value: WEIGHT_VALUE[o.value], label: o.label })),
  },
  { name: "content", label: "What and why", type: "textarea", required: true },
];

/**
 * What Record decision and the Decisions composer start a decision at: Useful, as Add memory does.
 * The workspace hands the assistant every decision when it advises on the project; Always also
 * puts it in front of the assistant everywhere else, so it is a choice, not the default.
 */
export const DECISION_WEIGHT = WEIGHT_VALUE.useful;

// ---------- Assistant prompts ----------

export const whatMattersAsk = (p: Pick<Project, "id" | "name">) => ({
  label: "What matters this week",
  message: `What is the single most important thing I should do for "${p.name}" (project p${p.id}) this week? Use its workspace (get_project_workspace): tasks, metrics, experiments and decisions. Be concrete, update the project's next action, and create the task if it doesn't exist.`,
  mode: "chat",
});

export const experimentAsk = (p: Pick<Project, "id" | "name">) => ({
  label: "Suggest an experiment",
  message: `Propose the single highest-value experiment for "${p.name}" (project p${p.id}) right now (prefer cheap validation if uncertainty is high). Create it with a clear hypothesis and success metric, plus the first task to run it.`,
  mode: "chat",
});

// ---------- Metrics ----------

const ACRONYM: Record<string, string> = { mrr: "MRR", arr: "ARR", cac: "CAC", ltv: "LTV", ctr: "CTR", nps: "NPS" };
const MONEY = /^(revenue|mrr|arr|costs?|cac|ltv|expenses|burn|profit|price)$/;
const PERCENT = /(^conversion$|^churn$|^retention$|^ctr$|rate$)/;
const DOWN_IS_GOOD = /^(churn|costs?|cac|expenses|burn)$/;

/** Suggested names in the Log reading picker. */
export const COMMON_METRICS = [
  "users",
  "active users",
  "revenue",
  "mrr",
  "customers",
  "signups",
  "conversion",
  "churn",
  "costs",
  "followers",
];

/** "Users", "Active users", "MRR". */
export const metricLabel = (name: string) => ACRONYM[name] ?? capitalize(name);
export const metricDirection = (name: string): "up" | "down" => (DOWN_IS_GOOD.test(name) ? "down" : "up");

/** Up to 999,999 in full; from a million, compact ("2.4M", "1T"), so a value fits its column and axis. */
const number = (v: number) =>
  (Math.abs(v) >= 1e6
    ? v.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 })
    : v.toLocaleString("en-US", { maximumFractionDigits: 2 })
  ).replace("-", "−");
/** Compact and exact, for axis ticks: "800B", "1.25M", "500K", so close ticks never print alike. */
const tickNumber = (v: number) => v.toLocaleString("en-US", { notation: "compact", maximumSignificantDigits: 15 }).replace("-", "−");
const withUnit = (name: string, v: number, text: (v: number) => string) => {
  if (MONEY.test(name)) return v < 0 ? `−$${text(-v)}` : `$${text(v)}`;
  if (PERCENT.test(name)) return `${text(v)}%`;
  return text(v);
};
/** "$240", "4.2%", "1,380", "$1.2M". */
export function fmtMetric(name: string, v: number): string {
  return withUnit(name, v, number);
}

/**
 * The chart's Y-axis text once readings reach a million: compact, in the metric's units ("$1T",
 * "$800B", "$500K"), so a trillion never prints as 1,000,000,000,000 in the gutter. Undefined below
 * that, where the chart's own tick text (every tick at the step's decimals) reads better.
 */
export function metricAxis(name: string, values: readonly number[]): ((v: number) => string) | undefined {
  return values.some((v) => Math.abs(v) >= 1e6) ? (v) => withUnit(name, v, tickNumber) : undefined;
}

/** A signed change in the metric's own units: "+9", "−$40". */
export function fmtMetricDelta(name: string, diff: number): string {
  return `${diff >= 0 ? "+" : "−"}${fmtMetric(name, Math.abs(diff))}`;
}

/**
 * A signed relative change: "+2%", "−4.5%", "−33%". Rounded the way the Metrics tab's KpiStrip
 * rounds (percentChange), so the Overview and the tab report one reading pair the same way.
 */
export function fmtPercentChange(latest: number, previous: number): string | null {
  if (!previous) return null;
  const fraction = (latest - previous) / Math.abs(previous);
  return `${fraction >= 0 ? "+" : "−"}${percentChange(fraction)}`;
}

export type Series = { name: string; readings: Metric[] };

/** Readings grouped by metric name, each oldest first. */
export function seriesOf(metrics: readonly Metric[]): Series[] {
  const by = new Map<string, Metric[]>();
  for (const m of [...metrics].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id))
    by.set(m.name, [...(by.get(m.name) ?? []), m]);
  return [...by.entries()].map(([name, readings]) => ({ name, readings }));
}

const KEY_ORDER = ["users", "active users", "customers", "mrr", "revenue", "signups", "followers"];
/** The number a startup is judged by: the most-logged metric, preferring users and customers. */
export function keyMetric(series: readonly Series[]): Series | null {
  const rank = (s: Series) => {
    const i = KEY_ORDER.indexOf(s.name);
    return i < 0 ? KEY_ORDER.length : i;
  };
  return [...series].sort((a, b) => b.readings.length - a.readings.length || rank(a) - rank(b))[0] ?? null;
}

// ---------- Up next reasons ----------

const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortReason(reason: string, deadline: string | null): string {
  const r = reason.trim().replace(/"([^"]*)"/g, "“$1”");
  const due = /^due in (\d+) days$/.exec(r);
  if (due && deadline) {
    const d = new Date(`${deadline.slice(0, 10)}T12:00`);
    return Number(due[1]) <= 6 ? `due ${WEEKDAYS_LONG[d.getDay()]}` : `due ${MONTHS[d.getMonth()]} ${d.getDate()}`;
  }
  return r;
}

/**
 * The Up next line under a project's top task: its first two reasons, without the goal the row
 * already names ("Due Monday, 30% of CSC 263 grade"; "Unblocks 1 task, 1h"). SKIP_REASONS are left
 * out, as on every other surface (§4.7): a caveat such as "longer than your free time" is the
 * engine's penalty, never a reason to do the task.
 */
export function upNextReasons(t: ScoredTask, estimate: string | null): string {
  const parts = (t.reasons ?? [])
    .filter((r) => !GOAL_REASON.test(r) && !SKIP_REASONS.has(r.trim()))
    .slice(0, 2)
    .map((r) => shortReason(r, t.deadline));
  if (parts.length < 2 && estimate) parts.push(estimate);
  const text = parts.join(", ");
  return text ? capitalize(text) : "";
}

const VIDEO = new Set(["youtube", "tiktok", "instagram"]);
const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * "1 video publishing Tue, Oct 13": a content project's next publish day and what goes out then,
 * or null when nothing unpublished has a date ahead. The Up next fallback on /projects and in the
 * workspace, so both say the same thing.
 */
export function nextPublishLine(projectId: number, content: readonly ContentItem[] | null | undefined, now: Date | null) {
  const today = localDay(now ?? new Date());
  const coming = (content ?? [])
    .filter((c) => c.project_id === projectId && c.status !== "published" && c.publish_date && c.publish_date.slice(0, 10) >= today)
    .sort((a, b) => a.publish_date!.localeCompare(b.publish_date!));
  if (!coming[0]) return null;
  const day = coming[0].publish_date!.slice(0, 10);
  const that = coming.filter((c) => c.publish_date!.slice(0, 10) === day);
  const video = that.every((c) => VIDEO.has(c.platform ?? ""));
  return `${pluralize(that.length, video ? "video" : "post")} publishing ${formatDay(day, now)}`;
}

