// Turns the assistant's raw tool events into words a person reads (docs/DESIGN.md §4.19, §6 rule 8).
// Tool names, enum values, ids and ISO dates never reach the UI: every trace step, receipt and
// approval line is written here, in the past tense for what happened and the present for what is
// happening. Isomorphic; pass `now` so tests and server renders are stable.

import { dueLabel, fmtDuration, fmtTime, formatDay, pluralize, priorityLabel, toolVerb } from "@/lib/format";

/** One tool event as the stream (or a stored turn) reports it. `result` only exists on live events. */
export type RawAction = {
  tool: string;
  ok: boolean;
  summary: string;
  pending_id?: number;
  result?: unknown;
  /** Why it failed, as the tool reported it. Stored turns keep this in place of `result`. */
  error?: string;
  readOnly?: boolean;
};

export type ReceiptStatus = "ok" | "pending" | "failed";

/** A change the assistant made, proposed or failed to make, already in human words. */
export type Receipt = {
  tool: string;
  status: ReceiptStatus;
  /** The whole sentence: "Added task “Email TA” for tomorrow", "Couldn't archive “Side project”: it wasn't found". */
  text: string;
  /** Pending only: the id to approve, and the action alone ("Delete task “Learn Rust”") for its resolved state. */
  pendingId?: number;
  action?: string;
  /** Failed only: the page to fix it on, offered instead of Retry when what it changed no longer exists. */
  open?: { label: string; href: string };
};

/** One read in the trace: present tense while it is the latest step, past tense once the run moves on. */
export type TraceStep = { tool: string; present: string; past: string };

const q = (s: string) => `“${s}”`;
const curly = (s: string) => s.replace(/"([^"]*)"/g, "“$1”");
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const clip = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** "today", "tomorrow", "Fri", "Oct 19": the day part of a sentence. */
export function dayPhrase(iso: string, now = new Date()): string {
  const label = dueLabel(iso, now)?.text ?? "";
  return label === "Today" || label === "Tomorrow" ? label.toLowerCase() : label;
}

// ---------- Trace ----------

type ReadWords = { present: string; past: (count: number | null, result: unknown) => string };

const counted = (verb: string, word: string, plural?: string) => (n: number | null) =>
  n === null ? `${verb} ${plural ?? `${word}s`}` : `${verb} ${pluralize(n, word, plural)}`;

const READS: Record<string, ReadWords> = {
  get_tasks: { present: "Reading tasks…", past: counted("Read", "task") },
  get_prioritized_tasks: { present: "Ranking open tasks…", past: counted("Ranked", "open task") },
  get_projects: { present: "Reading projects…", past: counted("Read", "project") },
  get_goals: { present: "Reading goals…", past: counted("Read", "goal") },
  get_courses: { present: "Reading courses…", past: counted("Read", "course") },
  get_assessments: { present: "Reading assessments…", past: counted("Read", "assessment") },
  grade_needed: { present: "Working out the grade needed…", past: () => "Worked out the grade needed" },
  get_plan: {
    present: "Reading the plan…",
    past: (_n, r) => {
      const date = isRecord(r) ? str(r.date) : null;
      if (!date) return "Read the plan";
      const day = dayPhrase(date);
      return day === "today" ? "Read today's plan" : `Read the plan for ${day}`;
    },
  },
  get_calendar: {
    present: "Checking the calendar…",
    past: (n) => (n === null ? "Checked the calendar" : `Checked the calendar, ${pluralize(n, "event")}`),
  },
  get_recent_activity: { present: "Reading recent activity…", past: () => "Read recent activity" },
  // A rolling window, not Monday to Sunday ("This week" means that everywhere else).
  get_weekly_statistics: {
    present: "Reading recent numbers…",
    past: (_n, r) => {
      const days = (r as { days?: unknown } | null)?.days;
      return typeof days === "number" ? `Read the numbers for the last ${pluralize(days, "day")}` : "Read recent numbers";
    },
  },
  search_memory: {
    present: "Searching memory…",
    past: (n) => (n === null ? "Searched memory" : `Found ${pluralize(n, "memory", "memories")}`),
  },
  get_patterns: { present: "Checking for patterns…", past: () => "Checked for patterns" },
  get_habits: { present: "Reading habits…", past: counted("Read", "habit") },
  get_project_workspace: {
    present: "Opening the project…",
    past: (_n, r) => {
      const name = isRecord(r) && isRecord(r.project) ? str(r.project.name) : null;
      return name ? `Read ${q(name)}` : "Read the project";
    },
  },
  get_content: { present: "Reading the content pipeline…", past: counted("Read", "content item") },
  get_learning: { present: "Reading learning progress…", past: () => "Read learning progress" },
  get_fitness_summary: { present: "Reading training history…", past: () => "Read training history" },
};

/** The "{truncated, omitted, hint}" a cut list ends with (lib/ai/tools.ts): not a row. */
const isMarker = (v: unknown) => isRecord(v) && v.truncated === true && typeof v.omitted === "number";

/** A read-only tool event as a trace step. A cut list counts its rows and the ones it left out. */
export function traceStep(a: Pick<RawAction, "tool" | "result">): TraceStep {
  const words = READS[a.tool];
  const count = Array.isArray(a.result)
    ? a.result.reduce<number>((n, x) => n + (isMarker(x) ? (x as { omitted: number }).omitted : 1), 0)
    : null;
  if (!words) return { tool: a.tool, present: "Looking things up…", past: "Looked something up" };
  return { tool: a.tool, present: words.present, past: words.past(count, a.result) };
}

/** Before the first event arrives. */
export const TRACE_START = "Reading your context…";

/** "4s", "1m 12s". */
export function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** The collapsed trace: "Worked for 6s, read 4 sources". */
export function traceSummary(opts: { ms: number | null; reads: number; stopped?: boolean }): string {
  const lead = opts.ms === null ? (opts.stopped ? "Stopped" : "Worked") : `${opts.stopped ? "Stopped after" : "Worked for"} ${fmtElapsed(opts.ms)}`;
  return opts.reads ? `${lead}, read ${pluralize(opts.reads, "source")}` : lead;
}

// ---------- Receipts ----------

/** A failure reason as the end of a sentence: "it wasn't found". Raw errors are cleaned, never shown as codes. */
export function failureReason(error: string | null): string | null {
  if (!error) return null;
  const e = error.trim();
  if (/not found/i.test(e)) return "it wasn't found";
  if (/invalid input|expected|required/i.test(e)) return "some details were missing";
  if (/unknown tool/i.test(e)) return "that isn't something it can do yet";
  if (/unique constraint/i.test(e)) return "it already exists";
  if (/foreign key/i.test(e)) return "it's linked to something that no longer exists";
  if (/[A-Z_]{6,}|[{}[\]]/.test(e)) return null;
  return clip(lowerFirst(e.replace(/\.$/, "")));
}

const NOUN: Record<string, string> = {
  task: "task",
  tasks: "tasks",
  project: "project",
  goal: "goal",
  course: "course",
  assessment: "assessment",
  calendar_event: "event",
  memory: "memory",
  habit: "habit",
  experiment: "experiment",
  content_item: "content item",
  content_items: "content items",
  skill: "skill",
  resource: "resource",
  workout: "workout",
  metric: "metric",
  body_metrics: "weigh-in",
  nutrition: "meals",
};

/** "add a task", "delete an event", "save the plan": what a failed tool was trying to do. */
function failedVerb(tool: string): string {
  const special: Record<string, string> = {
    complete_task: "complete a task",
    defer_task: "defer a task",
    save_daily_plan: "save the plan",
    save_review: "save the review",
    set_day_state: "update today",
    start_focus_session: "start a focus session",
    create_study_plan: "create the study plan",
    log_activity: "log the time",
    log_habit: "check off the habit",
    log_body_metrics: "log the weigh-in",
    log_nutrition: "log meals",
    delete_calendar_event: "cancel an event",
    delete_memory: "forget a memory",
    plan_prep: "plan prep",
    update_profile: "update your profile",
    break_down_task: "break the task down",
    withdraw_pending_action: "take back a request",
  };
  if (special[tool]) return special[tool];
  const m = /^(create|update|delete|log|upsert)_(.+)$/.exec(tool);
  if (!m) return "finish a change";
  const noun = NOUN[m[2]] ?? m[2].replace(/_/g, " ");
  const verb = { create: "add", update: "update", delete: "delete", log: "log", upsert: "save" }[m[1]] ?? "change";
  if (noun.endsWith("s")) return `${verb} ${noun}`;
  return `${verb} ${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun}`;
}

/** The error a tool reported, wherever it put it. */
function resultError(result: unknown): string | null {
  return isRecord(result) ? str(result.error) : null;
}

/** A quoted name that is really an id ("12", "#12", "t12") says nothing; drop it. */
const isIdLike = (s: string) => /^#?[a-z]?\d+$/i.test(s.trim());

/** Rewrites a stored summary (straight quotes, "Created", ISO dates) into receipt copy. */
function okFromSummary(tool: string, summary: string, now: Date): string {
  let s = summary.trim();
  // An id that leaked in as a name: Updated task "12" -> Updated a task
  s = s.replace(/^(\w+) (task|project|goal|content) "([^"]*)"$/, (all, verb, noun, name) =>
    isIdLike(name) ? `${verb} a ${noun === "content" ? "content item" : noun}` : all,
  );
  s = s.replace(/^(Completed|Deferred|Updated) "([^"]*)"$/, (all, verb, name) => (isIdLike(name) ? `${verb} a task` : all));
  let m: RegExpExecArray | null;
  // "Saved plan for 2026-10-11: 2 blocks added, 10 kept" (older turns stop after the date).
  if ((m = /^Saved plan for (\d{4}-\d{2}-\d{2})(?:: (.+))?/.exec(s))) {
    const day = dayPhrase(m[1], now);
    const head = day === "today" ? "Saved today's plan" : `Saved the plan for ${day}`;
    return m[2] ? `${head}: ${m[2]}` : head;
  }
  if ((m = /^Created study plan \((\d+) sessions?\)$/.exec(s)))
    return `Created a study plan with ${pluralize(Number(m[1]), "session")}`;
  if ((m = /^Logged: (.+)$/.exec(s))) return `Logged ${q(clip(m[1]))}`;
  if ((m = /^Remembered: (.+)$/.exec(s))) return `Remembered ${q(clip(m[1]))}`;
  if ((m = /^Rewrote memory: (.+)$/.exec(s))) return `Rewrote a memory: ${q(clip(m[1]))}`;
  if ((m = /^Re-confirmed memory: (.+)$/.exec(s))) return `Confirmed a memory: ${q(clip(m[1]))}`;
  if ((m = /^Created experiment: (.+)$/.exec(s))) return `Added experiment ${q(clip(m[1]))}`;
  if ((m = /^Started a (\d+)-minute session$/.exec(s)))
    return `Started a ${fmtDuration(Number(m[1]), "sentence")} focus session`;
  if ((m = /^Logged (.+): (.+)$/.exec(s)) && tool === "log_metric") return `Logged ${q(m[1])} at ${m[2]}`;
  const fixed: Record<string, string> = {
    "Noted energy/time for today": "Noted your energy and free time for today",
    "Updated memory": "Updated a memory",
    "Updated experiment": "Updated an experiment",
    "Logged body metrics": "Logged a weigh-in",
    "Logged nutrition": "Logged meals",
    "Saved daily review": "Saved today's review",
    "Saved weekly review": "Saved the weekly review",
    "Started a focus session": "Started a focus session",
    "Checked off habit": "Checked off a habit",
    "Unmarked habit": "Unchecked a habit",
  };
  if (fixed[s]) return fixed[s];
  if (s === tool.replace(/_/g, " ") || s === tool) return "Made a change";
  s = s.replace(/^Created (task|tasks|project|goal|habit|\d+ tasks)\b/, "Added $1");
  return curly(withDayPhrases(s, now));
}

/** ISO dates in a receipt as the day people say: "due 2026-10-12" -> "due Mon", "…T14:00" -> "Mon at 14:00". */
function withDayPhrases(s: string, now: Date): string {
  return s.replace(/\b(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?\b/g, (all, day: string, time?: string) => {
    const phrase = dayPhrase(day, now);
    if (!phrase) return all;
    const said = phrase === "Yesterday" ? "yesterday" : phrase;
    return time ? `${said} at ${time}` : said;
  });
}

/** Richer copy when the live event carries the saved row (dates, kinds). */
function okFromResult(tool: string, input: Record<string, unknown>, now: Date): string | null {
  const title = str(input.title);
  switch (tool) {
    case "create_task": {
      if (!title) return null;
      const deadline = str(input.deadline);
      const scheduled = str(input.scheduled_for);
      if (deadline) return `Added task ${q(title)} due ${dayPhrase(deadline, now)}`;
      if (scheduled) return `Added task ${q(title)} for ${dayPhrase(scheduled, now)}`;
      return `Added task ${q(title)}`;
    }
    case "create_assessment": {
      const kind = str(input.kind) ?? "deadline";
      const due = str(input.due_at);
      if (!title) return null;
      return due ? `Added ${kind} ${q(title)} on ${dayPhrase(due, now)}` : `Added ${kind} ${q(title)}`;
    }
    case "create_calendar_event": {
      const start = str(input.start_at);
      if (!title) return null;
      if (!start) return `Added event ${q(title)}`;
      const at = start.length > 10 ? ` at ${fmtTime(start)}` : "";
      return `Added event ${q(title)} on ${dayPhrase(start, now)}${at}`;
    }
    case "log_activity": {
      const summary = str(input.summary);
      const min = typeof input.minutes === "number" ? input.minutes : null;
      if (!summary || !min) return null;
      return `Logged ${fmtDuration(min, "sentence")} on ${q(clip(summary, 60))}`;
    }
    default:
      return null;
  }
}

/** P1–P5 in the pickers' words (Critical … Someday), so an approval never names a level no picker offers. */
const priorityWord = (p: unknown): string | null =>
  typeof p === "number" && Number.isInteger(p) && p >= 1 && p <= 5 ? priorityLabel(p) : null;
const STATUS: Record<string, string> = {
  active: "Active",
  paused: "Paused",
  done: "Done",
  archived: "Archived",
  dropped: "Archived",
  todo: "To do",
  in_progress: "In progress",
  cancelled: "Cancelled",
};

/** Reads the fields a stored approval description implies ("Set project "X" to archived"). */
function inputFromDescription(tool: string, description: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (tool === "update_project") {
    const m = /\bto (\w+)$/.exec(description);
    if (m) out.status = m[1];
  }
  if (tool === "update_goal") {
    for (const key of ["title", "priority", "status", "progress", "target_date"]) {
      const m = new RegExp(`\\b${key} to ([^,]+)`).exec(description);
      if (m) out[key] = key === "priority" || key === "progress" ? Number(m[1]) : m[1].trim();
    }
  }
  return out;
}

/**
 * The exact action an approval asks for, as a line: "Delete task “Learn Rust”",
 * "Archive project “Side project”", "Change priority of “Graduate” to High".
 */
export function approvalAction(tool: string, description: string, input?: Record<string, unknown>): string {
  const desc = description.replace(/^Awaiting confirmation:\s*/, "");
  const fields = { ...inputFromDescription(tool, desc), ...(input ?? {}) };
  const name = /"([^"]+)"/.exec(desc)?.[1] ?? null;
  const it = name ? q(clip(name)) : null;
  const status = str(fields.status);
  switch (tool) {
    case "delete_task":
      return it ? `Delete task ${it}` : "Delete a task";
    case "delete_project": {
      // What goes with it, as the description names it: "… and its 10 metric readings and 2 experiments".
      const along = /"[^"]+" and its (.+)$/.exec(desc)?.[1];
      return it ? `Delete project ${it}${along ? ` and its ${along}` : ""}` : "Delete a project";
    }
    case "delete_calendar_event":
      return it ? `Cancel event ${it}` : "Cancel an event";
    case "delete_memory":
      return it ? `Forget memory ${it}` : "Forget a memory";
    case "delete_content_item":
      return it ? `Delete content item ${it}` : "Delete a content item";
    case "update_project":
      if (status === "archived") return it ? `Archive project ${it}` : "Archive a project";
      if (status === "paused") return it ? `Pause project ${it}` : "Pause a project";
      if (status === "done") return it ? `Mark project ${it} done` : "Mark a project done";
      return it ? `Change project ${it}` : "Change a project";
    case "update_goal": {
      const changed = ["title", "priority", "status", "progress", "target_date"].filter((k) => fields[k] !== undefined);
      if (changed.length === 1 && status === "dropped") return it ? `Archive goal ${it}` : "Archive a goal";
      if (changed.length === 1 && status === "paused") return it ? `Pause goal ${it}` : "Pause a goal";
      if (changed.length === 1 && status === "done") return it ? `Mark goal ${it} done` : "Mark a goal done";
      if (changed.length === 1 && str(fields.title)) return `Rename goal${it ? ` ${it}` : ""} to ${q(String(fields.title))}`;
      if (changed.length === 1 && priorityWord(fields.priority))
        return `Change priority of ${it ?? "a goal"} to ${priorityWord(fields.priority)}`;
      return it ? `Change goal ${it}` : "Change a goal";
    }
    default: {
      const verb = toolVerb(tool, fields);
      return verb === "Apply change" ? curly(desc) : it ? `${verb} ${it}` : verb;
    }
  }
}

/**
 * The toast after an approval: "Task deleted", "Project archived". `approvalOutcome` is used with
 * the entity name as the toast's quieter detail.
 */
export function approvalOutcome(tool: string, description: string, input?: Record<string, unknown>): string {
  const fields = { ...inputFromDescription(tool, description), ...(input ?? {}) };
  const status = str(fields.status);
  switch (tool) {
    case "delete_task":
      return "Task deleted";
    case "delete_project":
      return "Project deleted";
    case "delete_calendar_event":
      return "Event cancelled";
    case "delete_memory":
      return "Memory forgotten";
    case "delete_content_item":
      return "Content item deleted";
    case "update_project":
      return status === "archived" ? "Project archived" : status === "paused" ? "Project paused" : status === "done" ? "Project marked done" : "Project changed";
    case "update_goal":
      if (status === "dropped") return "Goal archived";
      if (status === "paused") return "Goal paused";
      if (status === "done") return "Goal marked done";
      if (fields.title !== undefined) return "Goal renamed";
      if (fields.priority !== undefined) return "Priority changed";
      return "Goal changed";
    default:
      return "Change applied";
  }
}

/** The entity an approval is about, curly-quoted, or null. */
export function approvalSubject(description: string): string | null {
  const name = /"([^"]+)"/.exec(description)?.[1];
  return name ? q(clip(name)) : null;
}

/** True when approving destroys something (delete or cancel): Trash icon and a danger-solid button. */
export function isDestructive(tool: string): boolean {
  return tool.startsWith("delete_");
}

/** True when approving archives or pauses rather than edits: Archive icon. */
export function isArchival(tool: string, description: string, input?: Record<string, unknown>): boolean {
  const status = str({ ...inputFromDescription(tool, description), ...(input ?? {}) }.status);
  return status === "archived" || status === "dropped" || status === "paused";
}

const LABELS: Record<string, string> = {
  title: "Title",
  name: "Name",
  description: "Description",
  status: "Status",
  priority: "Priority",
  progress: "Progress",
  // The Inspector's property labels (Goal: Target; Project: Focus), so a row reads like the panel.
  target_date: "Target",
  current_focus: "Focus",
  next_action: "Next action",
  notes: "Notes",
  days: "Days",
  // What a delete takes along (lib/ai/tools.ts delete_project details). Labels fit PropertyRow's
  // 96px column (12px medium): "Also deleted" is 72px, "Stays, unlinked" 88px.
  also_deleted: "Also deleted",
  kept_without_the_project: "Stays, unlinked",
};

/**
 * An approval's tool input as property rows (label, value). Ids and links between records are
 * left out: they mean nothing to a person and the action line already names the record.
 */
export function inputRows(input: Record<string, unknown>, now: Date | null): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  for (const [key, raw] of Object.entries(input)) {
    if (key === "id" || key.endsWith("_id") || raw === null || raw === undefined || raw === "") continue;
    let value: string;
    if (key === "priority" && typeof raw === "number") value = priorityWord(raw) ?? String(raw);
    else if (key === "status" && typeof raw === "string") value = STATUS[raw] ?? raw.charAt(0).toUpperCase() + raw.slice(1);
    else if (key === "progress" && typeof raw === "number") value = `${raw}%`;
    else if (/(_date|_at|deadline|scheduled_for)$/.test(key) && typeof raw === "string") value = formatDay(raw, now) || raw;
    else if (typeof raw === "boolean") value = raw ? "Yes" : "No";
    else if (typeof raw === "string" || typeof raw === "number") value = clip(String(raw), 120);
    else continue;
    const label = LABELS[key] ?? (key.charAt(0).toUpperCase() + key.slice(1)).replace(/_/g, " ");
    rows.push({ label, value });
  }
  return rows;
}

/** Where a missing thing lives: the page a failed receipt opens instead of Retry. */
const AREA: Record<string, { label: string; href: string }> = {
  task: { label: "Open Tasks", href: "/tasks" },
  project: { label: "Open Projects", href: "/projects" },
  experiment: { label: "Open Projects", href: "/projects" },
  goal: { label: "Open Goals & habits", href: "/goals" },
  habit: { label: "Open Goals & habits", href: "/goals" },
  course: { label: "Open University", href: "/university" },
  assessment: { label: "Open University", href: "/university" },
  event: { label: "Open Calendar", href: "/calendar" },
  memory: { label: "Open Memory", href: "/memory" },
  "content item": { label: "Open Content", href: "/content" },
  skill: { label: "Open Learning", href: "/learning" },
  resource: { label: "Open Learning", href: "/learning" },
  workout: { label: "Open Fitness", href: "/fitness" },
};

/** "task" from "Task not found", else the tool's own noun ("update_project" -> "project"). */
function missingNoun(tool: string, error: string): string | null {
  const named = /^(?:the )?([a-z][a-z ]{1,30}?) not found\.?$/i.exec(error.trim());
  if (named) return named[1].toLowerCase();
  const m = /^(?:create|update|delete|complete|defer|log)_([a-z_]+?)s?$/.exec(tool);
  return m ? (NOUN[m[1]] ?? m[1].replace(/_/g, " ")) : null;
}

/** One tool event (live or stored) as a receipt. Read-only events never become receipts. */
export function toReceipt(a: RawAction, opts: { input?: Record<string, unknown>; now?: Date } = {}): Receipt {
  const now = opts.now ?? new Date();
  if (a.pending_id) {
    const action = approvalAction(a.tool, a.summary, opts.input);
    return { tool: a.tool, status: "pending", text: `${action} needs your approval`, pendingId: a.pending_id, action };
  }
  // Live events carry the result; stored turns keep only its error. Turns stored before that
  // kept the reason in the summary at most ("Invalid input for x"), never in "x failed".
  const error = str(a.error) ?? resultError(a.result);
  if (!a.ok || error) {
    const fromSummary = !a.ok && !/^\w+ failed$/.test(a.summary.trim()) ? a.summary : null;
    const cause = error ?? fromSummary;
    const verb = failedVerb(a.tool);
    let reason = failureReason(cause);
    let open: Receipt["open"];
    if (cause && /not found/i.test(cause)) {
      const noun = missingNoun(a.tool, cause);
      // "Couldn't log the time: the task wasn't found"; "Couldn't update a project: it wasn't found".
      if (noun && !verb.includes(noun)) reason = `the ${noun} wasn't found`;
      if (noun && AREA[noun]) open = AREA[noun];
    }
    return { tool: a.tool, status: "failed", text: `Couldn't ${verb}${reason ? `: ${reason}` : ""}`, ...(open ? { open } : {}) };
  }
  const row = isRecord(a.result) ? a.result : {};
  const text = okFromResult(a.tool, { ...row, ...(opts.input ?? {}) }, now) ?? okFromSummary(a.tool, a.summary, now);
  return { tool: a.tool, status: "ok", text };
}

// ---------- Approvals: when ----------

/** "Proposed by the assistant 2m ago." from a stored timestamp. */
export function proposedAgo(rel: string): string {
  if (!rel) return "Proposed by the assistant.";
  if (rel === "now") return "Proposed by the assistant just now.";
  if (/^\d+[mh]$/.test(rel)) return `Proposed by the assistant ${rel} ago.`;
  return `Proposed by the assistant on ${rel}.`;
}

// ---------- Status line ----------

/** The answer's first sentence in plain words (no markdown marks), for the thread's status line. */
export function firstSentence(markdown: string, max = 160): string {
  const lines = markdown
    .replace(/```[\s\S]*?```/g, "")
    .split("\n")
    .map((l) =>
      l
        .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/, "")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__|\*|`|~~)/g, "")
        .trim(),
    )
    .filter(Boolean);
  const first = lines[0] ?? "";
  const sentence = /^.+?[.!?](?=\s|$)/.exec(first)?.[0] ?? first;
  return clip(sentence, max);
}

/** What the thread's status line needs from a run (store.ts Run). */
export type AnnouncedRun = {
  status: "running" | "done" | "error" | "stopped";
  answer: string;
  receipts: readonly Receipt[];
  trace: readonly unknown[];
  error: string | null;
};

/**
 * The newest live run as one sentence for screen readers (WCAG 4.1.3). It changes only when the
 * run does ("Working on it." while it streams, then the reply), never per streamed word.
 */
export function runAnnouncement(run: AnnouncedRun): string {
  if (run.status === "running") return "Working on it.";
  if (run.status === "stopped") return "Stopped.";
  const parts: string[] = [];
  if (run.status === "error") {
    const partial = !!run.answer.trim() || run.receipts.length > 0 || run.trace.length > 0;
    parts.push(partial ? "The assistant stopped partway." : "Couldn't reach the assistant.");
    const detail = runErrorDetail(run.error ?? "");
    if (detail) parts.push(detail);
  } else {
    const first = firstSentence(run.answer);
    parts.push(first ? `Replied: ${/[.!?:…]$/.test(first) ? first : `${first}.`}` : "Done.");
  }
  const pending = run.receipts.filter((r) => r.status === "pending").length;
  const failed = run.receipts.filter((r) => r.status === "failed");
  if (pending) parts.push(`${pluralize(pending, "change")} ${pending === 1 ? "needs" : "need"} your approval.`);
  if (failed.length === 1) parts.push(`${failed[0].text}.`);
  else if (failed.length) parts.push(`${failed.length} changes didn't go through.`);
  return parts.join(" ");
}

// ---------- Errors ----------

/**
 * A run that could not reach the assistant, as the quieter detail after "Couldn't reach the
 * assistant." Env var names and raw payloads stay out of the UI.
 */
export function runErrorDetail(error: string): string | null {
  if (/rate limit/i.test(error)) return "It's busy right now. Try again in a minute.";
  if (/api key/i.test(error)) return "Add your API key in Settings.";
  if (/failed to fetch|network|load failed/i.test(error)) return "Check that the app is running.";
  if (/[A-Z_]{6,}|[{}[\]]/.test(error)) return null;
  const clean = error.replace(/^The assistant request failed(?: \(\d+\))?:\s*/i, "").replace(/\.$/, "");
  return clean ? `${clip(clean.charAt(0).toUpperCase() + clean.slice(1), 100)}.` : null;
}

