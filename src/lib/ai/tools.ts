import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { syncedEventRefusal } from "../calendar";
import { normalizeHm } from "../day";
import { db } from "../db";
import { fitnessSummary } from "../fitness";
import { startSession } from "../focus";
import { fmtDuration, priorityLabel } from "../format";
import { habitDay, habitStatuses, setHabitDone } from "../habits";
import { retrieveMemories } from "../memory";
import { detectPatterns } from "../patterns";
import { gradeSummary, scoreTasks } from "../priority";
import { INTAKE_TOPIC_KEYS, updateIntake } from "../onboarding";
import { planAllPrep, planCoursePrep } from "../prep";
import { getDayState, getProfile, rankingInputs, saveDayState, saveProfile, type Profile } from "../profile";
import { RECURRENCE_FORMS, validateRecurrence } from "../recurrence";
import * as repo from "../repo";
import { weeklyStats } from "../snapshot";
import { isoDate, pad } from "../time";
import {
  CONTENT_STATUSES,
  MEMORY_TYPES,
  type Activity,
  type Assessment,
  type CalendarEvent,
  type ContentItem,
  type Course,
  type Goal,
  type Memory,
  type PendingAction,
  type PlanBlock,
  type Project,
  type Resource,
  type Skill,
  type Task,
} from "../types";
import { deleteImpact, restoreDeleted, snapshotForDelete, type DeleteSnapshot } from "../undo";
import { secondPerson } from "../voice";
import { projectWorkspace } from "../workspace";
import { STOPPED_SENTENCE } from "./errors";

/** Accept 12, "12" or "t12" for ids (context shows ids with a letter prefix). */
const Id = z.preprocess(
  (v) => (typeof v === "string" ? Number(v.replace(/^[a-z]+/i, "")) : v),
  z.number().int().positive(),
);
const Priority = z.number().int().min(1).max(5);
/** The scale is said where things are created; update tools reuse it without repeating it. */
const PriorityScale = Priority.describe("1 = highest, 5 = lowest");
const Energy = z.enum(["low", "medium", "high"]);

// ---------- Dates and times ----------
// Plan blocks are compared as strings and deadlines are parsed as local time, so a "9:00" or a
// "Friday" would silently mis-sort. The model gets the validation error back and corrects itself;
// harmless variants (a single-digit hour, seconds, a space for T) are normalised instead.

/** True when the YYYY-MM-DD at the start of `s` is a real calendar day (no Feb 30). */
const realDay = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
};
const tidyDate = (v: unknown) =>
  typeof v === "string" ? v.trim().replace(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2})(?::\d{2})?$/, "$1T$2").replace(/T(\d):/, "T0$1:") : v;
/** "09:30" for "9:30" or "09:30:00" (lib/day normalizeHm, which every HH:MM reader shares); anything else is left to fail. */
const tidyTime = (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.trim().replace(/^(\d{1,2}:\d{2}):\d{2}$/, "$1");
  return t === "24:00" ? t : (normalizeHm(t) ?? v);
};

const HM = "([01]\\d|2[0-3]):[0-5]\\d";
/** A day: YYYY-MM-DD. A field that describes itself repeats the format in its own description. */
const DayStr = z
  .preprocess(tidyDate, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD").refine(realDay, "not a real date"))
  .describe("YYYY-MM-DD");
/** A day, or a local date and time. */
const DateStr = z
  .preprocess(
    tidyDate,
    z.string().regex(new RegExp(`^\\d{4}-\\d{2}-\\d{2}(T${HM})?$`), "use YYYY-MM-DD or YYYY-MM-DDTHH:MM").refine(realDay, "not a real date"),
  )
  .describe("YYYY-MM-DD or YYYY-MM-DDTHH:MM, local");
/** A time of day, 24-hour; "24:00" ends a block at midnight. */
const TimeStr = z.preprocess(tidyTime, z.string().regex(new RegExp(`^(${HM}|24:00)$`), "use HH:MM, 24-hour")).describe("HH:MM");
/** A clock time for the profile (working hours, the day's rollover): 00:00 to 23:59. */
const ClockStr = z.preprocess(tidyTime, z.string().regex(new RegExp(`^${HM}$`), "use HH:MM, 24-hour")).describe("HH:MM, 24h");
const minutesOf = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

/** An optional field the model can also clear by passing null. */
const clearable = <T extends z.ZodType>(s: T) => s.nullable().optional();

/** A repeat rule in canonical form ("every monday" is weekly:mon, lib/recurrence); one it can't read is an error to rephrase. */
const Recurrence = z.string().transform((s, ctx) => {
  const checked = validateRecurrence(s);
  if ("error" in checked) {
    ctx.addIssue({ code: "custom", message: checked.error });
    return z.NEVER;
  }
  return checked.rule;
});

/**
 * A task's fields. Only create_task carries the field descriptions; create_tasks, update_task and
 * break_down_task reuse the same fields without repeating them (every request sends every schema).
 */
function taskFields(described: boolean) {
  const d = <T extends z.ZodType>(s: T, text: string) => (described ? s.describe(text) : s);
  return {
    title: z.string(),
    description: z.string().optional(),
    project_id: Id.optional(),
    goal_id: Id.optional(),
    course_id: Id.optional(),
    assessment_id: d(Id, "The exam or assignment this task prepares for").optional(),
    category: z.string().optional(),
    priority: (described ? PriorityScale : Priority).optional(),
    deadline: DateStr.optional(),
    scheduled_for: d(DateStr, "YYYY-MM-DD the user intends to do it").optional(),
    estimate_min: z.number().int().min(1).optional(),
    difficulty: z.number().int().min(1).max(5).optional(),
    energy: Energy.optional(),
    depends_on: d(Id, "A task that must be done first").optional(),
    recurrence: d(Recurrence, `How it repeats: ${RECURRENCE_FORMS}`).optional(),
    ai_notes: d(z.string(), "Your short note on why or how, shown to the user").optional(),
  };
}
const TaskFields = taskFields(true);
const BareTaskFields = taskFields(false);

/** update_task's fields: the same, each clearable with null except the ones a task always has. */
const TaskPatch = {
  ...Object.fromEntries(
    Object.entries(BareTaskFields).map(([k, v]) => [k, k === "title" ? z.string().optional() : k === "priority" ? v : clearable((v as z.ZodOptional<z.ZodType>).unwrap())]),
  ),
  status: z.enum(["todo", "in_progress", "done", "cancelled"]).optional(),
};

type ToolDef = {
  description: string;
  schema: z.ZodType;
  /** Returns true when this particular call needs explicit user confirmation. */
  needsConfirm?: (input: Record<string, unknown>) => boolean;
  describe?: (input: Record<string, unknown>) => string;
  /** Extra facts shown under Details on the approval (what else the change affects). Never run. */
  details?: (input: Record<string, unknown>) => Record<string, unknown>;
  /** The table an update or delete tool changes: its row before the change is read for the receipt. */
  table?: repo.Table;
  /**
   * A list property whose items are tasks: the prompt says "create_task's fields" instead of
   * repeating them (zod still checks every field).
   */
  taskItems?: string;
  run: (input: Record<string, unknown>) => unknown;
};

const name = (table: repo.Table, id: unknown, field = "title") => {
  const row = repo.get<Record<string, unknown>>(table, Number(id));
  return row ? String(row[field] ?? row.name ?? `#${id}`) : `#${id}`;
};

/** A course as people say it: its code, else its name. */
const courseLabel = (id: unknown) => {
  const c = repo.get<Course>("courses", Number(id));
  return c ? (c.code ?? c.name) : `#${id}`;
};

// ---------- Output budget ----------
// Every result goes back to the model, and stays in every later request of the turn. List tools
// return compact rows (empty fields left out, long text only on request) and say when they stop
// early; capToolResult is the last line, cutting at element boundaries with an explicit marker.

/** What a cut list ends with, so the model knows there is more and how to get it. */
export type TruncatedMarker = { truncated: true; omitted: number; hint: string };
const more = (omitted: number, hint: string): TruncatedMarker => ({ truncated: true, omitted, hint });
export const isTruncatedMarker = (v: unknown): v is TruncatedMarker =>
  !!v && typeof v === "object" && (v as { truncated?: unknown }).truncated === true && typeof (v as { omitted?: unknown }).omitted === "number";

/** A row without its empty fields. */
function compact<T extends Record<string, unknown>>(row: T, drop: readonly string[] = []): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) if (v !== null && v !== undefined && v !== "" && !drop.includes(k)) out[k] = v;
  return out as Partial<T>;
}

const clip = (s: string | null | undefined, n: number) => (!s ? s : s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The most a tool result may take, as JSON, when it goes back to the model (capToolResult). */
export const RESULT_CHARS = 20000;

/** How much of one long text (a syllabus's notes, a script) one call returns. */
const TEXT_PAGE = 12000;
/**
 * What a first page keeps, as JSON, however heavy the rest of its result. Past this it is the rest
 * that gives way (a list is cut, a long field shortened), not the page: a page that shrank to fit
 * beside a list the cap cuts anyway would take many more calls to read. Later pages are the text
 * alone (see get_courses and get_content), so they are whole pages.
 */
const SHARED_PAGE = TEXT_PAGE / 2;
/** The fewest characters a page keeps when the text is mostly characters JSON escapes. */
const MIN_PAGE = 2000;

/** The first `n` characters' end in `s`, moved back one so a surrogate pair is never split. */
const safeEnd = (s: string, n: number) => (/[\uD800-\uDBFF]/.test(s[n - 1] ?? "") ? n - 1 : n);

/** What `${field}_rest` says: which characters this page holds and where the next one starts. */
const restNote = (field: string, from: number, end: number, total: number, ask: string) =>
  `Characters ${from}-${end} of ${total}. ${ask} and ${field}_from: ${end} for the rest.`;
const REST_NOTE = /^Characters (\d+)-\d+ of (\d+)\. ([\s\S]*) and (\w+)_from: \d+ for the rest\.$/;

/**
 * Long text a page at a time: `field` holds the part from `from`, and `${field}_rest` says how to ask
 * for more. `room` is what the page may take as JSON (see pageRoom), so a page that shares its
 * result with other data is shortened here, where the rest note can say where it stops, but never
 * below SHARED_PAGE: past that the other data gives way. Should capToolResult still have to cut the
 * page, its rest note moves back with the cut, so no text goes unread.
 */
function textPage(field: string, text: string | null | undefined, from: number, ask: string, room = Infinity): Record<string, unknown> {
  if (!text) return {};
  let part = text.slice(from, from + TEXT_PAGE);
  room = Math.max(room, SHARED_PAGE);
  if (JSON.stringify(part).length > room) {
    let lo = Math.min(MIN_PAGE, part.length);
    let hi = part.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (JSON.stringify(part.slice(0, mid)).length <= room) lo = mid;
      else hi = mid - 1;
    }
    part = part.slice(0, safeEnd(part, lo));
  }
  const end = from + part.length;
  return end < text.length ? { [field]: part, [`${field}_rest`]: restNote(field, from, end, text.length, ask) } : { [field]: part };
}

/**
 * What a page of `field` may take as JSON so that `rest` (the result around it, the page and its
 * rest note left out) still fits in RESULT_CHARS. A little is kept back for the rest note and for
 * timestamps that grow when they are made local.
 */
function pageRoom(rest: unknown, field: string, ask: string, total: number): number {
  const note = JSON.stringify({ [field]: "", [`${field}_rest`]: restNote(field, total, total, total, ask) }).length;
  return RESULT_CHARS - JSON.stringify(rest).length - note - 256;
}

const CUT_HINT = "Narrow the request (an id, a filter, a date range or a lower limit) to see the rest.";

/**
 * The most whole rows (at least one) for which `fits` holds, then `marker(k)` when it says there are
 * more. A list the tool cuts itself, before capToolResult would, so its marker can say exactly
 * where the next call starts (an offset) instead of the cap's generic hint.
 */
function fitRows(rows: unknown[], marker: (kept: number) => TruncatedMarker | null, fits: (list: unknown[]) => boolean): unknown[] {
  const make = (k: number) => {
    const m = marker(k);
    return m ? [...rows.slice(0, k), m] : rows.slice(0, k);
  };
  if (fits(make(rows.length))) return make(rows.length);
  let lo = 1;
  for (let hi = rows.length - 1; lo < hi; ) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(make(mid))) lo = mid;
    else hi = mid - 1;
  }
  return make(lo);
}

/** Texts shorter than this are never shortened, and a shortened one keeps at least KEEP_TEXT characters. */
const LONG_TEXT = 400;
const KEEP_TEXT = 300;

/** The first `keep` characters of `s` (never half a surrogate pair), and how many more there were. */
function shortenText(s: string, keep: number): string {
  const end = safeEnd(s, keep);
  return `${s.slice(0, end).trimEnd()}… [${(s.length - end).toLocaleString("en-US")} more characters not shown]`;
}

/** The page `parent[key]` is, read from its `${key}_rest` note (textPage); null for any other text. */
function pageOf(parent: Record<string | number, unknown> | unknown[], key: string | number) {
  if (Array.isArray(parent) || typeof key !== "string") return null;
  const note = parent[`${key}_rest`];
  const m = typeof note === "string" ? REST_NOTE.exec(note) : null;
  return m && m[4] === key ? { from: Number(m[1]), total: Number(m[2]), ask: m[3] } : null;
}

type Spot = { parent: Record<string, unknown> | unknown[]; key: string | number; size: number };

/**
 * The heaviest thing in a result that can be cut: a list of two or more elements, or a long text
 * not shortened yet. A list is heavier than anything in it, so lists are cut before what they hold.
 */
function heaviestSpot(parent: Spot["parent"], key: string | number, shortened: Set<string>, depth = 0, best?: Spot): Spot | undefined {
  const node = (parent as Record<string | number, unknown>)[key];
  if (typeof node === "string") {
    if (node.length >= LONG_TEXT && !shortened.has(node)) {
      const size = JSON.stringify(node).length;
      if (!best || size > best.size) return { parent, key, size };
    }
    return best;
  }
  if (!node || typeof node !== "object" || depth > 8 || isTruncatedMarker(node)) return best;
  if (Array.isArray(node)) {
    if (node.filter((x) => !isTruncatedMarker(x)).length >= 2) {
      const size = JSON.stringify(node).length;
      return !best || size > best.size ? { parent, key, size } : best;
    }
    node.forEach((_, i) => (best = heaviestSpot(node, i, shortened, depth + 1, best)));
    return best;
  }
  for (const k of Object.keys(node)) best = heaviestSpot(node as Record<string, unknown>, k, shortened, depth + 1, best);
  return best;
}

/**
 * A tool result as JSON of at most `maxChars`, cut where it is heaviest and never mid-value. A list
 * keeps its first elements (at least one) and ends with {truncated, omitted, hint}, keeping the
 * tool's own hint; a text too long on its own (one course's notes, one script) keeps its start and
 * says how many characters are left out. Always valid JSON.
 */
export function capToolResult(value: unknown, maxChars = RESULT_CHARS): string {
  const full = JSON.stringify(value ?? null);
  if (full.length <= maxChars) return full;
  const box: Record<string, unknown> = { v: JSON.parse(full) };
  const total = () => JSON.stringify(box.v).length;
  // Greatest n in lo..hi for which ok(n) holds (ok holds for every smaller n); lo when none does.
  const greatest = (lo: number, hi: number, ok: (n: number) => boolean) => {
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (ok(mid)) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const shortened = new Set<string>();

  for (let guard = 0; guard < 100; guard++) {
    const over = total() - maxChars;
    if (over <= 0) return JSON.stringify(box.v);
    const spot = heaviestSpot(box, "v", shortened);
    if (!spot) break;
    const slot = spot.parent as Record<string | number, unknown>;
    const node = slot[spot.key];
    if (Array.isArray(node)) {
      const items = node.filter((x) => !isTruncatedMarker(x));
      const marks = node.filter(isTruncatedMarker);
      const already = marks.reduce((n, m) => n + m.omitted, 0);
      const make = (k: number) => [...items.slice(0, k), more(items.length - k + already, marks[0]?.hint ?? CUT_HINT)];
      const fitsWith = (k: number) => {
        slot[spot.key] = make(k);
        return total() <= maxChars;
      };
      slot[spot.key] = make(greatest(1, items.length - 1, fitsWith));
    } else {
      const s = node as string;
      const room = spot.size - over; // what this text may take, serialised, for the whole to fit
      const page = pageOf(slot, spot.key);
      if (page) {
        // A page of a long text: it ends at the cut and its rest note moves back there with it, so
        // the next page starts where this one stops and nothing in between goes unread.
        const end = safeEnd(s, greatest(KEEP_TEXT, s.length - 1, (n) => JSON.stringify(s.slice(0, safeEnd(s, n))).length <= room));
        const cut = s.slice(0, end);
        shortened.add(cut);
        slot[spot.key] = cut;
        slot[`${spot.key}_rest`] = restNote(String(spot.key), page.from, page.from + end, page.total, page.ask);
        continue;
      }
      const keep = greatest(KEEP_TEXT, s.length - 1, (n) => JSON.stringify(shortenText(s, n)).length <= room);
      const cut = shortenText(s, keep);
      shortened.add(cut);
      slot[spot.key] = cut;
    }
  }
  // Still too long (many small fields and no list): its start as text, and how much is left out.
  const text = JSON.stringify(box.v);
  const partial = (n: number) => JSON.stringify({ truncated: true, omitted_chars: text.length - n, hint: CUT_HINT, partial: text.slice(0, n) });
  return partial(greatest(0, text.length, (n) => partial(n).length <= maxChars));
}

// ---------- Timestamps ----------
// SQLite's datetime('now') and toISOString() are UTC; every date the model writes or reads
// elsewhere is local. Timestamps in results are converted to local time with the UTC offset, so
// "2026-10-10 07:17:53" (UTC) reads "2026-10-10T03:17-04:00" and can't be mistaken for local.

const STAMP_KEYS = new Set(["created_at", "updated_at", "completed_at", "started_at", "ended_at", "last_confirmed", "last_synced", "read_at", "scheduled_at", "prep_planned_at", "at"]);
const UTC_STAMP = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2}|T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)$/;

/** A UTC timestamp as local time with its offset: "2026-10-10T03:17-04:00". */
export function localStamp(utc: string): string {
  const d = new Date(utc.includes("T") ? utc : `${utc.replace(" ", "T")}Z`);
  if (isNaN(d.getTime())) return utc;
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

/** The result with every UTC timestamp field in local time (see localStamp). */
function localizeStamps(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== "object" || value instanceof Promise) return value;
  if (Array.isArray(value)) return value.map((v) => localizeStamps(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = typeof v === "string" ? (STAMP_KEYS.has(k) && UTC_STAMP.test(v) ? localStamp(v) : v) : localizeStamps(v, depth + 1);
  }
  return out;
}

/** The UTC "YYYY-MM-DD HH:MM:SS" at local midnight starting `day`, for comparing with created_at. */
const utcAtLocalMidnight = (day: string) => new Date(`${day}T00:00`).toISOString().slice(0, 19).replace("T", " ");

// ---------- Rows the model reads ----------

/** A task as list tools return it: no description or notes unless asked, empty fields left out. */
function taskRow(t: Task, details = false) {
  return compact(t as unknown as Record<string, unknown>, details ? ["updated_at"] : ["description", "ai_notes", "updated_at", "started_at", "created_by"]);
}

/** Marks tasks the assistant added (provenance: the Inspector says "Added by the assistant"). */
function byAssistant<T extends { id: number } | undefined>(task: T): T {
  if (!task) return task;
  db().prepare(`UPDATE tasks SET created_by = 'assistant' WHERE id = ?`).run(task.id);
  return { ...task, created_by: "assistant" };
}

/** True when making `id` wait on `on` would close a loop (on already waits, directly or not, on id). */
function wouldLoop(id: number, on: number): boolean {
  const next = db().prepare(`SELECT depends_on FROM tasks WHERE id = ?`);
  let cur: number | null = on;
  for (let i = 0; cur != null && i < 100; i++) {
    if (cur === id) return true;
    cur = (next.get(cur) as { depends_on: number | null } | undefined)?.depends_on ?? null;
  }
  return false;
}

/** Tasks created after `afterId` that a prep step turned into (what a plan_prep call scheduled). */
function prepTasksSince(afterId: number): Task[] {
  return db()
    .prepare(`SELECT * FROM tasks WHERE id > ? AND id IN (SELECT task_id FROM prep_steps WHERE task_id IS NOT NULL) ORDER BY scheduled_for, id`)
    .all(afterId) as Task[];
}
const maxTaskId = () => (db().prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM tasks`).get() as { m: number }).m;

/**
 * Content fields with the publishing rule Content's board follows (content/_components movePatch):
 * a piece that is published, or a change that publishes or dates one, is dated today when it has
 * no date or a later one, since a publish date is when it went out. An earlier date is kept (a
 * piece that went out last week).
 */
function publishDated(fields: Record<string, unknown>, before?: Pick<ContentItem, "status" | "publish_date">): Record<string, unknown> {
  const status = fields.status ?? before?.status;
  if (status !== "published" || (before && !("status" in fields) && !("publish_date" in fields))) return fields;
  const date = "publish_date" in fields ? (fields.publish_date as string | null | undefined) : before?.publish_date;
  const today = isoDate();
  return !date || date.slice(0, 10) > today ? { ...fields, publish_date: today } : fields;
}

/**
 * A course's grade numbers. gradeSummary also carries the whole course row (syllabus notes and
 * all), which made every course's notes go out twice; only the numbers are the model's.
 */
function gradeNumbers(c: Course, target?: number) {
  const { current, gradedWeight, remainingWeight, neededForTarget } = gradeSummary(c, target ?? c.target_grade);
  return compact({ current, gradedWeight, remainingWeight, neededForTarget, target: target ?? c.target_grade });
}

// ---------- Plans ----------

/** A day's plan as the model reads it: each block with its kind and linked task. */
function planView(date: string) {
  const plan = repo.getPlan(date);
  if (!plan) return { date, blocks: [], note: "No plan saved for this day." };
  const title = db().prepare(`SELECT title, status FROM tasks WHERE id = ?`);
  return {
    date,
    ...(plan.summary ? { summary: plan.summary } : {}),
    blocks: plan.blocks.map((b) => {
      const t = b.task_id ? (title.get(b.task_id) as { title: string; status: string } | undefined) : undefined;
      return compact({ start: b.start, end: b.end, title: b.title, kind: b.kind ?? null, task_id: b.task_id ?? null, task: t ? `${t.title} (${t.status})` : null });
    }),
  };
}

/**
 * The day's held slots (blocks set aside for a task moved off today, repo holdPlanSlot) that a merge
 * keeps: outside the re-planned range, for tasks without a block now. savePlan alone drops them all,
 * and then moving such a task back today (Undo) no longer returns its slot.
 */
function heldOutside(date: string, from: number, to: number, planned: Set<number | null | undefined>): string | null {
  const row = db().prepare(`SELECT held_blocks FROM plans WHERE date = ?`).get(date) as { held_blocks: string | null } | undefined;
  if (!row?.held_blocks) return null;
  try {
    const held = JSON.parse(row.held_blocks) as Record<string, PlanBlock[]>;
    const keep = Object.entries(held).filter(
      ([taskId, slots]) => !planned.has(Number(taskId)) && slots.every((b) => minutesOf(b.end) <= from || minutesOf(b.start) >= to),
    );
    return keep.length ? JSON.stringify(Object.fromEntries(keep)) : null;
  } catch {
    return null;
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const codeKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Links task blocks the model left unlinked to the open task they stand for: one whose title
 * matches the block's, else (a block of kind task) the one task scheduled that day for a course the
 * block names ("CSC 263 midterm review" and the CSC263 prep task scheduled that day). Only an
 * unambiguous match is linked.
 */
function autoLink(blocks: PlanBlock[], date: string, taken: Set<number>): { blocks: PlanBlock[]; linked: { title: string; task_id: number; task: string }[] } {
  const open = db().prepare(`SELECT id, title, course_id, scheduled_for FROM tasks WHERE status IN ('todo','in_progress')`).all() as Pick<Task, "id" | "title" | "course_id" | "scheduled_for">[];
  const courses = repo.list<Course>("courses", "code IS NOT NULL", [], "id ASC");
  const linked: { title: string; task_id: number; task: string }[] = [];
  const out = blocks.map((b) => {
    if (b.task_id || (b.kind && b.kind !== "task")) return b;
    const free = open.filter((t) => !taken.has(t.id));
    const bt = norm(b.title);
    let hits = free.filter((t) => {
      const tt = norm(t.title);
      const [short, long] = tt.length < bt.length ? [tt, bt] : [bt, tt];
      return tt === bt || (short.length >= 12 && long.includes(short));
    });
    // By course only for a block marked as task work: "CSC263 office hours" is not the prep task.
    if (hits.length !== 1 && b.kind === "task") {
      const named = courses.filter((c) => c.code && codeKey(b.title).includes(codeKey(c.code)));
      hits = named.length
        ? free.filter((t) => named.some((c) => c.id === t.course_id) && (t.scheduled_for ?? "").slice(0, 10) === date)
        : [];
    }
    if (hits.length !== 1) return b;
    taken.add(hits[0].id);
    linked.push({ title: b.title, task_id: hits[0].id, task: hits[0].title });
    return { ...b, kind: b.kind ?? "task", task_id: hits[0].id };
  });
  return { blocks: out, linked };
}

// ---------- Deletes ----------

/** What a delete takes along, in words: "10 metric readings and 2 experiments". */
const THINGS: Record<string, [string, string]> = {
  metrics: ["metric reading", "metric readings"],
  experiments: ["experiment", "experiments"],
  assessments: ["assessment", "assessments"],
  prep_steps: ["prep step", "prep steps"],
  memories: ["memory", "memories"],
  habit_logs: ["check-in", "check-ins"],
  events: ["event", "events"],
  tasks: ["task", "tasks"],
  open_tasks: ["open task", "open tasks"],
  finished_tasks: ["closed task", "closed tasks"],
  courses: ["course", "courses"],
  content_items: ["content item", "content items"],
  skills: ["skill", "skills"],
  resources: ["resource", "resources"],
  focus_sessions: ["focus session", "focus sessions"],
  documents: ["document", "documents"],
  goals: ["goal", "goals"],
  projects: ["project", "projects"],
};
const things = (counts: Record<string, number>) => {
  const parts = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([t, n]) => `${n} ${(THINGS[t] ?? [t.replace(/_/g, " "), t.replace(/_/g, " ")])[n === 1 ? 0 : 1]}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");
};

/** A delete tool's run: removes the row, or says it wasn't found (never a quiet {deleted:false}). */
const removeRow = (table: repo.Table, noun: string) => (i: Record<string, unknown>) =>
  repo.remove(table, Number(i.id)) ? { deleted: true, id: Number(i.id) } : { error: `${noun} not found` };

export const TOOLS: Record<string, ToolDef> = {
  // ---------- Tasks ----------
  get_tasks: {
    description:
      "List tasks with filters, beyond the ranked tasks in context. Descriptions and notes come only with ids or include_details.",
    schema: z.object({
      status: z.enum(["open", "done", "cancelled", "all"]).optional().describe("default open"),
      ids: z.array(Id).optional(),
      project_id: Id.optional(),
      course_id: Id.optional(),
      goal_id: Id.optional(),
      assessment_id: Id.optional(),
      query: z.string().optional().describe("substring match on title"),
      include_details: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional().describe("default 40"),
    }),
    run: (i) => {
      const where: string[] = [];
      const params: unknown[] = [];
      const ids = (i.ids as number[] | undefined) ?? [];
      const st = (i.status as string) ?? (ids.length ? "all" : "open");
      if (st === "open") where.push("status IN ('todo','in_progress')");
      if (st === "done") where.push("status = 'done'");
      if (st === "cancelled") where.push("status = 'cancelled'");
      if (ids.length) { where.push(`id IN (${ids.map(() => "?").join(",")})`); params.push(...ids); }
      for (const k of ["project_id", "course_id", "goal_id", "assessment_id"]) if (i[k]) { where.push(`${k} = ?`); params.push(i[k]); }
      if (i.query) { where.push("title LIKE ?"); params.push(`%${i.query}%`); }
      const filter = where.join(" AND ") || "1=1";
      const limit = (i.limit as number | undefined) ?? 40;
      const order =
        st === "done" ? "completed_at DESC, id DESC" : "CASE status WHEN 'in_progress' THEN 0 ELSE 1 END, COALESCE(deadline, scheduled_for, '9999') ASC, priority ASC, id ASC";
      const rows = repo.list<Task>("tasks", filter, params, `${order} LIMIT ${limit}`);
      const total = (db().prepare(`SELECT COUNT(*) AS n FROM tasks WHERE ${filter}`).get(...params) as { n: number }).n;
      const out: unknown[] = rows.map((t) => taskRow(t, ids.length > 0 || i.include_details === true));
      if (total > rows.length) out.push(more(total - rows.length, "Narrow with project_id, course_id, query or status, or raise limit."));
      return out;
    },
  },
  get_prioritized_tasks: {
    description:
      "Run the priority engine for a specific situation (free minutes, energy). Omitted values default to the current free time and energy, as on Today. Returns tasks with scores and reasons.",
    schema: z.object({ available_min: z.number().int().optional(), energy: Energy.optional(), limit: z.number().int().optional() }),
    run: (i) => {
      const current = rankingInputs();
      return scoreTasks({ availableMin: (i.available_min as number | undefined) ?? current.availableMin, energy: (i.energy as z.infer<typeof Energy> | undefined) ?? current.energy })
        .slice(0, (i.limit as number) ?? 10)
        // ranked_due: the date its urgency counts from (a study session's or prep step's exam date);
        // holds: what lowered its rank. Both only when they say something.
        .map((t) =>
          compact({
            id: t.id,
            title: t.title,
            score: t.score,
            reasons: t.reasons,
            holds: t.holds?.length ? t.holds : undefined,
            estimate_min: t.estimate_min,
            deadline: t.deadline,
            ranked_due: t.ranked_due && t.ranked_due !== t.deadline ? t.ranked_due : undefined,
            scheduled_for: t.scheduled_for,
            project: t.project_name ?? t.course_name,
            blocked: t.blocked || undefined,
          }),
        );
    },
  },
  create_task: {
    description: "Create a task. Fill in as much metadata as you can infer (project, goal, deadline, estimate, energy, priority).",
    schema: z.object(TaskFields),
    run: (i) => byAssistant(repo.createTask(i)),
  },
  create_tasks: {
    description: "Create several tasks at once. To split an existing task, use break_down_task.",
    schema: z.object({ tasks: z.array(z.object(BareTaskFields)) }),
    taskItems: "tasks",
    run: (i) => (i.tasks as Record<string, unknown>[]).map((t) => byAssistant(repo.createTask(t))),
  },
  break_down_task: {
    description:
      "Split a task into 2 to 6 concrete steps. They keep its links and deadline and take over its dependents and plan blocks; the task is cancelled, or kept until the last step (keep_original, default for a repeating task).",
    schema: z.object({
      id: Id,
      steps: z.array(z.object(BareTaskFields)).min(1).max(8).describe("In order"),
      sequential: z.boolean().optional().describe("Each step waits on the one before it, so the first leads (default); false only for steps done in any order"),
      keep_original: z.boolean().optional(),
    }),
    table: "tasks",
    taskItems: "steps",
    run: (i) => {
      const original = repo.get<Task>("tasks", Number(i.id));
      if (!original) return { error: "task not found" };
      if (original.status === "done" || original.status === "cancelled") return { error: `the task is already ${original.status}` };
      const inherit: Record<string, unknown> = {};
      for (const k of ["project_id", "goal_id", "course_id", "assessment_id", "deadline", "category", "priority"] as const) if (original[k] != null) inherit[k] = original[k];
      const created: Task[] = [];
      // Steps run in order unless the model says they don't: only the first is free, so it is the
      // one that ranks first (and the Now block shows), and the original's dependents, which move
      // to the last step below, give their "unblocks" lift to a step that still waits.
      const sequential = i.sequential !== false;
      for (const s of i.steps as Record<string, unknown>[]) {
        // A step waits on what it names, else the step before it (sequential), else on what the
        // original waited on; never on the original, which it replaces.
        const own = s.depends_on === original.id ? undefined : s.depends_on;
        const dependsOn = own ?? (sequential && created.length ? created[created.length - 1].id : (original.depends_on ?? undefined));
        created.push(byAssistant(repo.createTask({ ...inherit, ...s, depends_on: dependsOn })));
      }
      const first = created[0];
      const last = created[created.length - 1];
      const stepIds = created.map((t) => t.id);
      // Whatever waited on the original waits on the work that replaces it.
      db()
        .prepare(`UPDATE tasks SET depends_on = ?, updated_at = datetime('now') WHERE depends_on = ? AND id NOT IN (${stepIds.map(() => "?").join(",")})`)
        .run(last.id, original.id, ...stepIds);
      // The original's plan blocks, today and later, become the first step's.
      const plans = db().prepare(`SELECT date, blocks FROM plans WHERE date >= ?`).all(isoDate()) as { date: string; blocks: string }[];
      for (const p of plans) {
        const blocks = JSON.parse(p.blocks) as PlanBlock[];
        if (!blocks.some((b) => b.task_id === original.id)) continue;
        const moved = blocks.map((b) => (b.task_id === original.id ? { ...b, task_id: first.id, title: first.title } : b));
        db().prepare(`UPDATE plans SET blocks = ? WHERE date = ?`).run(JSON.stringify(moved), p.date);
      }
      const keep = (i.keep_original as boolean | undefined) ?? !!original.recurrence;
      const after = keep ? repo.updateTask(original.id, { depends_on: last.id }) : repo.updateTask(original.id, { status: "cancelled" });
      return {
        original: { id: original.id, title: original.title, status: after?.status, ...(keep ? { depends_on: last.id } : {}) },
        steps: created.map((t) => taskRow(t)),
      };
    },
  },
  update_task: {
    description:
      "Update a task; null clears a field. Moving a date here is a planned change and doesn't count as a deferral; when the user is putting a task off, use defer_task.",
    schema: z.object({
      id: Id,
      ...TaskPatch,
      repeat_from_here: z.boolean().optional().describe("For a repeating task moved 'from now on': its new dates become the series' rhythm"),
    }),
    table: "tasks",
    run: (i) => {
      const { id, repeat_from_here, ...rest } = i;
      if (rest.depends_on != null) {
        if (Number(rest.depends_on) === Number(id)) return { error: "a task can't wait on itself" };
        if (!repo.get<Task>("tasks", Number(rest.depends_on))) return { error: "the task it should wait on wasn't found" };
        if (wouldLoop(Number(id), Number(rest.depends_on))) return { error: "that would make the two tasks wait on each other" };
      }
      // The assistant's moves are planned (a recovery day, a re-plan), not procrastination. A date
      // moves only this occurrence (lib/recurrence), unless the user moved the series: Repeat from
      // here, as the task's toast offers.
      const after = repo.updateTask(Number(id), rest, { origin: "assistant" });
      if (!after) return { error: "task not found" };
      if (repeat_from_here === true && !after.recurrence) return { ...after, note: "It doesn't repeat, so only its dates changed." };
      return repeat_from_here === true ? (repo.restartSeries(after.id) ?? after) : after;
    },
  },
  complete_task: {
    description: "Mark a task done. Pass minutes_spent if the user said how long it took.",
    schema: z.object({ id: Id, minutes_spent: z.number().int().min(0).optional() }),
    table: "tasks",
    run: (i) => repo.updateTask(Number(i.id), { status: "done", minutes_spent: i.minutes_spent }) ?? { error: "task not found" },
  },
  defer_task: {
    description: "Push a task to a later day (counts as a deferral for procrastination tracking).",
    schema: z.object({ id: Id, days: z.number().int().min(1).optional() }),
    table: "tasks",
    run: (i) => repo.deferTask(Number(i.id), (i.days as number) ?? 1) ?? { error: "task not found" },
  },
  delete_task: {
    description: "Delete a task permanently. Requires user confirmation. To keep its history, cancel it instead.",
    schema: z.object({ id: Id }),
    needsConfirm: () => true,
    describe: (i) => `Delete task "${name("tasks", i.id)}"`,
    table: "tasks",
    run: removeRow("tasks", "task"),
  },

  // ---------- Projects ----------
  get_projects: {
    description:
      "List projects (startups, learning, content, university, personal) with open task counts; get_project_workspace has one in full.",
    schema: z.object({ include_inactive: z.boolean().optional() }),
    run: (i) =>
      (
        db()
          .prepare(
            `SELECT p.*, (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status IN ('todo','in_progress')) AS open_tasks
             FROM projects p ${i.include_inactive ? "" : "WHERE p.status = 'active'"} ORDER BY p.priority, p.id`,
          )
          .all() as (Project & { open_tasks: number })[]
      ).map((p) => compact({ ...p, description: clip(p.description, 240) }, ["notes", "updated_at"])),
  },
  create_project: {
    description: "Create a project/workspace.",
    schema: z.object({
      name: z.string(),
      kind: z.enum(["startup", "learning", "content", "university", "personal"]),
      description: z.string().optional(),
      priority: PriorityScale.optional(),
      goal_id: Id.optional(),
      current_focus: z.string().optional(),
      next_action: z.string().optional(),
      notes: z.string().optional(),
    }),
    run: (i) => repo.insert<Project>("projects", i),
  },
  update_project: {
    description:
      "Update a project's focus, next action, notes, priority or status; null clears a field. Archiving/pausing requires confirmation.",
    schema: z.object({
      id: Id,
      name: z.string().optional(),
      description: clearable(z.string()),
      status: z.enum(["active", "paused", "done", "archived"]).optional(),
      priority: Priority.optional(),
      goal_id: clearable(Id),
      current_focus: clearable(z.string()),
      next_action: clearable(z.string()),
      notes: clearable(z.string()),
    }),
    table: "projects",
    needsConfirm: (i) => !!i.status && i.status !== "active",
    describe: (i) => `Set project "${name("projects", i.id, "name")}" to ${i.status}`,
    run: (i) => {
      const { id, ...rest } = i;
      return repo.update<Project>("projects", Number(id), rest) ?? { error: "project not found" };
    },
  },
  delete_project: {
    description:
      "Delete a project with its metric readings and experiments; its tasks and other items stay, unlinked. Offer archiving it instead, or cancelling its open tasks. Requires confirmation.",
    schema: z.object({ id: Id }),
    needsConfirm: () => true,
    describe: (i) => {
      const { deleted } = deleteImpact("projects", Number(i.id));
      const gone = things(deleted);
      return `Delete project "${name("projects", i.id, "name")}"${gone ? ` and its ${gone}` : ""}`;
    },
    details: (i) => {
      const { deleted, unlinked } = deleteImpact("projects", Number(i.id));
      const open = (db().prepare(`SELECT COUNT(*) AS n FROM tasks WHERE project_id = ? AND status IN ('todo','in_progress')`).get(Number(i.id)) as { n: number }).n;
      const done = (unlinked.tasks ?? 0) - open;
      const stays = things({ open_tasks: open, finished_tasks: done, ...unlinked, tasks: 0 });
      return { ...(things(deleted) ? { also_deleted: things(deleted) } : {}), ...(stays ? { kept_without_the_project: stays } : {}) };
    },
    table: "projects",
    run: removeRow("projects", "project"),
  },

  // ---------- Goals ----------
  get_goals: {
    description: "List goals with progress and linked open-task counts.",
    schema: z.object({ include_inactive: z.boolean().optional() }),
    run: (i) =>
      db()
        .prepare(
          `SELECT g.*, (SELECT COUNT(*) FROM tasks t WHERE t.goal_id = g.id AND t.status IN ('todo','in_progress')) AS open_tasks
           FROM goals g ${i.include_inactive ? "" : "WHERE g.status = 'active'"} ORDER BY g.priority, g.id`,
        )
        .all(),
  },
  create_goal: {
    description: "Create a long-term goal.",
    schema: z.object({
      title: z.string(),
      description: z.string().optional(),
      area: z.enum(["career", "business", "education", "health", "brand", "personal"]),
      priority: PriorityScale.optional(),
      target_date: DayStr.optional(),
      parent_id: Id.optional(),
    }),
    run: (i) => repo.insert<Goal>("goals", i),
  },
  update_goal: {
    description:
      "Update a goal; null clears a field. Progress/notes update immediately; changing title, priority or status of a goal requires confirmation.",
    schema: z.object({
      id: Id,
      title: z.string().optional(),
      description: clearable(z.string()),
      priority: Priority.optional(),
      target_date: clearable(DayStr),
      progress: z.number().int().min(0).max(100).optional(),
      status: z.enum(["active", "paused", "done", "dropped"]).optional(),
    }),
    table: "goals",
    needsConfirm: (i) => i.title !== undefined || i.status !== undefined || i.priority !== undefined,
    describe: (i) => {
      const changes = ["title", "priority", "status", "progress", "target_date"].filter((k) => i[k] !== undefined).map((k) => `${k} to ${i[k]}`);
      return `Change goal "${name("goals", i.id)}": ${changes.join(", ")}`;
    },
    run: (i) => {
      const { id, ...rest } = i;
      return repo.update<Goal>("goals", Number(id), rest) ?? { error: "goal not found" };
    },
  },

  // ---------- University ----------
  get_courses: {
    description:
      "Courses with grade summary and assessments. Syllabus notes (weekly topics, readings, policies) come one course at a time, with course_id.",
    schema: z.object({
      course_id: Id.optional(),
      include_notes: z.boolean().optional().describe("default: with course_id"),
      notes_from: z.number().int().min(0).optional().describe("where long notes continue; that page is the notes alone"),
    }),
    run: (i) => {
      const one = i.course_id ? repo.get<Course>("courses", Number(i.course_id)) : undefined;
      if (i.course_id && !one) return { error: "course not found" };
      const notes = (i.include_notes as boolean | undefined) ?? !!one;
      const from = one ? ((i.notes_from as number | undefined) ?? 0) : 0;
      if (one?.notes && notes && from > 0) {
        // A later page is the notes alone: the grade and assessments came with the first page, and
        // sending them again would only crowd the page out.
        const id = compact({ id: one.id, code: one.code, name: one.name });
        const ask = `Call get_courses with course_id ${one.id}`;
        return [{ ...id, ...textPage("notes", one.notes, from, ask, pageRoom([id], "notes", ask, one.notes.length)) }];
      }
      return (one ? [one] : repo.list<Course>("courses", "1=1", [], "name ASC")).map((c) => {
        const head = compact(c, ["notes", "created_at"]);
        const grade = gradeNumbers(c);
        let assessments: unknown[] = repo
          .list<Assessment>("assessments", "course_id = ?", [c.id], "COALESCE(due_at, '9999') ASC, id ASC")
          .map((a) => compact(a, notes ? ["course_id", "created_at", "prep_planned_at"] : ["course_id", "created_at", "prep_planned_at", "notes"]));
        const ask = `Call get_courses with course_id ${c.id}`;
        // One course's first page shares the result with its assessments: it takes what they leave,
        // down to what its notes need (all of short notes, else SHARED_PAGE). Past that the later
        // assessments give way, with a pointer to the tool that lists them, so the page never shrinks
        // to a sliver beside a list that is cut anyway, and short notes never hold back room they
        // don't use. One course's list always fits on its own: the cap would cut it with no pointer.
        const paged = !!one && notes && !!c.notes;
        const need = paged ? Math.min(SHARED_PAGE, JSON.stringify(c.notes!.slice(0, TEXT_PAGE)).length) : 0;
        const room = (list: unknown[]) => pageRoom([{ ...head, grade, assessments: list }], "notes", ask, c.notes?.length ?? 0);
        if (one) {
          // The same order as get_assessments, so its offset starts at the first one left out; no
          // date range, which would skip the undated ones (they come last).
          const all = assessments;
          const rest = (k: number) =>
            k < all.length ? more(all.length - k, `Call get_assessments with course_id ${c.id} and offset: ${k} for the rest, in the same order.`) : null;
          assessments = fitRows(all, rest, (list) => room(list) >= need);
        }
        const text = notes ? textPage("notes", c.notes, from, ask, paged ? room(assessments) : Infinity) : c.notes ? { notes_chars: c.notes.length } : {};
        return { ...head, ...text, grade, assessments };
      });
    },
  },
  get_assessments: {
    description:
      "Assessments across courses or for one, optionally in a date range, with their notes. By due date, undated last (from/to never match those).",
    schema: z.object({
      course_id: Id.optional(),
      from: DayStr.optional().describe("YYYY-MM-DD, due on or after"),
      to: DayStr.optional().describe("YYYY-MM-DD, due before"),
      undated: z.boolean().optional().describe("true: only items with no due date"),
      status: z.enum(["upcoming", "done", "graded", "all"]).optional().describe("default all"),
      limit: z.number().int().min(1).max(200).optional().describe("default 60"),
      offset: z.number().int().min(0).optional().describe("skip this many; a cut list's marker gives the next"),
    }),
    run: (i) => {
      if (i.undated && (i.from || i.to)) return { error: "Undated items have no date for from or to to match. Leave from and to out." };
      const where = ["1=1"];
      const params: unknown[] = [];
      if (i.course_id) { where.push("a.course_id = ?"); params.push(i.course_id); }
      if (i.from) { where.push("a.due_at >= ?"); params.push(i.from); }
      if (i.to) { where.push("a.due_at < ?"); params.push(i.to); }
      if (i.undated) where.push("a.due_at IS NULL");
      if (i.status && i.status !== "all") { where.push("a.status = ?"); params.push(i.status); }
      const filter = where.join(" AND ");
      const limit = (i.limit as number | undefined) ?? 60;
      const offset = (i.offset as number | undefined) ?? 0;
      const rows = db()
        .prepare(
          `SELECT a.*, COALESCE(c.code, c.name) AS course FROM assessments a JOIN courses c ON c.id = a.course_id
           WHERE ${filter} ORDER BY COALESCE(a.due_at, '9999') ASC, a.id ASC LIMIT ${limit} OFFSET ${offset}`,
        )
        .all(...params) as (Assessment & { course: string })[];
      const total = (db().prepare(`SELECT COUNT(*) AS n FROM assessments a WHERE ${filter}`).get(...params) as { n: number }).n;
      // The same call again from the first item left out: the marker names it whole, so the model
      // can follow it as written (its own filters, which may leave undated items out, kept).
      const same = ["course_id", "from", "to", "undated", "status", "limit"].filter((k) => i[k] !== undefined).map((k) => `${k} ${JSON.stringify(i[k])}`);
      const next = (kept: number) =>
        offset + kept < total
          ? more(total - offset - kept, `Call get_assessments with ${[same.join(", "), `offset: ${offset + kept}`].filter(Boolean).join(" and ")} for the rest.`)
          : null;
      // Whole rows that fit in one result (notes make some heavy), with a little kept back as pageRoom does.
      return fitRows(rows.map((a) => compact(a, ["created_at", "prep_planned_at"])), next, (list) => JSON.stringify(list).length <= RESULT_CHARS - 256);
    },
  },
  create_course: {
    description: "Add a course.",
    schema: z.object({
      name: z.string(),
      code: z.string().optional(),
      professor: z.string().optional(),
      schedule: z.string().optional().describe("e.g. 'Mon/Wed 10:00-11:30'"),
      location: z.string().optional(),
      difficulty: z.number().int().min(1).max(5).optional(),
      target_grade: z.number().optional().describe("percent the student aims for; a stated letter converts, e.g. A- is 80"),
      project_id: Id.optional(),
    }),
    run: (i) => repo.insert<Course>("courses", i),
  },
  create_assessment: {
    description: "Add an exam, assignment, quiz, presentation or project to a course.",
    schema: z.object({
      course_id: Id,
      kind: z.enum(["assignment", "exam", "quiz", "presentation", "project"]),
      title: z.string(),
      due_at: DateStr.optional(),
      weight: z.number().optional().describe("percent of final grade"),
      topics: z.string().optional(),
      notes: z.string().optional(),
    }),
    run: (i) => repo.insert<Assessment>("assessments", i),
  },
  update_assessment: {
    description: "Update an assessment (e.g. record a grade, change date, mark done); null clears a field.",
    schema: z.object({
      id: Id,
      title: z.string().optional(),
      due_at: clearable(DateStr),
      weight: clearable(z.number()),
      grade: clearable(z.number()).describe("percent scored"),
      topics: clearable(z.string()),
      status: z.enum(["upcoming", "done", "graded"]).optional(),
      notes: clearable(z.string()),
    }),
    table: "assessments",
    run: (i) => {
      const { id, ...rest } = i;
      const before = repo.get<Assessment>("assessments", Number(id));
      if (!before) return { error: "assessment not found" };
      // A grade means graded; taking the grade back makes it upcoming again.
      if (rest.grade != null && !rest.status) rest.status = "graded";
      if (rest.grade === null && !rest.status && before.status === "graded") rest.status = "upcoming";
      // Through updateEntity, so its prep follows a new date and retires once it's done or graded.
      return (repo.updateEntity("assessments", Number(id), rest) as Assessment | undefined) ?? { error: "assessment not found" };
    },
  },
  grade_needed: {
    description: "Compute current grade and the average needed on remaining work to reach a target final grade.",
    schema: z.object({ course_id: Id, target: z.number() }),
    run: (i) => {
      const c = repo.get<Course>("courses", Number(i.course_id));
      return c ? { course: c.code ?? c.name, ...gradeNumbers(c, i.target as number) } : { error: "course not found" };
    },
  },
  create_study_plan: {
    description:
      "Turn a study plan into scheduled tasks. Each session becomes a task linked to the course/assessment, scheduled on its date.",
    schema: z.object({
      course_id: Id.optional(),
      assessment_id: Id.optional(),
      project_id: Id.optional(),
      sessions: z.array(
        z.object({
          date: DayStr,
          title: z.string(),
          estimate_min: z.number().int().min(1),
          energy: Energy.optional(),
          notes: z.string().optional(),
        }),
      ),
    }),
    run: (i) => {
      const a = i.assessment_id ? repo.get<Assessment>("assessments", Number(i.assessment_id)) : undefined;
      if (i.assessment_id && !a) return { error: "assessment not found" };
      // A session is planned for its day and has no deadline of its own, as prep steps do: the exam
      // keeps the only date, and ranking reads its urgency and weight through assessment_id. A copy
      // of the exam date would show every session as due that day, and overdue after it.
      return (i.sessions as { date: string; title: string; estimate_min: number; energy?: string; notes?: string }[]).map((s) =>
        byAssistant(
          repo.createTask({
            title: s.title,
            scheduled_for: s.date,
            estimate_min: s.estimate_min,
            energy: s.energy,
            ai_notes: s.notes,
            course_id: i.course_id ?? a?.course_id,
            assessment_id: i.assessment_id,
            project_id: i.project_id,
            category: "study",
            priority: 2,
          }),
        ),
      );
    },
  },

  plan_prep: {
    description:
      "Plan prep for upcoming dated exams and assignments that have no prep plan yet: the steps toward each, sized to its weight, saved and turned into tasks as each step's day comes within two weeks. Pass course_id for one course, or omit it for every course. Prefer this over create_study_plan for graded work in a course. Returns the tasks it scheduled.",
    schema: z.object({ course_id: Id.optional() }),
    run: async (i) => {
      // Tasks are the prep steps that became tasks during this call; they're the assistant's.
      const since = maxTaskId();
      const scheduled = () =>
        prepTasksSince(since).map((t) => {
          byAssistant(t);
          return compact({ id: t.id, title: t.title, scheduled_for: t.scheduled_for, estimate_min: t.estimate_min, course: t.course_id ? courseLabel(t.course_id) : null });
        });
      if (i.course_id) {
        const r = await planCoursePrep(Number(i.course_id));
        return { courses: 1, items: r.assessments.length, steps: r.steps.length, tasks_now: r.tasks.length, tasks: scheduled() };
      }
      const runs = await planAllPrep();
      const failed = runs.filter((r) => r.error);
      if (runs.length && failed.length === runs.length) return { error: failed[0].error };
      const steps = runs.reduce((n, r) => n + r.steps, 0);
      const tasks = runs.reduce((n, r) => n + r.tasks, 0);
      return {
        courses: runs.length - failed.length,
        steps,
        tasks_now: tasks,
        tasks: scheduled(),
        ...(failed.length ? { failed_courses: failed.map((r) => r.course_id) } : {}),
      };
    },
  },

  // ---------- Calendar ----------
  get_calendar: {
    description: "Get calendar events (classes, meetings, blocks) in a date range.",
    schema: z.object({
      from: DateStr,
      to: DateStr.describe("exclusive; YYYY-MM-DD or YYYY-MM-DDTHH:MM"),
      limit: z.number().int().min(1).max(300).optional().describe("default 120"),
    }),
    run: (i) => {
      const limit = (i.limit as number | undefined) ?? 120;
      const events = repo.eventsBetween(i.from as string, i.to as string);
      const out: unknown[] = events.slice(0, limit).map((e: CalendarEvent) => compact({ ...e, notes: clip(e.notes, 200) }, ["uid", "created_at"]));
      if (events.length > limit) out.push(more(events.length - limit, "Use a shorter date range."));
      return out;
    },
  },
  create_calendar_event: {
    description: "Add a calendar event or time block.",
    schema: z.object({
      title: z.string(),
      start_at: DateStr.describe("YYYY-MM-DDTHH:MM, or YYYY-MM-DD for all day"),
      end_at: DateStr.optional(),
      location: z.string().optional(),
      kind: z.enum(["class", "meeting", "event", "block"]).optional(),
    }),
    run: (i) => {
      if (i.end_at && String(i.end_at) < String(i.start_at)) return { error: "end_at is before start_at" };
      return repo.insert("events", i);
    },
  },
  delete_calendar_event: {
    description:
      "Cancel/delete a calendar event added here. One with a source_id comes from a connected or imported calendar and can't be deleted here (the next sync brings it back). Requires confirmation.",
    schema: z.object({ id: Id }),
    // A synced event is refused at once (lib/calendar), with no approval left waiting.
    needsConfirm: (i) => !syncedEventRefusal(i.id),
    describe: (i) => `Cancel event "${name("events", i.id)}"`,
    table: "events",
    run: (i) => {
      const refusal = syncedEventRefusal(i.id);
      // Thrown, so the outcome is a failure with this sentence rather than "Cancelled event".
      if (refusal) throw new Error(refusal);
      return removeRow("events", "event")(i);
    },
  },

  // ---------- Planning ----------
  get_plan: {
    description: "A day's saved plan: blocks with their kind and linked task. Read it before changing a planned day.",
    schema: z.object({ date: DayStr.optional().describe("YYYY-MM-DD, default today") }),
    run: (i) => planView((i.date as string | undefined) ?? isoDate()),
  },
  save_daily_plan: {
    description:
      "Save time blocks into a day's plan. Default merge: your blocks replace only those overlapping their span (or from/to), so send just the new or changed blocks; mode replace rewrites the day. Link task blocks with task_id. Respect events, working hours, energy and deadlines; leave breaks.",
    schema: z.object({
      date: DayStr,
      mode: z.enum(["merge", "replace"]).optional().describe("default merge"),
      from: TimeStr.optional().describe("range start; default the first block's start"),
      to: TimeStr.optional().describe("range end; default the last block's end"),
      summary: z.string().optional().describe("One or two sentences on the day's focus"),
      blocks: z.array(
        z.object({
          start: TimeStr,
          end: TimeStr,
          title: z.string(),
          kind: z.enum(["task", "class", "event", "break", "gym", "free", "meal"]).optional(),
          task_id: Id.optional(),
        }),
      ),
    }),
    run: (i) => {
      const date = i.date as string;
      const incoming = (i.blocks as PlanBlock[]).map((b) => compact(b) as PlanBlock);
      const bad = incoming.find((b) => minutesOf(b.end) <= minutesOf(b.start));
      if (bad) return { error: `block "${bad.title}" ends at ${bad.end}, not after its start ${bad.start}` };
      const missing = incoming.find((b) => b.task_id && !repo.get<Task>("tasks", b.task_id));
      if (missing) return { error: `task ${missing.task_id} for block "${missing.title}" wasn't found` };
      const existing = repo.getPlan(date);
      const merge = (i.mode ?? "merge") === "merge" && !!existing;
      if (merge && !incoming.length && (!i.from || !i.to)) return { error: "send blocks, or from and to to clear that range" };

      const starts = incoming.map((b) => minutesOf(b.start));
      const ends = incoming.map((b) => minutesOf(b.end));
      const from = i.from ? minutesOf(i.from as string) : Math.min(...starts);
      const to = i.to ? minutesOf(i.to as string) : Math.max(...ends);
      const kept: PlanBlock[] = [];
      const replaced: PlanBlock[] = [];
      for (const b of merge ? existing.blocks : []) {
        const s = minutesOf(b.start);
        const e = Math.max(minutesOf(b.end), s + 1);
        (s < to && e > from ? replaced : kept).push(b);
      }
      const taken = new Set<number>([...kept, ...incoming].map((b) => b.task_id).filter((id): id is number => !!id));
      const { blocks: added, linked } = autoLink(incoming, date, taken);
      const blocks = [...kept, ...added].sort((a, b) => minutesOf(a.start) - minutesOf(b.start) || minutesOf(a.end) - minutesOf(b.end));
      const planned = new Set(blocks.map((b) => b.task_id).filter(Boolean));
      const held = merge ? heldOutside(date, from, to, planned) : null;
      repo.savePlan(date, blocks, (i.summary as string | undefined) ?? (merge ? existing.summary : null));
      if (held) db().prepare(`UPDATE plans SET held_blocks = ? WHERE date = ?`).run(held, date);

      const dropped = (merge ? replaced : (existing?.blocks ?? [])).filter((b) => b.task_id && !planned.has(b.task_id));
      return {
        ...planView(date),
        mode: !existing ? "new" : merge ? "merge" : "replace",
        added: added.length,
        kept: kept.length,
        ...(merge && replaced.length ? { replaced: replaced.map((b) => `${b.start}-${b.end} ${b.title}`) } : {}),
        ...(!merge && existing ? { replaced_whole_day: existing.blocks.length } : {}),
        ...(linked.length ? { linked } : {}),
        ...(dropped.length
          ? { tasks_left_unplanned: dropped.map((b) => ({ task_id: b.task_id, title: b.title })), note: "These tasks lost their block. Add them back if that wasn't intended." }
          : {}),
      };
    },
  },
  update_profile: {
    description:
      "Update the user's profile whenever they tell you about it: their name, a short summary of who they are and what their days look like (about), working hours, when they do deep work best, and how long they like to focus in one session.",
    schema: z.object({
      name: z.string().optional(),
      about: z
        .string()
        .optional()
        .describe("Two to four sentences in the second person ('You study CS at UofT…'): study or work, situation, what fills your days"),
      workday_start: ClockStr.optional(),
      workday_end: ClockStr.optional(),
      day_rollover: ClockStr.optional().describe("When the night stops counting as the day before (default 04:00), for someone up past it"),
      deep_work: z.enum(["morning", "afternoon", "evening"]).optional(),
      session_min: z.number().int().min(10).max(240).optional().describe("Preferred focus session length in minutes"),
    }),
    // The times arrive as "09:30" (ClockStr): a "9:30" is padded, and anything else never gets here.
    run: (i) => saveProfile({ ...(i as Partial<Profile>), ...(typeof i.about === "string" ? { about: secondPerson(i.about) } : {}) }),
  },
  update_intake: {
    description:
      "Setup interview only: record which interview topics are now covered, and set finished when the interview is complete.",
    schema: z.object({ covered: z.array(z.enum(INTAKE_TOPIC_KEYS)).describe("Topics covered so far in this interview"), finished: z.boolean().optional() }),
    run: (i) => updateIntake(i.covered as string[], i.finished === true),
  },
  set_day_state: {
    description: "Record the user's current energy and/or free minutes (from what they tell you).",
    schema: z.object({ energy: Energy.optional(), available_min: z.number().int().optional() }),
    run: (i) => {
      const today = isoDate();
      const s = { ...getDayState(today), ...i, date: today };
      saveDayState(s as never);
      return s;
    },
  },

  // ---------- Activity & review ----------
  log_activity: {
    description:
      "Log work done that isn't a single task completion (e.g. '45 minutes of AI learning'). Use during end-of-day reviews.",
    schema: z.object({ summary: z.string(), minutes: z.number().int().optional(), project_id: Id.optional() }),
    run: (i) => {
      repo.logActivity({ kind: "time_logged", summary: i.summary as string, minutes: i.minutes as number, project_id: i.project_id as number });
      return { ok: true };
    },
  },
  get_recent_activity: {
    description:
      "Activity log, newest first: tasks created/completed/deferred, time logged, plans, reviews. For 'today' or 'this week' pass since; days counts back from now.",
    schema: z.object({
      days: z.number().int().min(1).max(90).optional().describe("default 7"),
      since: DayStr.optional().describe("YYYY-MM-DD, from that day's start; overrides days"),
      kind: z.string().optional().describe("only this kind, e.g. task_completed"),
      limit: z.number().int().min(1).max(300).optional().describe("default 120"),
    }),
    run: (i) => {
      const from = i.since
        ? utcAtLocalMidnight(i.since as string)
        : new Date(Date.now() - ((i.days as number | undefined) ?? 7) * 86_400_000).toISOString().slice(0, 19).replace("T", " ");
      const limit = (i.limit as number | undefined) ?? 120;
      const kind = i.kind ? "AND kind = ?" : "";
      const params = i.kind ? [from, i.kind] : [from];
      const rows = db()
        .prepare(`SELECT * FROM activity WHERE created_at >= ? ${kind} ORDER BY id DESC LIMIT ${limit}`)
        .all(...params) as Activity[];
      const total = (db().prepare(`SELECT COUNT(*) AS n FROM activity WHERE created_at >= ? ${kind}`).get(...params) as { n: number }).n;
      const out: unknown[] = rows.map((a) => compact({ at: a.created_at, kind: a.kind, summary: a.summary, minutes: a.minutes, task_id: a.task_id, project_id: a.project_id }));
      if (total > rows.length) out.push(more(total - rows.length, "Use a later since, fewer days or a kind."));
      return out;
    },
  },
  get_weekly_statistics: {
    description: "Completion/creation/deferral counts and time by project over N days.",
    schema: z.object({ days: z.number().int().optional() }),
    run: (i) => weeklyStats((i.days as number) ?? 7),
  },
  save_review: {
    description: "Store a daily or weekly review summary in the activity log so future reviews can compare.",
    schema: z.object({ kind: z.enum(["daily", "weekly"]), summary: z.string() }),
    run: (i) => {
      repo.logActivity({ kind: `review_${i.kind}`, summary: i.summary as string });
      return { ok: true };
    },
  },

  // ---------- Memory ----------
  search_memory: {
    description: "Search long-term memory beyond what is already in context. Matches words, course codes in any form (CCT219, CCT 219) and days (Oct 12, next Monday).",
    schema: z.object({ query: z.string(), type: z.enum(MEMORY_TYPES).optional(), limit: z.number().int().optional() }),
    // The context's scoring (lib/memory); the type filters before the limit, not after it.
    run: (i) => retrieveMemories(i.query as string, (i.limit as number) ?? 10, { type: i.type as (typeof MEMORY_TYPES)[number] | undefined }),
  },
  create_memory: {
    description:
      "Store something durable about the user: preferences, decisions (with reasoning), lessons, commitments, behavior patterns, important facts/context. Be selective — never store chit-chat or things already in tasks/goals.",
    schema: z.object({
      type: z.enum(MEMORY_TYPES),
      content: z
        .string()
        .describe("One self-contained statement in the second person, e.g. 'You prefer 45–90 min focus sessions.' Never 'User …'."),
      importance: z.number().min(0).max(1).describe("0.9+ core identity/priorities, 0.6 useful, 0.3 minor"),
      project_id: Id.optional().describe("Link decisions/lessons/context to a project workspace"),
    }),
    run: (i) => repo.insert<Memory>("memories", { ...i, content: secondPerson(String(i.content)), source: "ai" }),
  },
  update_memory: {
    description: "Correct or re-confirm a memory (refreshes its recency). Write content in the second person.",
    schema: z.object({ id: Id, content: z.string().optional(), importance: z.number().min(0).max(1).optional(), type: z.enum(MEMORY_TYPES).optional() }),
    table: "memories",
    run: (i) => {
      const { id, ...rest } = i;
      const before = repo.get<Memory>("memories", Number(id));
      if (!before) return { error: "memory not found" };
      // A memory the assistant rewrote is the assistant's (the Memory page says who wrote it).
      const content = typeof rest.content === "string" ? secondPerson(rest.content) : undefined;
      const rewritten = content !== undefined && content.trim() !== before.content.trim();
      return (
        repo.update<Memory>("memories", Number(id), {
          ...rest,
          ...(content !== undefined ? { content } : {}),
          ...(rewritten ? { source: "ai" } : {}),
          last_confirmed: new Date().toISOString().slice(0, 19).replace("T", " "),
        }) ?? { error: "memory not found" }
      );
    },
  },
  delete_memory: {
    description: "Forget a memory that is wrong or obsolete. Requires confirmation.",
    schema: z.object({ id: Id }),
    needsConfirm: () => true,
    describe: (i) => `Forget memory: "${name("memories", i.id, "content").slice(0, 80)}"`,
    table: "memories",
    run: removeRow("memories", "memory"),
  },

  // ---------- Focus & behaviour ----------
  start_focus_session: {
    description: "Start a timed focus session (e.g. a 10–15 minute session to break avoidance). The dashboard shows the timer.",
    schema: z.object({ task_id: Id.optional(), minutes: z.number().int().min(5).max(240).optional(), label: z.string().optional() }),
    run: (i) => startSession({ task_id: i.task_id as number | undefined, planned_min: i.minutes as number | undefined, label: i.label as string | undefined }),
  },
  get_patterns: {
    description: "Detected procrastination/busy-work patterns: rescheduling, untouched big tasks, over-planning, task hoarding, priority churn, passive learning.",
    schema: z.object({ days: z.number().int().optional() }),
    run: (i) => detectPatterns((i.days as number) ?? 7),
  },

  // ---------- Habits ----------
  get_habits: {
    description: "Habits with today's status, streaks and this week's count.",
    schema: z.object({}),
    run: () => habitStatuses(),
  },
  create_habit: {
    description: "Create a habit to track (daily, or weekly with a target count).",
    schema: z.object({ name: z.string(), cadence: z.enum(["daily", "weekly"]), target_per_week: z.number().int().min(1).max(7).optional(), goal_id: Id.optional() }),
    run: (i) => repo.insert("habits", { target_per_week: i.cadence === "daily" ? 7 : 3, ...i }),
  },
  log_habit: {
    description: "Mark a habit done (or undone) for a date (default today).",
    schema: z.object({ habit_id: Id, date: DayStr.optional(), done: z.boolean().optional() }),
    run: (i) => {
      const habit = repo.get<{ id: number; name: string }>("habits", Number(i.habit_id));
      if (!habit) return { error: "habit not found" };
      // The habit day (lib/habits habitDay), as on Goals: a check-in at 01:00 counts for the evening before.
      const date = (i.date as string | undefined) ?? habitDay();
      setHabitDone(habit.id, date, i.done !== false);
      return { ok: true, habit: habit.name, date, done: i.done !== false };
    },
  },

  // ---------- Startup / project workspace ----------
  get_project_workspace: {
    description: "Full workspace for one project: tasks (features/bugs/roadmap via category), business metrics with trends, experiments, decisions/lessons.",
    schema: z.object({ project_id: Id }),
    run: (i) => {
      const w = projectWorkspace(Number(i.project_id));
      if (!w) return { error: "project not found" };
      // Open work as compact rows (get_tasks with ids has their descriptions); finished work as its
      // latest titles; each metric's recent trend.
      const open = w.tasks.filter((t) => t.status === "todo" || t.status === "in_progress");
      const closed = w.tasks.filter((t) => !(t.status === "todo" || t.status === "in_progress"));
      return {
        project: compact(w.project as unknown as Record<string, unknown>, ["updated_at"]),
        open_tasks: open.map((t) => taskRow(t)),
        recent_closed_tasks: closed.slice(0, 12).map((t) => compact({ id: t.id, title: t.title, status: t.status, completed_at: t.completed_at })),
        ...(closed.length > 12 ? { closed_tasks_total: closed.length } : {}),
        metrics: w.metrics.map((m) => ({ ...m, points: m.points.slice(-12), ...(m.points.length > 12 ? { points_total: m.points.length } : {}) })),
        experiments: w.experiments.map((x) => compact(x as unknown as Record<string, unknown>)),
        memories: w.memories.map((m) => compact({ id: m.id, type: m.type, content: m.content, importance: m.importance })),
      };
    },
  },
  log_metric: {
    description: "Record a business/growth metric reading for a project (revenue, users, customers, conversion %, costs, MRR, signups…).",
    schema: z.object({ project_id: Id, name: z.string().describe("lowercase metric name, e.g. revenue, users, conversion"), value: z.number(), date: DayStr.optional(), note: z.string().optional() }),
    run: (i) => repo.insert("metrics", { date: isoDate(), ...i, name: String(i.name).toLowerCase() }),
  },
  create_experiment: {
    description: "Create a startup/growth experiment with a falsifiable hypothesis and the metric that decides it.",
    schema: z.object({
      project_id: Id,
      hypothesis: z.string(),
      kind: z.enum(["validation", "product", "growth", "marketing", "pricing"]).optional(),
      channel: z.string().optional(),
      metric: z.string().optional().describe("success criterion, e.g. '≥3 of 10 interviewees would pay'"),
      status: z.enum(["planned", "running", "done", "abandoned"]).optional(),
    }),
    run: (i) => repo.insert("experiments", { ...i, started_at: i.status === "running" ? isoDate() : undefined }),
  },
  update_experiment: {
    description: "Update an experiment: start it, record the result and the learning; null clears a field.",
    schema: z.object({
      id: Id,
      status: z.enum(["planned", "running", "done", "abandoned"]).optional(),
      result: clearable(z.string()),
      learning: clearable(z.string()),
      metric: clearable(z.string()),
    }),
    table: "experiments",
    run: (i) => {
      const { id, ...rest } = i;
      if (rest.status === "running") rest.started_at = isoDate();
      if (rest.status === "done" || rest.status === "abandoned") rest.ended_at = isoDate();
      return repo.update("experiments", Number(id), rest) ?? { error: "experiment not found" };
    },
  },

  // ---------- Content ----------
  get_content: {
    description:
      "Content pipeline items by stage, with metrics. Scripts come only with id.",
    schema: z.object({
      status: z.enum(CONTENT_STATUSES).optional(),
      id: Id.optional(),
      script_from: z.number().int().min(0).optional().describe("where a long script continues; that page is the script alone"),
      limit: z.number().int().min(1).max(200).optional().describe("default 40"),
    }),
    run: (i) => {
      if (i.id) {
        const item = repo.get<ContentItem>("content_items", Number(i.id));
        if (!item) return { error: "content item not found" };
        const ask = `Call get_content with id ${item.id}`;
        const from = (i.script_from as number | undefined) ?? 0;
        // A later page is the script alone: the item's other fields (notes, hook…) came with the first.
        const head = from > 0 && item.script ? compact({ id: item.id, title: item.title }) : compact(item as unknown as Record<string, unknown>, ["script"]);
        const room = item.script ? pageRoom([head], "script", ask, item.script.length) : Infinity;
        return [{ ...head, ...textPage("script", item.script, from, ask, room) }];
      }
      const all = repo.list<ContentItem>("content_items", i.status ? "status = ?" : "1=1", i.status ? [i.status] : [], "COALESCE(publish_date,'9999'), id DESC");
      const limit = (i.limit as number | undefined) ?? 40;
      const out: unknown[] = all
        .slice(0, limit)
        .map((c) => compact({ ...c, notes: clip(c.notes, 200) ?? null, ...(c.script ? { script_chars: c.script.length } : {}) } as Record<string, unknown>, ["script", "updated_at"]));
      if (all.length > limit) out.push(more(all.length - limit, "Filter by status, or raise limit."));
      return out;
    },
  },
  create_content_items: {
    description: "Add content items (ideas, planned posts). Include a strong hook when you generate ideas.",
    schema: z.object({
      items: z.array(
        z.object({
          title: z.string(),
          hook: z.string().optional(),
          topic: z.string().optional(),
          script: z.string().optional(),
          platform: z.string().optional(),
          status: z.enum(CONTENT_STATUSES).optional(),
          publish_date: DayStr.optional(),
          project_id: Id.optional(),
          notes: z.string().optional(),
        }),
      ),
    }),
    run: (i) => (i.items as Record<string, unknown>[]).map((c) => repo.insert<ContentItem>("content_items", publishDated(c))),
  },
  update_content_item: {
    description:
      "Update a content item: status, hook, script, publish date, views/likes/comments; null clears a field.",
    schema: z.object({
      id: Id,
      title: z.string().optional(),
      hook: clearable(z.string()),
      topic: clearable(z.string()),
      script: clearable(z.string()),
      platform: clearable(z.string()),
      status: z.enum(CONTENT_STATUSES).optional(),
      publish_date: clearable(DayStr),
      url: clearable(z.string()),
      views: clearable(z.number().int()),
      likes: clearable(z.number().int()),
      comments: clearable(z.number().int()),
      notes: clearable(z.string()),
    }),
    table: "content_items",
    run: (i) => {
      const { id, ...rest } = i;
      const before = repo.get<ContentItem>("content_items", Number(id));
      if (!before) return { error: "content item not found" };
      return repo.update<ContentItem>("content_items", Number(id), publishDated(rest, before)) ?? { error: "content item not found" };
    },
  },
  delete_content_item: {
    description: "Delete a content item. Requires confirmation.",
    schema: z.object({ id: Id }),
    needsConfirm: () => true,
    describe: (i) => `Delete content item "${name("content_items", i.id)}"`,
    table: "content_items",
    run: removeRow("content_items", "content item"),
  },

  // ---------- Learning ----------
  get_learning: {
    description: "Learning workspace: skills (level vs target), resources (queued/active/done), learning projects and their next actions.",
    schema: z.object({}),
    run: () => ({
      skills: repo.list<Skill>("skills", "1=1", [], "name ASC").map((s) => compact({ ...s, notes: clip(s.notes, 200) ?? null } as Record<string, unknown>, ["created_at"])),
      resources: repo
        .list<Resource>("resources", "status IN ('queued','active')", [], "id DESC")
        .map((r) => compact({ ...r, notes: clip(r.notes, 200) ?? null } as Record<string, unknown>, ["created_at"])),
      projects: repo
        .list<Project>("projects", "kind = 'learning' AND status = 'active'", [], "priority ASC")
        .map((p) => compact({ ...p, description: clip(p.description, 240) ?? null } as Record<string, unknown>, ["notes", "updated_at"])),
    }),
  },
  upsert_skill: {
    description: "Create a skill (no id) or update one (with id): level 0–5 now vs target; null clears a field.",
    schema: z.object({
      id: Id.optional(),
      name: z.string().optional(),
      area: clearable(z.string()),
      level: z.number().int().min(0).max(5).optional(),
      target_level: z.number().int().min(0).max(5).optional(),
      notes: clearable(z.string()),
      project_id: clearable(Id),
    }),
    table: "skills",
    run: (i) => {
      const { id, ...rest } = i;
      if (id) return repo.update<Skill>("skills", Number(id), rest) ?? { error: "skill not found" };
      if (!rest.name) return { error: "name required" };
      return repo.insert<Skill>("skills", rest);
    },
  },
  upsert_resource: {
    description: "Add a learning resource (no id) or update one (with id). Marking it done is logged — prefer pairing resources with a build task.",
    schema: z.object({
      id: Id.optional(),
      title: z.string().optional(),
      url: clearable(z.string()),
      kind: z.enum(["course", "book", "video", "article", "docs", "paper"]).optional(),
      status: z.enum(["queued", "active", "done", "dropped"]).optional(),
      skill_id: clearable(Id),
      project_id: clearable(Id),
      notes: clearable(z.string()),
    }),
    table: "resources",
    run: (i) => {
      const { id, ...rest } = i;
      if (!id) return rest.title ? repo.insert<Resource>("resources", rest) : { error: "title required" };
      // updateEntity logs "resource_done" once, when it becomes done.
      return (repo.updateEntity("resources", Number(id), rest) as Resource | undefined) ?? { error: "resource not found" };
    },
  },

  // ---------- Fitness ----------
  get_fitness_summary: {
    description: "Fitness: last workout, days since, the last 7 days' sessions/minutes (workoutsThisWeek, rolling), recent workouts, weight trend, nutrition averages.",
    schema: z.object({}),
    run: () => {
      const f = fitnessSummary();
      return { ...f, recentWorkouts: f.recentWorkouts.slice(0, 8), weights: f.weights.slice(-12), nutrition: undefined };
    },
  },
  log_workout: {
    description:
      "Log a workout the user did. It checks off that day's training habits; offer to complete the open task in also_complete.",
    schema: z.object({
      date: DayStr.optional(),
      kind: z.enum(["strength", "cardio", "sport", "mobility", "other"]),
      title: z.string().optional(),
      duration_min: z.number().int().min(1).optional(),
      intensity: z.enum(["easy", "moderate", "hard"]).optional(),
      exercises: z.string().optional(),
      notes: z.string().optional(),
    }),
    // The same door as the Fitness page: activity log, habit check-offs and the matching task. No
    // date is the habit day, as on Fitness and Goals: a 01:30 session counts for the evening before.
    run: (i) => repo.createEntity("workouts", { date: habitDay(), ...i }),
  },
  log_body_metrics: {
    description: "Log weight / body measurements.",
    schema: z.object({ date: DayStr.optional(), weight: z.number().optional(), body_fat: z.number().optional(), waist: z.number().optional(), chest: z.number().optional(), arms: z.number().optional(), notes: z.string().optional() }),
    // No date is the habit day, as Fitness's Weigh-in dates it: a 01:30 weigh-in is the evening's.
    run: (i) => repo.insert("body_metrics", { date: habitDay(), ...i }),
  },
  log_nutrition: {
    description: "Log a day's nutrition (calories, protein grams, water litres).",
    schema: z.object({ date: DayStr.optional(), calories: z.number().int().optional(), protein: z.number().int().optional(), water_l: z.number().optional(), notes: z.string().optional() }),
    // The habit day, as Fitness's Log meals: a 01:30 snack counts in the evening's day, not tomorrow's.
    run: (i) => repo.insert("nutrition_logs", { date: habitDay(), ...i }),
  },

  // ---------- Approvals ----------
  withdraw_pending_action: {
    description:
      "Withdraw a change you queued for approval that the user no longer wants (its id from the actions awaiting confirmation).",
    schema: z.object({ id: Id }),
    run: (i) => {
      const pa = repo.getPendingAction(Number(i.id));
      if (!pa) return { error: "request not found" };
      if (pa.status !== "pending") return { error: `it was already ${pa.status === "rejected" ? "declined" : pa.status}` };
      db().prepare(`UPDATE pending_actions SET status = 'withdrawn' WHERE id = ? AND status = 'pending'`).run(pa.id);
      repo.logActivity({ kind: "action_withdrawn", summary: pa.description });
      return { withdrawn: true, id: pa.id, description: pa.description };
    },
  },
};

/**
 * The schema as the prompt needs it. zod still validates every input, so what only repeats it is
 * dropped: the implicit ±MAX_SAFE_INTEGER bounds on ints, `exclusiveMinimum: 0` on every id, the
 * obvious lower bounds (`minimum` 0 or 1 on counts and minutes, `minItems: 1`), and date and time
 * patterns (their descriptions say the format). A nullable field becomes `type: [t, "null"]`
 * instead of an anyOf wrapper.
 */
function cleanSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(cleanSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === "$schema" || (k === "pattern" && typeof v === "string")) continue;
    if (k === "exclusiveMinimum" && v === 0) continue;
    if ((k === "minimum" && (v === 0 || v === 1)) || (k === "minItems" && v === 1)) continue;
    if ((k === "maximum" || k === "minimum") && Math.abs(v as number) === Number.MAX_SAFE_INTEGER) continue;
    out[k] = cleanSchema(v);
  }
  const any = out.anyOf;
  if (Array.isArray(any) && any.length === 2) {
    const isNull = (s: unknown) => !!s && typeof s === "object" && (s as { type?: unknown }).type === "null" && Object.keys(s).length === 1;
    const other = (isNull(any[0]) ? any[1] : isNull(any[1]) ? any[0] : null) as Record<string, unknown> | null;
    if (other && typeof other.type === "string") {
      delete out.anyOf;
      return { ...out, ...other, type: [other.type, "null"], ...(Array.isArray(other.enum) ? { enum: [...other.enum, null] } : {}) };
    }
  }
  return out;
}

/**
 * What a mode offers: the tools whose schemas load into the prompt, and whether every other tool
 * goes out too, deferred behind tool search (TOOL_SEARCH).
 */
type ToolSet = { load: readonly string[]; searchRest: boolean };

/** Built definitions and request tools by set, so modes that share a set share one array. */
const defsFor = new Map<ToolSet, Anthropic.Beta.BetaTool[]>();
const sentFor = new Map<ToolSet, Anthropic.Beta.BetaToolUnion[]>();

/** Tool definitions for the Messages API, generated from the zod schemas (stable order → cacheable). */
export function toolDefinitions(): Anthropic.Beta.BetaTool[] {
  return toolDefinitionsFor("chat");
}

/** What every lean set keeps: the day's tasks, calendar, plan, memory and day state. */
const CORE = [
  "get_tasks", "get_prioritized_tasks", "create_task", "update_task", "complete_task", "defer_task", "start_focus_session",
  "get_calendar", "get_plan", "search_memory", "create_memory", "update_memory", "set_day_state", "withdraw_pending_action",
];
const READING = ["get_courses", "get_assessments", "get_goals", "get_projects", "get_habits", "get_fitness_summary"];
/**
 * Today's "What next?" and "Why this one?" (explain): one list, so both send the same tools and
 * system bytes and share one cache entry; an explain asked soon after a next reads it back.
 */
const NEXT = [...CORE, ...READING, "get_patterns", "break_down_task"];
const NEXT_SET: ToolSet = { load: NEXT, searchRest: false };
/**
 * The everyday set: what most typed messages, page asks and quick captures use, loaded up front.
 * The rest (fitness and nutrition logs, content, experiments and metrics, learning, study plans and
 * prep, new goals, projects and courses, the profile, deletions) goes out deferred: none of it is
 * in the prompt until the model looks a tool up, so a chat turn carries about half the schemas.
 */
const EVERYDAY_SET: ToolSet = {
  load: [
    ...CORE, ...READING, "create_tasks", "break_down_task", "save_daily_plan", "create_calendar_event", "create_assessment",
    "update_assessment", "log_activity", "log_habit", "get_recent_activity", "get_weekly_statistics", "get_patterns", "save_review",
  ],
  searchRest: true,
};

/**
 * The tools each assistant mode loads. Every loaded schema goes out with every request, so each
 * mode loads what it uses. chat, capture and weekly (and any mode not listed) share the everyday
 * set and reach the rest through tool search; onboarding adds the intake's tools to it; plan, next,
 * explain and review are closed sets. Modes given the same set get the same definitions
 * (toolDefinitionsFor), so they count as one prompt prefix.
 */
const MODE_TOOLS: Record<string, ToolSet> = {
  chat: EVERYDAY_SET,
  capture: EVERYDAY_SET,
  weekly: EVERYDAY_SET,
  onboarding: {
    load: [...EVERYDAY_SET.load, "update_intake", "update_profile", "create_goal", "update_goal", "create_project", "update_project", "create_course"],
    searchRest: true,
  },
  plan: { searchRest: false, load: [
    ...CORE, ...READING, "save_daily_plan", "create_tasks", "break_down_task", "plan_prep", "create_study_plan",
    "create_calendar_event", "get_recent_activity", "update_profile",
  ] },
  next: NEXT_SET,
  explain: NEXT_SET,
  review: { searchRest: false, load: [
    ...CORE, ...READING, "log_activity", "save_review", "get_recent_activity", "get_weekly_statistics", "get_patterns",
    "log_habit", "log_workout", "update_goal", "update_project", "update_assessment", "create_tasks", "save_daily_plan",
  ] },
};

/** The server-side tool search the deferred tools wait behind: a regex over names, descriptions and argument names. */
export const TOOL_SEARCH: Extract<Anthropic.Beta.BetaToolUnion, { name: "tool_search_tool_regex" }> = {
  type: "tool_search_tool_regex_20251119",
  name: "tool_search_tool_regex",
};

// Own keys only: a mode from the client such as "constructor" must not reach Object.prototype.
const setOf = (mode: string) => (Object.hasOwn(MODE_TOOLS, mode) ? MODE_TOOLS[mode] : EVERYDAY_SET);

/**
 * Tool definitions for one assistant mode (see MODE_TOOLS), in TOOLS order. In a set that searches
 * the rest, every tool is here and the ones it doesn't load carry defer_loading: the API keeps them
 * out of the prompt until tool search returns them, and the prefix stays the loaded ones. Built
 * once per set, so each prefix stays cacheable and modes with the same set get the same array (the
 * orchestrator's cacheTtl groups modes by it).
 */
export function toolDefinitionsFor(mode: string): Anthropic.Beta.BetaTool[] {
  const set = setOf(mode);
  const hit = defsFor.get(set);
  if (hit) return hit;
  const load = new Set(set.load);
  const defs = Object.entries(TOOLS)
    .filter(([toolName]) => set.searchRest || load.has(toolName))
    .map(([toolName, t]): Anthropic.Beta.BetaTool => {
      const schema = cleanSchema(z.toJSONSchema(t.schema, { io: "input", unrepresentable: "any" })) as Record<string, unknown>;
      const list = t.taskItems ? (schema.properties as Record<string, Record<string, unknown>> | undefined)?.[t.taskItems] : undefined;
      if (list) list.items = { type: "object", description: "A task with create_task's fields", required: ["title"] };
      return {
        name: toolName,
        // Every loaded schema goes out with every request: a description that already says it
        // needs confirmation doesn't get the general note too.
        description: t.description + (t.needsConfirm && !/confirm/i.test(t.description) ? " (High-impact variants are queued for user confirmation.)" : ""),
        input_schema: schema as Anthropic.Beta.BetaTool.InputSchema,
        ...(load.has(toolName) ? {} : { defer_loading: true }),
      };
    });
  defsFor.set(set, defs);
  return defs;
}

/** The `tools` a mode's requests send: its definitions, and tool search when some are deferred. Same array every time. */
export function requestTools(mode: string): Anthropic.Beta.BetaToolUnion[] {
  const set = setOf(mode);
  const hit = sentFor.get(set);
  if (hit) return hit;
  const defs = toolDefinitionsFor(mode);
  const sent: Anthropic.Beta.BetaToolUnion[] = defs.some((d) => d.defer_loading) ? [...defs, TOOL_SEARCH] : defs;
  sentFor.set(set, sent);
  return sent;
}

export type ToolOutcome = {
  tool: string;
  ok: boolean;
  summary: string;
  pending_id?: number;
  result: unknown;
};

type Row = Record<string, unknown>;

/** The row an update or delete is about, read before it runs, so the receipt can say what changed. */
function rowBefore(toolName: string, t: ToolDef, input: Row): Row | undefined {
  if (toolName === "update_profile") return getProfile() as unknown as Row;
  return t.table && input.id != null ? repo.get<Row>(t.table, Number(input.id)) : undefined;
}

/** Validate + execute one tool call. High-impact calls become pending actions unless already confirmed. */
export function executeTool(toolName: string, rawInput: unknown, opts: { confirmed?: boolean } = {}): ToolOutcome {
  const t = TOOLS[toolName];
  if (!t) return { tool: toolName, ok: false, summary: `Unknown tool ${toolName}`, result: { error: "unknown tool" } };
  const parsed = t.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return { tool: toolName, ok: false, summary: `Invalid input for ${toolName}`, result: { error: z.prettifyError(parsed.error) } };
  }
  const input = parsed.data as Record<string, unknown>;
  if (t.needsConfirm?.(input) && !opts.confirmed) {
    const description = t.describe?.(input) ?? `${toolName} ${JSON.stringify(input)}`;
    // Details are shown on the approval only; the schema drops them again when it runs.
    const pa = repo.createPendingAction(toolName, { ...input, ...(t.details?.(input) ?? {}) }, description);
    return {
      tool: toolName,
      ok: true,
      summary: `Awaiting confirmation: ${description}`,
      pending_id: pa.id,
      result: { status: "awaiting_user_confirmation", pending_action_id: pa.id, note: "Tell the user this needs their confirmation in the UI. Do not retry." },
    };
  }
  try {
    const before = rowBefore(toolName, t, input);
    const result = t.run(input);
    if (result instanceof Promise) return { tool: toolName, ok: true, summary: "", result };
    // A returned { error } is a failure like a throw: not ok, so the model sees is_error and the receipt says Couldn't.
    return { tool: toolName, ok: !toolError(result), summary: summarize(toolName, input, result, before), result: localizeStamps(result) };
  } catch (e) {
    return { tool: toolName, ok: false, summary: `${toolName} failed`, result: { error: (e as Error).message } };
  }
}

/** executeTool, waiting for tools that call the assistant themselves (plan_prep). */
export async function executeToolAsync(toolName: string, rawInput: unknown, opts: { confirmed?: boolean } = {}): Promise<ToolOutcome> {
  const outcome = executeTool(toolName, rawInput, opts);
  if (!(outcome.result instanceof Promise)) return outcome;
  const input = (TOOLS[toolName].schema.safeParse(rawInput ?? {}).data ?? {}) as Record<string, unknown>;
  try {
    const result = await outcome.result;
    return { ...outcome, ok: !toolError(result), summary: summarize(toolName, input, result), result: localizeStamps(result) };
  } catch (e) {
    // The person stopped the turn while the tool's own Claude request ran (model.ts underStop).
    const stopped = e instanceof Anthropic.APIUserAbortError;
    if (!stopped) console.error(`[tools] ${toolName}`, e);
    return { tool: toolName, ok: false, summary: `${toolName} failed`, result: { error: stopped ? STOPPED_SENTENCE : (e as Error).message } };
  }
}

// ---------- Approvals ----------

/**
 * Runs an approved pending action (POST /api/pending/:id). A delete first keeps a snapshot of
 * what it takes along (lib/undo.ts), so the approval's toast can offer Undo: `undoable` is true then.
 */
export async function runApproved(pa: PendingAction): Promise<ToolOutcome & { undoable?: boolean }> {
  let input: Row = {};
  try {
    input = JSON.parse(pa.input) as Row;
  } catch {
    // A row that can't be read fails validation below, like any bad input.
  }
  const t = TOOLS[pa.tool];
  const snapshot = t?.table && pa.tool.startsWith("delete_") && input.id != null ? snapshotForDelete(t.table, Number(input.id)) : null;
  const outcome = await executeToolAsync(pa.tool, input, { confirmed: true });
  const failed = !outcome.ok || !!(outcome.result as { error?: unknown } | null)?.error;
  if (!snapshot || failed) return outcome;
  db().prepare(`UPDATE pending_actions SET undo = ? WHERE id = ?`).run(JSON.stringify(snapshot), pa.id);
  return { ...outcome, undoable: true };
}

/** Takes an approved delete back from its snapshot: the rows return with their ids and links. */
export function undoApproved(pa: PendingAction & { undo?: string | null }): { ok: true } | { ok: false; error: string } {
  if (pa.status !== "approved" || !pa.undo) return { ok: false, error: "There's nothing to undo." };
  try {
    restoreDeleted(JSON.parse(pa.undo) as DeleteSnapshot);
  } catch (e) {
    console.error("[undo]", e);
    return { ok: false, error: "It can't be put back: something it was linked to is gone." };
  }
  db().prepare(`UPDATE pending_actions SET undo = NULL, status = 'undone' WHERE id = ?`).run(pa.id);
  repo.logActivity({ kind: "action_undone", summary: pa.description });
  return { ok: true };
}

// ---------- Receipts ----------
// The summary is stored with the turn and rewritten into receipt copy by components/assistant/
// humanize.ts: straight quotes become curly and ISO dates become "tomorrow", "Fri" or "Oct 19". An
// update says what it changed, compared with the row before it ran.

const STATUS_WORDS: Record<string, Record<string, string>> = {
  tasks: { todo: "reopened", in_progress: "started", done: "done", cancelled: "cancelled" },
  projects: { active: "active again", paused: "paused", done: "done", archived: "archived" },
  goals: { active: "active again", paused: "paused", done: "done", dropped: "archived" },
  assessments: { upcoming: "upcoming", done: "done", graded: "graded" },
  experiments: { planned: "planned", running: "started", done: "finished", abandoned: "abandoned" },
  resources: { queued: "queued", active: "in progress", done: "finished", dropped: "dropped" },
};

/** One field's new value in a few words: "due 2026-10-12", "no estimate", "waits on "Outline"". */
function phrase(table: string, key: string, v: unknown): string {
  const has = v !== null && v !== undefined && v !== "";
  const text = (s: unknown, n = 60) => clip(String(s), n);
  switch (key) {
    case "title":
    case "name":
      return `renamed to "${text(v)}"`;
    case "deadline":
    case "due_at":
      return has ? `due ${v}` : "no due date";
    case "scheduled_for":
      return has ? `do on ${String(v).slice(0, 10)}` : "no do-on day";
    case "target_date":
      return has ? `target ${v}` : "no target date";
    case "publish_date":
      return has ? `publishing ${v}` : "no publish date";
    case "publish_redated": {
      const [from, to] = v as [string, string];
      return `publish date changed from ${from} to ${to}`;
    }
    case "estimate_min":
      return has ? `estimate ${fmtDuration(Number(v), "sentence")}` : "no estimate";
    case "priority":
      return `${priorityLabel(Number(v)).toLowerCase()} priority`;
    case "energy":
      return has ? `${v} energy` : "no energy level";
    case "difficulty":
      return has ? `difficulty ${v} of 5` : "no difficulty";
    case "depends_on":
      return has ? `waits on "${text(name("tasks", v))}"` : "waits on nothing";
    case "project_id":
      return has ? `in "${text(name("projects", v, "name"))}"` : "no project";
    case "goal_id":
      return has ? `toward "${text(name("goals", v))}"` : "no goal";
    case "course_id":
      return has ? `for ${courseLabel(v)}` : "no course";
    case "assessment_id":
      return has ? `for "${text(name("assessments", v))}"` : "no assessment";
    case "skill_id":
      return has ? `for "${text(name("skills", v, "name"))}"` : "no skill";
    case "recurrence":
      return has ? `repeats ${v}` : "doesn't repeat";
    case "repeat_from_here":
      return v === true ? "repeats from its new dates" : "only this one moved";
    case "status":
      return table === "content_items" ? `moved to ${v}` : (STATUS_WORDS[table]?.[String(v)] ?? String(v));
    case "progress":
      return `${v}% done`;
    case "grade":
      return has ? `grade ${v}%` : "no grade";
    case "weight":
      return has ? `worth ${v}%` : "no weight";
    case "current_focus":
      return has ? `focus "${text(v)}"` : "no focus";
    case "next_action":
      return has ? `next action "${text(v)}"` : "no next action";
    case "level":
      return `level ${v} of 5`;
    case "target_level":
      return `target level ${v} of 5`;
    case "views":
    case "likes":
    case "comments":
      return has ? `${Number(v).toLocaleString("en-US")} ${key}` : `no ${key} count`;
    case "importance":
      return `importance ${v}`;
    case "type":
    case "kind":
      return `now a ${String(v).replace(/_/g, " ")}`;
    case "ai_notes":
    case "notes":
      return has ? "notes updated" : "notes cleared";
    case "url":
      return has ? "link updated" : "link removed";
    default:
      return `${key.replace(/_/g, " ")} ${has ? "updated" : "cleared"}`;
  }
}

const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || String(a ?? "") === String(b ?? "");

/** The fields an update really changed, in words; "minutes_spent" and bookkeeping are left out. */
function changes(table: string, input: Row, before: Row | undefined): string[] {
  return Object.entries(input)
    .filter(([k, v]) => k !== "id" && v !== undefined && !(before && same(before[k], v)))
    .map(([k, v]) => phrase(table, k, v));
}

/** "Changed task "X": due 2026-10-12, estimate 3 h", or a single verb when that says it better. */
function updateSentence(table: string, noun: string, input: Row, before: Row | undefined, after: Row | null): string {
  const label = String(before?.title ?? before?.name ?? after?.title ?? after?.name ?? (before?.hypothesis ? clip(String(before.hypothesis), 60) : `#${input.id}`));
  const list = changes(table, input, before);
  const keys = Object.keys(input).filter((k) => k !== "id" && input[k] !== undefined && !(before && same(before[k], input[k])));
  if (!list.length) return `Left ${noun}"${label}" as it was`;
  if (table === "tasks" && keys.length === 1) {
    if (keys[0] === "scheduled_for" && input.scheduled_for) return `Moved "${label}" to ${String(input.scheduled_for).slice(0, 10)}`;
    if (keys[0] === "status") {
      const verb = { todo: "Reopened", in_progress: "Started", done: "Completed", cancelled: "Cancelled" }[String(input.status)];
      if (verb) return `${verb} "${label}"`;
    }
  }
  return `Changed ${noun}"${label}": ${list.join(", ")}`;
}

/**
 * A content change as it was saved. The publishing rule (publishDated) can date a piece other than
 * the change asked, so the receipt reads the saved date, and names a planned date it replaced, as
 * Content's board does ("publish date changed from 2026-10-17 to 2026-10-10").
 */
function contentAsSaved(input: Row, before: Row | undefined, row: Row | null): Row {
  if (!row || !("publish_date" in row)) return input;
  const asked = "publish_date" in input ? input.publish_date : before?.publish_date;
  if (same(row.publish_date, asked)) return input;
  const from = before?.publish_date;
  return from && !same(from, row.publish_date)
    ? { ...input, publish_date: undefined, publish_redated: [from, row.publish_date] }
    : { ...input, publish_date: row.publish_date };
}

/** "Added 2 content items", naming any the publishing rule dated other than asked: "X" is published, so dated 2026-10-10. */
function contentAdded(input: Record<string, unknown>, rows: ContentItem[]): string {
  const asked = (input.items as Row[] | undefined) ?? [];
  const redated = rows
    .map((c, i) => ({ c, was: asked[i]?.publish_date }))
    .filter(({ c, was }) => c.status === "published" && !same(c.publish_date, was))
    .map(({ c, was }) => `"${clip(c.title, 60)}" is published, so dated ${c.publish_date}${was ? `, not ${was}` : ""}`);
  return `Added ${rows.length} content item${rows.length === 1 ? "" : "s"}${redated.length ? `; ${redated.join("; ")}` : ""}`;
}

/** The sentence a tool returned instead of doing its work ({ error: "task not found" }), else null. */
export function toolError(result: unknown): string | null {
  const error = result && typeof result === "object" && !Array.isArray(result) ? (result as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.trim() ? error.trim() : null;
}

function summarize(tool: string, input: Record<string, unknown>, result: unknown, before?: Row): string {
  const r = result as Record<string, unknown> | Record<string, unknown>[] | null;
  const row = r && !Array.isArray(r) ? r : null;
  // A tool that returned { error } did nothing: its receipt says so, never what it would have done.
  const failed = toolError(result);
  if (failed) return `Couldn't ${tool.replace(/_/g, " ")}: ${failed}`;
  switch (tool) {
    case "create_task": return `Created task "${(r as Task).title}"`;
    case "create_tasks": return `Created ${(r as unknown[]).length} tasks`;
    case "break_down_task": {
      const b = r as { original?: { title: string; status?: string }; steps?: unknown[]; error?: string };
      if (!b.original) return "break down task";
      const n = b.steps?.length ?? 0;
      return `Split "${b.original.title}" into ${n} ${n === 1 ? "step" : "steps"}; ${b.original.status === "cancelled" ? "the original is cancelled" : "the original waits on the last step"}`;
    }
    case "update_task": return updateSentence("tasks", "task ", input, before, row);
    case "complete_task": return `Completed "${(r as Task).title ?? input.id}"`;
    case "defer_task": return row?.scheduled_for ? `Deferred "${(r as Task).title}" to ${String(row.scheduled_for).slice(0, 10)}` : `Deferred "${(r as Task).title ?? input.id}"`;
    case "delete_task": return `Deleted task "${before?.title ?? input.id}"`;
    case "create_project": return `Created project "${(r as Project).name}"`;
    case "update_project": return updateSentence("projects", "project ", input, before, row);
    case "delete_project": return `Deleted project "${before?.name ?? input.id}"`;
    case "create_goal": return `Created goal "${(r as Goal).title}"`;
    case "update_goal": return updateSentence("goals", "goal ", input, before, row);
    case "create_course": return `Added course "${(r as Course).code ?? (r as Course).name}"`;
    case "create_assessment": return `Added ${(r as Assessment).kind} "${(r as Assessment).title}"`;
    case "update_assessment": return updateSentence("assessments", "", input, before, row);
    case "create_study_plan": return `Created study plan (${(r as unknown[]).length} sessions)`;
    case "create_calendar_event": return `Added event "${input.title}"`;
    case "delete_calendar_event": return `Cancelled event "${before?.title ?? input.id}"`;
    case "save_daily_plan": {
      const p = row as { mode?: string; added?: number; kept?: number; replaced?: unknown[]; replaced_whole_day?: number; tasks_left_unplanned?: unknown[]; blocks?: unknown[] } | null;
      if (!p) return `Saved plan for ${input.date}`;
      const blocks = (n: number) => `${n} ${n === 1 ? "block" : "blocks"}`;
      const parts =
        p.mode === "merge"
          ? [`${blocks(p.added ?? 0)} added`, `${p.kept ?? 0} kept`, ...(p.replaced?.length ? [`${p.replaced.length} replaced`] : [])]
          : [blocks(p.blocks?.length ?? 0), ...(p.replaced_whole_day ? [`replacing the day's ${p.replaced_whole_day}`] : [])];
      const left = p.tasks_left_unplanned?.length ?? 0;
      if (left) parts.push(`${left} ${left === 1 ? "task" : "tasks"} left without a block`);
      return `Saved plan for ${input.date}: ${parts.join(", ")}`;
    }
    case "set_day_state": return `Noted energy/time for today`;
    case "log_activity": return `Logged: ${input.summary}`;
    case "save_review": return `Saved ${input.kind} review`;
    case "create_memory": return `Remembered: ${String((row?.content as string | undefined) ?? input.content).slice(0, 80)}`;
    case "update_memory": {
      const content = (row?.content as string | undefined) ?? "";
      if (before && content && content.trim() !== String(before.content ?? "").trim()) return `Rewrote memory: ${clip(content, 80)}`;
      const other = changes("memories", { importance: input.importance, type: input.type }, before);
      return other.length ? `Changed memory "${clip(String(before?.content ?? ""), 60)}": ${other.join(", ")}` : `Re-confirmed memory: ${clip(content || String(before?.content ?? ""), 80)}`;
    }
    case "delete_memory": return `Forgot memory "${clip(String(before?.content ?? input.id), 60)}"`;
    case "start_focus_session": return `Started a ${input.minutes ?? "focus"}${input.minutes ? "-minute" : ""} session`;
    case "create_habit": return `Created habit "${input.name}"`;
    case "log_habit": {
      const h = row as { habit?: string; date?: string; done?: boolean } | null;
      if (!h?.habit) return input.done === false ? "Unmarked habit" : "Checked off habit";
      const day = h.date && h.date !== habitDay() ? ` for ${h.date}` : "";
      return `${h.done === false ? "Unchecked" : "Checked off"} "${h.habit}"${day}`;
    }
    case "log_metric": return `Logged ${input.name}: ${input.value}`;
    case "create_experiment": return `Created experiment: ${String(input.hypothesis).slice(0, 70)}`;
    case "update_experiment": return updateSentence("experiments", "experiment ", input, before, row);
    case "create_content_items": return contentAdded(input, r as unknown as ContentItem[]);
    case "update_content_item": return updateSentence("content_items", "content ", contentAsSaved(input, before, row), before, row);
    case "delete_content_item": return `Deleted content item "${before?.title ?? input.id}"`;
    case "upsert_skill": return input.id ? updateSentence("skills", "skill ", input, before, row) : `Added skill "${(r as Skill).name ?? ""}"`;
    case "upsert_resource": return input.id ? updateSentence("resources", "resource ", input, before, row) : `Added resource "${(r as Resource).title ?? ""}"`;
    case "log_workout": {
      const habits = ((row?.habits_logged as { name: string }[] | undefined) ?? []).map((h) => `"${h.name}"`);
      return `Logged ${input.title ?? input.kind} workout${habits.length ? ` and checked off ${habits.join(" and ")}` : ""}`;
    }
    case "log_body_metrics": return `Logged body metrics`;
    case "log_nutrition": return `Logged nutrition`;
    case "update_profile": {
      const p = input as Partial<Profile>;
      const was = before as Partial<Profile> | undefined;
      const parts: string[] = [];
      if (p.name !== undefined && p.name !== was?.name) parts.push(`name ${p.name}`);
      if (p.about !== undefined && p.about !== was?.about) parts.push("about you");
      const start = p.workday_start !== undefined && p.workday_start !== was?.workday_start;
      const end = p.workday_end !== undefined && p.workday_end !== was?.workday_end;
      if (start && end) parts.push(`workday ${p.workday_start} to ${p.workday_end}`);
      else if (start) parts.push(`workday starts ${p.workday_start}`);
      else if (end) parts.push(`workday ends ${p.workday_end}`);
      if (p.day_rollover !== undefined && p.day_rollover !== was?.day_rollover) parts.push(`the day rolls over at ${p.day_rollover}`);
      if (p.deep_work !== undefined && p.deep_work !== was?.deep_work) parts.push(`deep work in the ${p.deep_work}`);
      if (p.session_min !== undefined && p.session_min !== was?.session_min) parts.push(`${p.session_min} min sessions`);
      return parts.length ? `Updated your profile: ${parts.join(", ")}` : `Updated your profile`;
    }
    case "update_intake": return `Noted setup progress`;
    case "plan_prep": {
      const p = r as { steps?: number; tasks_now?: number; error?: string } | null;
      if (!p || p.error) return `Couldn't plan prep`;
      if (!p.steps) return `Checked prep: nothing new to plan`;
      return `Planned prep: ${p.tasks_now} ${p.tasks_now === 1 ? "task" : "tasks"} scheduled now, the rest as their dates get close`;
    }
    case "withdraw_pending_action": {
      const d = String(row?.description ?? "");
      return d ? `Withdrew the request to ${d.charAt(0).toLowerCase()}${d.slice(1)}` : "Withdrew a request";
    }
    default: return tool.replace(/_/g, " ");
  }
}

/** Bookkeeping tools: run, but neither shown nor stored as changes (the setup page shows progress itself). */
export const SILENT = new Set(["update_intake"]);

/** Tools that only read data — not shown to the user as "actions". */
export const READ_ONLY = new Set([
  "get_tasks", "get_prioritized_tasks", "get_projects", "get_goals", "get_courses", "get_assessments", "grade_needed",
  "get_calendar", "get_plan", "get_recent_activity", "get_weekly_statistics", "search_memory", "get_patterns", "get_habits",
  "get_project_workspace", "get_content", "get_learning", "get_fitness_summary",
]);

