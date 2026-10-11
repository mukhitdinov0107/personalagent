// The calendar's pure logic (docs/DESIGN.md §5.3): dates, what goes on the grid and in the Due
// lane, and the overlap layout. No React, so the page and its tests share it.

import { areaOf, areaOfTask, type Area } from "@/lib/area";
import { dueWindowText } from "@/lib/assessmentDates";
import { workdayOf, type WorkingHours } from "@/lib/day";
import type { Assessment, CalendarEvent, CalendarSource, Goal, PlanBlock, Project, Task } from "@/lib/types";

export type CalData = {
  events: CalendarEvent[];
  plans: { date: string; blocks: PlanBlock[] }[];
  /** Open tasks with a deadline in the range. */
  tasks: Task[];
  assessments: (Assessment & { course: string | null })[];
  sources: CalendarSource[];
};

export type Filters = { classes: boolean; events: boolean; plan: boolean; deadlines: boolean };
export const ALL_ON: Filters = { classes: true, events: true, plan: true, deadlines: true };

export const DAY_MIN = 1440;
const pad = (n: number) => String(n).padStart(2, "0");

// ---------- Days (local calendar days as YYYY-MM-DD) ----------

export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromIso = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const shiftIso = (iso: string, n: number) => isoDay(addDays(fromIso(iso), n));
/** Monday of the week that holds `d`. */
export const mondayOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
export const isIsoDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(fromIso(s).getTime());

/** ISO 8601 week number (weeks start Monday; week 1 holds the year's first Thursday). */
export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const jan1 = Date.UTC(t.getUTCFullYear(), 0, 1);
  return Math.ceil(((t.getTime() - jan1) / 86_400_000 + 1) / 7);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const monthName = (d: Date) => MONTHS[d.getMonth()];
/** "October 2026" for a week (its Thursday decides, like the ISO week) or a single day. */
export function periodTitle(days: readonly string[]): string {
  const d = fromIso(days[Math.min(3, days.length - 1)]);
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
/** "Thu Oct 8" for agenda headers. */
export const shortDay = (iso: string) => {
  const d = fromIso(iso);
  return `${WEEKDAYS[d.getDay()]} ${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`;
};

/** A stored local time ("YYYY-MM-DDTHH:MM[:SS]" or "YYYY-MM-DD") as a Date; null if unreadable. */
export function localDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
  return isNaN(d.getTime()) ? null : d;
}
export const hasTime = (s: string | null | undefined) => !!s && /T\d{2}:\d{2}/.test(s);
/** "14", "14:30", "1430", "9.30", "2pm", "2:30 pm" as minutes since midnight; null if unreadable. */
export function readTime(text: string): number | null {
  const m = /^\s*(\d{1,2})(?:[:.h]?(\d{2}))?\s*(am|pm|a|p)?\s*$/i.exec(text);
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  const half = m[3]?.toLowerCase()[0];
  if (half) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (half === "p" ? 12 : 0);
  }
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return h * 60 + min;
}

/** Minutes since midnight of a Date. */
export const minuteOf = (d: Date) => d.getHours() * 60 + d.getMinutes();
/** "YYYY-MM-DDTHH:MM" for a day and a minute of it. */
export const stamp = (day: string, minute: number) => `${day}T${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

// ---------- Items ----------

export type EventItem = { type: "event"; key: string; start: Date; end: Date; title: string; area: Area; event: CalendarEvent };
export type PlanItem = { type: "plan"; key: string; start: Date; end: Date; title: string; area: Area; task: Task | null };
/** A task scheduled at a time (scheduled_for with "THH:MM"), drawn for its estimate. */
export type TaskItem = { type: "task"; key: string; start: Date; end: Date; title: string; area: Area; task: Task };
export type GridItem = EventItem | PlanItem | TaskItem;

export type LaneItem =
  | { type: "allday"; key: string; day: string; title: string; area: Area; event: CalendarEvent }
  | { type: "deadline"; key: string; day: string; title: string; task: Task; overdue: boolean }
  | { type: "assessment"; key: string; day: string; title: string; assessment: Assessment & { course: string | null } }
  | { type: "scheduled"; key: string; day: string; title: string; area: Area; task: Task };

/** A timed assessment's 2px marker line in its day column. */
export type Marker = { key: string; day: string; minute: number; area: Area; assessment: Assessment & { course: string | null } };

export type Lookups = { projects?: readonly Pick<Project, "id" | "kind">[]; goals?: readonly Pick<Goal, "id" | "area">[] };

const OPEN = new Set(["todo", "in_progress"]);
/** Plan blocks the grid doesn't draw (lib/calendar's export feed leaves the same kinds out). */
export const HIDDEN_PLAN_KINDS: ReadonlySet<string> = new Set(["class", "event", "free", "break"]);
/** The Due lane leads with the graded work, then hard deadlines and all-day events (tasks planned for the day have their own lane). */
const LANE_ORDER: Record<LaneItem["type"], number> = { assessment: 0, deadline: 1, allday: 2, scheduled: 3 };

/**
 * "Oct 19–23" while an open item's date is provisional: the syllabus gave a range and the item sits
 * on a day inside it (docs/DESIGN.md §5.4 date windows). Null for a stated date or settled work.
 */
export function provisionalRange(a: Pick<Assessment, "status" | "grade" | "due_window">): string | null {
  return a.status === "upcoming" && a.grade === null ? dueWindowText(a) : null;
}

/** Upcoming assessments before settled ones, then the heaviest first. */
function laneRank(i: LaneItem): [number, number] {
  if (i.type !== "assessment") return [0, 0];
  const a = i.assessment;
  return [a.status !== "upcoming" || a.grade !== null ? 1 : 0, -(a.weight ?? 0)];
}

/**
 * Whether a task's deadline is a real due date. A prep step (a task made for an assessment) has its
 * planned day as its deadline, so it shows on that day instead of crowding the Due lane; and a task
 * due with its assessment is already carried by that assessment's chip. `dueOf` gives an
 * assessment's due_at.
 */
export function isHardDeadline(t: Pick<Task, "assessment_id" | "scheduled_for" | "deadline">, dueOf: (assessmentId: number) => string | null | undefined): boolean {
  if (t.assessment_id == null || !t.deadline) return true;
  const day = t.deadline.slice(0, 10);
  if (t.scheduled_for?.slice(0, 10) === day) return false;
  return dueOf(t.assessment_id)?.slice(0, 10) !== day;
}

export type CalendarModel = {
  grid: Map<string, GridItem[]>;
  /** The Due lane: assessments, hard deadlines and all-day events. */
  lane: Map<string, LaneItem[]>;
  /** The Do on lane under it: open tasks planned for the day with no time ("scheduled" items). */
  doOn: Map<string, LaneItem[]>;
  markers: Map<string, Marker[]>;
  /** Days with anything on them, for the mobile week strip's dots. */
  busy: Set<string>;
};

/**
 * Sorts everything into the visible days. Timed events and plan blocks go on the grid (split at
 * midnight, so overnight and multi-day events span correctly; a missing end is start + 60; a plan
 * block that ends before it starts runs into the next day). Assessments (the heaviest first),
 * hard deadlines and all-day events go in the Due lane. Date-only scheduled tasks go in the Do on
 * lane, so planned work never crowds what is due; a prep step shows there on the day it is planned
 * for, not as a deadline (isHardDeadline).
 */
export function buildModel(
  data: CalData,
  allTasks: readonly Task[],
  lookups: Lookups,
  filters: Filters,
  days: readonly string[],
  today: string,
): CalendarModel {
  const inView = new Set(days);
  const grid = new Map<string, GridItem[]>(days.map((d) => [d, []]));
  const lane = new Map<string, LaneItem[]>(days.map((d) => [d, []]));
  const doOn = new Map<string, LaneItem[]>(days.map((d) => [d, []]));
  const markers = new Map<string, Marker[]>(days.map((d) => [d, []]));
  const busy = new Set<string>();
  const first = days[0];
  const last = days[days.length - 1];
  const taskById = new Map(allTasks.map((t) => [t.id, t]));

  const putGrid = (item: GridItem) => {
    for (const day of daysCovered(item.start, item.end)) {
      if (!inView.has(day)) continue;
      grid.get(day)!.push(item);
      busy.add(day);
    }
  };
  const putLane = (item: LaneItem) => {
    if (!inView.has(item.day)) return;
    (item.type === "scheduled" ? doOn : lane).get(item.day)!.push(item);
    busy.add(item.day);
  };

  for (const e of data.events) {
    const show = e.kind === "class" ? filters.classes : filters.events;
    if (!show) continue;
    const area = areaOf(e.kind);
    const start = localDate(e.start_at);
    if (!start) continue;
    if (!hasTime(e.start_at)) {
      // All-day: ICS ends are exclusive ("Oct 12" to "Oct 13" is one day).
      const end = localDate(e.end_at);
      const lastDay = end && end > start ? addDays(end, -1) : start;
      for (let d = start; d <= lastDay; d = addDays(d, 1))
        putLane({ type: "allday", key: `a${e.id}-${isoDay(d)}`, day: isoDay(d), title: e.title, area, event: e });
      continue;
    }
    const parsedEnd = localDate(e.end_at);
    const end = parsedEnd && parsedEnd > start ? parsedEnd : new Date(start.getTime() + 60 * 60_000);
    putGrid({ type: "event", key: `e${e.id}`, start, end, title: e.title, area, event: e });
  }

  // The days of the deadlines the Due lane draws, so a task due the day it is planned for shows once.
  const assessmentDue = new Map(data.assessments.map((a) => [a.id, a.due_at]));
  const deadlineDay = new Map<number, string>();
  if (filters.deadlines)
    for (const t of data.tasks)
      if (t.deadline && OPEN.has(t.status) && isHardDeadline(t, (id) => assessmentDue.get(id))) deadlineDay.set(t.id, t.deadline.slice(0, 10));

  const planned = new Map<string, Set<number>>();
  if (filters.plan) {
    for (const p of data.plans) {
      p.blocks.forEach((b, i) => {
        if (b.kind && HIDDEN_PLAN_KINDS.has(b.kind)) return;
        const start = localDate(`${p.date}T${b.start}`);
        // A block that ends before it starts runs past midnight (23:00–00:30).
        const end = b.end < b.start ? localDate(`${shiftIso(p.date, 1)}T${b.end}`) : localDate(`${p.date}T${b.end}`);
        if (!start || !end || end <= start) return;
        const task = b.task_id ? (taskById.get(b.task_id) ?? null) : null;
        if (task) {
          if (!planned.has(p.date)) planned.set(p.date, new Set());
          planned.get(p.date)!.add(task.id);
        }
        const area = task ? areaOfTask(task, lookups) : areaOf(b.kind);
        putGrid({ type: "plan", key: `p${p.date}-${i}`, start, end, title: task?.title ?? b.title, area, task });
      });
    }
    for (const t of allTasks) {
      if (!OPEN.has(t.status) || !t.scheduled_for) continue;
      const day = t.scheduled_for.slice(0, 10);
      if (day < first || day > last || planned.get(day)?.has(t.id)) continue;
      const area = areaOfTask(t, lookups);
      const start = hasTime(t.scheduled_for) ? localDate(t.scheduled_for) : null;
      if (start) {
        const end = new Date(start.getTime() + (t.estimate_min ?? 30) * 60_000);
        putGrid({ type: "task", key: `t${t.id}`, start, end, title: t.title, area, task: t });
      } else if (deadlineDay.get(t.id) !== day) putLane({ type: "scheduled", key: `s${t.id}`, day, title: t.title, area, task: t });
    }
  }

  if (filters.deadlines) {
    for (const t of data.tasks) {
      const day = deadlineDay.get(t.id);
      if (day) putLane({ type: "deadline", key: `d${t.id}`, day, title: t.title, task: t, overdue: day < today });
    }
    for (const a of data.assessments) {
      if (!a.due_at) continue;
      const day = a.due_at.slice(0, 10);
      putLane({ type: "assessment", key: `x${a.id}`, day, title: a.title, assessment: a });
      const due = hasTime(a.due_at) ? localDate(a.due_at) : null;
      // 23:59 is "by end of day", not a moment worth a line.
      if (due && inView.has(day) && minuteOf(due) < DAY_MIN - 1)
        markers.get(day)!.push({ key: `m${a.id}`, day, minute: minuteOf(due), area: a.course ? "sea" : "slate", assessment: a });
    }
  }

  for (const items of lane.values())
    items.sort((a, b) => {
      const [sa, wa] = laneRank(a);
      const [sb, wb] = laneRank(b);
      return LANE_ORDER[a.type] - LANE_ORDER[b.type] || sa - sb || wa - wb || a.title.localeCompare(b.title);
    });
  // A day's planned tasks in the order they were made (a prep plan's steps in do order).
  const made = (i: LaneItem) => (i.type === "scheduled" ? i.task.id : 0);
  for (const items of doOn.values()) items.sort((a, b) => made(a) - made(b));
  return { grid, lane, doOn, markers, busy };
}

/** Every local day an interval touches (an end exactly at midnight does not touch the next day). */
export function daysCovered(start: Date, end: Date): string[] {
  const out: string[] = [];
  const lastMoment = new Date(Math.max(start.getTime(), end.getTime() - 1));
  for (let d = new Date(start.getFullYear(), start.getMonth(), start.getDate()); d <= lastMoment; d = addDays(d, 1)) out.push(isoDay(d));
  return out;
}

/**
 * Where New event starts before anything is clear of the day's events: the next whole hour inside
 * working hours, else the start of the next workday (lib/day), so at 03:00 it offers 09:00 today
 * rather than 04:00, and after the workday 09:00 tomorrow. Without the hours, the next hour.
 */
export function newEventStart(now: Date, hours: WorkingHours | null): { day: string; minute: number } {
  const nextHour = { day: isoDay(now), minute: Math.min(23, now.getHours() + 1) * 60 };
  if (!hours) return nextHour;
  const w = workdayOf(now, hours);
  return w.phase === "workday" ? nextHour : { day: isoDay(w.nextStart), minute: minuteOf(w.nextStart) };
}

/** Where an interval sits in one day's column, in wall-clock minutes (see wallSpan). */
export type WallSpan = { top: number; bottom: number; before: boolean; after: boolean };

/**
 * Where an interval sits in `day`'s column, in wall-clock minutes from midnight: the hour labels,
 * the now-line and every time printed on a block read the clock, so on the days DST starts or ends
 * (23 or 25 hours long) a 07:00 block still sits on the 07 row and a 23:15 one still shows. Cut at
 * midnight: what started the day before begins at 0 (`before`), and what runs into the next day ends
 * at 1440 (`after`). Null when it doesn't touch the day.
 */
export function wallSpan(start: Date, end: Date, day: string): WallSpan | null {
  const dayStart = fromIso(day);
  const next = addDays(dayStart, 1);
  if (end <= dayStart || start >= next) return null;
  const before = start < dayStart;
  const top = before ? 0 : minuteOf(start);
  let bottom = end >= next ? DAY_MIN : minuteOf(end);
  // Inside the hour that repeats when DST ends (01:30 EDT to 01:30 EST) the clock reads no time
  // passing, so the block keeps its real length.
  if (bottom <= top && end > start) bottom = Math.min(DAY_MIN, top + Math.round((end.getTime() - Math.max(start.getTime(), dayStart.getTime())) / 60_000));
  return { top, bottom, before, after: end > next };
}

/**
 * New event's default start: the first half hour from `from` where `length` minutes are clear of
 * the day's timed events (plan blocks and scheduled tasks can move, so they don't count). Null
 * when nothing is clear before midnight. Minutes are wall-clock ones, as on the grid.
 */
export function nextFreeSlot(items: readonly GridItem[], day: string, from: number, length: number): number | null {
  const busy = items
    .filter((i) => i.type === "event")
    .flatMap((i) => {
      const span = wallSpan(i.start, i.end, day);
      return span ? [[span.top, span.bottom] as const] : [];
    });
  for (let start = Math.ceil(from / 30) * 30; start < DAY_MIN; start += 30) {
    const end = Math.min(DAY_MIN, start + length);
    if (!busy.some(([a, b]) => a < end && start < b)) return start;
  }
  return null;
}

// ---------- Overlap layout ----------

export type Placed = {
  item: GridItem;
  /** Minutes from the day's midnight, clipped to the day. */
  top: number;
  bottom: number;
  /** Cut at midnight: the item started the day before or ends the day after. */
  before: boolean;
  after: boolean;
  /** Left edge and width as fractions of the day column. */
  left: number;
  width: number;
  /** How many blocks it is stacked on (0 for a block on the grid itself). */
  depth: number;
  /**
   * Where the first block stacked on this one starts (minutes from the day's midnight), or null
   * when nothing sits on it. Text below that line is hidden, so the block draws only the lines
   * that fit above it whole.
   */
  covered: number | null;
};

/** Starts at least this far apart stack (cascade); closer starts share the width side by side. */
export const CASCADE_MIN = 30;
/** Each level of a cascade moves right by this share of the block it sits on, up to two levels. */
const CASCADE_STEP = 0.2;
const CASCADE_LEVELS = 2;

type Seg = { item: GridItem; top: number; bottom: number; before: boolean; after: boolean };
type Row = { top: number; parent: Node | null; depth: number; columns: number[]; members: Node[]; left: number; width: number };
type Node = Seg & { row: Row; col: number };

/**
 * Lays one day's items out as a cascade (docs/DESIGN.md §5.3). Items whose starts are within
 * 30 minutes of each other share a row and split its width into equal columns (an item stretches
 * right over columns that stay free for its whole height). An item that starts 30 minutes or more
 * after everything it collides with sits on top of the latest of them instead: in that block's
 * column, moved right 20% per level (two levels at most), so both titles stay readable.
 * `minMinutes` is the shortest drawn height, so short items that would visually touch collide.
 * Items come back sorted by start, so a stacked block always follows the one it covers.
 */
export function layoutDay(items: readonly GridItem[], day: string, minMinutes = 20): Placed[] {
  const segs: Seg[] = items
    .flatMap((item) => {
      const span = wallSpan(item.start, item.end, day);
      return span ? [{ item, ...span }] : [];
    })
    .filter((s) => s.bottom > s.top)
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom);

  const visualEnd = (s: { top: number; bottom: number }) => Math.max(s.bottom, s.top + minMinutes);
  const collide = (a: Seg, b: Seg) => a.top < visualEnd(b) && b.top < visualEnd(a);
  const nodes: Node[] = [];
  const rows: Row[] = [];

  for (const s of segs) {
    const hits = nodes.filter((n) => collide(n, s));
    // The latest row it collides with whose first start is under 30 minutes before its own.
    let row = [...rows].reverse().find((r) => s.top - r.top < CASCADE_MIN && hits.some((n) => n.row === r));
    if (!row) {
      // Everything it collides with started 30 minutes or more before it (sorted by start, so
      // those rows are complete): it stacks on the latest of them.
      const parent = hits.at(-1) ?? null;
      row = { top: s.top, parent, depth: parent ? parent.row.depth + 1 : 0, columns: [], members: [], left: 0, width: 1 };
      rows.push(row);
    }
    let col = row.columns.findIndex((end) => end <= s.top);
    if (col < 0) col = row.columns.push(0) - 1;
    row.columns[col] = visualEnd(s);
    const node: Node = { ...s, row, col };
    row.members.push(node);
    nodes.push(node);
  }

  // Rows in creation order, so a stacked row's parent already has its frame.
  const frame = new Map<Node, { left: number; width: number }>();
  for (const row of rows) {
    if (row.parent) {
      const p = frame.get(row.parent)!;
      const step = row.depth <= CASCADE_LEVELS ? p.width * CASCADE_STEP : 0;
      row.left = p.left + step;
      row.width = p.width - step;
    }
    const cols = row.columns.length;
    for (const n of row.members) {
      let span = 1;
      while (n.col + span < cols && !row.members.some((o) => o.col === n.col + span && collide(o, n))) span++;
      frame.set(n, { left: row.left + (n.col / cols) * row.width, width: (span / cols) * row.width });
    }
  }

  const covered = new Map<Node, number>();
  for (const row of rows) if (row.parent) covered.set(row.parent, Math.min(covered.get(row.parent) ?? DAY_MIN, row.top));

  return nodes.map((n) => ({
    item: n.item,
    top: n.top,
    bottom: n.bottom,
    before: n.before,
    after: n.after,
    ...frame.get(n)!,
    depth: n.row.depth,
    covered: covered.get(n) ?? null,
  }));
}
