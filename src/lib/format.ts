// Every displayed date, time, duration, count and reason goes through here (docs/DESIGN.md §2.5, §6).
// Isomorphic: no server or browser APIs. English month and weekday names are fixed so server and
// client render identical text.

const NBSP = " ";
const MINUS = "−";
const DAY_MS = 86_400_000;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const pad = (n: number) => String(n).padStart(2, "0");
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * SQLite `datetime('now')` values ("YYYY-MM-DD HH:MM:SS") are UTC; so is anything else without a zone.
 * A missing stamp (a row the server hasn't filled in yet) is an Invalid Date, never a throw.
 */
export function parseUtc(sqliteTs: string | null | undefined): Date {
  if (typeof sqliteTs !== "string" || !sqliteTs.trim()) return new Date(NaN);
  const s = sqliteTs.trim().replace(" ", "T");
  return new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s) ? s : /T/.test(s) ? `${s}Z` : `${s}T00:00:00Z`);
}

/** The stamp SQLite's `datetime('now')` writes ("2026-10-10 14:03:09", UTC), for rows made on the client. */
export const sqliteNow = (d = new Date()) => d.toISOString().slice(0, 19).replace("T", " ");

/**
 * Reads the app's stored date shapes: "YYYY-MM-DD" and "YYYY-MM-DDTHH:MM" are local (deadlines,
 * events, plans), "YYYY-MM-DD HH:MM:SS" is SQLite UTC, anything else is an ISO instant.
 */
function toDate(value: string | Date | null | undefined): Date | null {
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
  if (typeof value !== "string" || !value) return null;
  const local = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(value);
  const d = local
    ? new Date(+local[1], +local[2] - 1, +local[3], +(local[4] ?? 0), +(local[5] ?? 0), +(local[6] ?? 0))
    : / \d{2}:\d{2}/.test(value)
      ? parseUtc(value)
      : new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

/** Whole calendar days from `now` to `d` (0 today, 1 tomorrow, −1 yesterday). DST-safe. */
function dayDiff(d: Date, now: Date): number {
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((a.getTime() - b.getTime()) / DAY_MS);
}

/**
 * "Oct 8", a short day in labels and columns ("Last: Friday, Oct 2", "vs Oct 2"). With `now`, a
 * day in another year adds it ("Oct 8, 2025"); without it the year is left out. Accepts a Date or
 * any stored date shape.
 */
export function monthDay(value: Date | string, now: Date | null = null): string {
  const d = toDate(value);
  if (!d) return "";
  const text = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return now && d.getFullYear() !== now.getFullYear() ? `${text}, ${d.getFullYear()}` : text;
}

/** "Sat 10": a weekday and the day of the month, for date columns within a week or two (Coming up). */
export function shortDay(value: Date | string): string {
  const d = toDate(typeof value === "string" ? value.slice(0, 10) : value);
  return d ? `${WEEKDAYS[d.getDay()]} ${d.getDate()}` : "";
}

/** "Fri Oct 2": a weekday and a month day, for session dates, heat cells and table columns. */
export function weekdayMonthDay(value: Date | string): string {
  const d = toDate(typeof value === "string" ? value.slice(0, 10) : value);
  return d ? `${WEEKDAYS[d.getDay()]} ${MONTHS[d.getMonth()]} ${d.getDate()}` : "";
}

/**
 * "Fri 16:20": a weekday and a 24-hour time, for when something finished inside a week-long group
 * (the Logbook's earlier weeks), where the group already names the week. Accepts any stored shape.
 */
export function weekdayTime(value: Date | string): string {
  const d = toDate(value);
  return d ? `${WEEKDAYS[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}` : "";
}

/** Day group headings (the Logbook): "Today", "Yesterday", "Mon Oct 5", "Mon Oct 5, 2025" in another year. */
export function dayHeading(value: Date | string, now: Date): string {
  const d = toDate(typeof value === "string" ? value.slice(0, 10) : value);
  if (!d) return "";
  const days = dayDiff(d, now);
  if (days === 0) return "Today";
  if (days === -1) return "Yesterday";
  const text = weekdayMonthDay(d);
  return d.getFullYear() === now.getFullYear() ? text : `${text}, ${d.getFullYear()}`;
}

/** "Thursday, October 8": a full date readout (Today's header). */
export function longDate(value: Date | string): string {
  const d = toDate(value);
  return d ? `${WEEKDAYS_LONG[d.getDay()]}, ${MONTHS_LONG[d.getMonth()]} ${d.getDate()}` : "";
}

/** A Monday-to-Sunday week from its Monday: "Oct 5–11", or "Sep 28 – Oct 4" across months (spaced en dash). */
export function weekRange(monday: Date | string): string {
  const a = toDate(typeof monday === "string" ? monday.slice(0, 10) : monday);
  if (!a) return "";
  const b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 6);
  return a.getMonth() === b.getMonth()
    ? `${MONTHS[a.getMonth()]} ${a.getDate()}–${b.getDate()}`
    : `${MONTHS[a.getMonth()]} ${a.getDate()} – ${MONTHS[b.getMonth()]} ${b.getDate()}`;
}

/** "Jun 2027": a month and year, for target dates. */
export function monthYear(value: Date | string): string {
  const d = toDate(typeof value === "string" ? value.slice(0, 10) : value);
  return d ? `${MONTHS[d.getMonth()]} ${d.getFullYear()}` : "";
}

/** "Claude Opus 5.5" from a model id ("claude-opus-5-5", a trailing date stamp dropped). */
export function modelLabel(id: string): string {
  const parts = id.split("-").filter((p) => p && !/^\d{8}$/.test(p));
  const words = parts.filter((p) => !/^\d+$/.test(p)).map(capitalize);
  const version = parts.filter((p) => /^\d+$/.test(p)).join(".");
  return [...words, version].filter(Boolean).join(" ");
}

export type DueTone = "bad" | "warn" | "muted";

/**
 * DueLabel: "Today" (bad), "Tomorrow" (warn), weekday within 2 days (warn) or 6 days (muted),
 * "Oct 17" later, "Oct 17, 2027" in another year. Overdue reads "Yesterday" or a date ("Oct 6")
 * in bad, never a bare weekday, so past and future differ in words as well as color.
 */
export function dueLabel(dateISO: string | null, now = new Date()): { text: string; tone: DueTone } | null {
  const d = dateISO ? toDate(dateISO) : null;
  if (!d) return null;
  const days = dayDiff(d, now);
  const text =
    days === 0
      ? "Today"
      : days === 1
        ? "Tomorrow"
        : days === -1
          ? "Yesterday"
          : days < 0
            ? monthDay(d, now)
            : days <= 6
              ? WEEKDAYS[d.getDay()]
              : monthDay(d, now);
  return { text, tone: days <= 0 ? "bad" : days <= 2 ? "warn" : "muted" };
}

/**
 * A day in a field or property row: "Mon, Oct 12", with the year when it is not this year
 * ("Mon, Oct 12, 2027"). Accepts any stored date shape; a time part is ignored. Without `now`
 * (during prerender) the year is left out, so server and first client render agree.
 */
export function formatDay(iso: string | null | undefined, now: Date | null): string {
  if (!iso) return "";
  const d = toDate(iso.length > 10 && /^\d{4}-\d{2}-\d{2}T/.test(iso) ? iso.slice(0, 10) : iso);
  if (!d) return "";
  const text = `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return now && d.getFullYear() !== now.getFullYear() ? `${text}, ${d.getFullYear()}` : text;
}

/** How far a day is from today, for sentences and property rows: "today", "tomorrow", "in 4 days", "3 days ago". */
export function daysAway(iso: string, now = new Date()): string {
  const d = toDate(iso);
  if (!d) return "";
  const days = dayDiff(d, now);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${pluralize(days, "day")}` : `${pluralize(-days, "day")} ago`;
}

/** Columns: "50m", "1h 30m", "2h". Sentences and buttons: "50 min", "1 h 30 min". Null is "—". */
export function fmtDuration(min: number | null, style: "column" | "sentence" = "column"): string {
  if (min === null || !Number.isFinite(min)) return "—";
  const total = Math.round(Math.abs(min));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const [hu, mu] = style === "column" ? ["h", "m"] : [`${NBSP}h`, `${NBSP}min`];
  const parts = [h ? `${h}${hu}` : "", m || !h ? `${m}${mu}` : ""].filter(Boolean);
  return (min < 0 && total ? MINUS : "") + parts.join(NBSP);
}

/** 24-hour "09:13" from minutes since midnight, a Date, an "H:MM" string or a stored timestamp. */
export function fmtTime(minOrDate: number | Date | string): string {
  if (typeof minOrDate === "number") {
    const m = ((Math.round(minOrDate) % 1440) + 1440) % 1440;
    return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  }
  if (typeof minOrDate === "string") {
    const hm = /^(\d{1,2}):(\d{2})$/.exec(minOrDate);
    if (hm) return `${pad(+hm[1])}:${hm[2]}`;
  }
  const d = toDate(minOrDate);
  return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : "—";
}

/** A running timer from elapsed milliseconds: "4:07", "23:14", "1:05:09". Never negative. */
export function fmtTimer(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/**
 * Milliseconds a session has run, from its stored started_at (SQLite UTC or ISO). At least one
 * second, so a session that just started never reads 0:00 (§3.7), the same as the focus player.
 */
export function focusElapsed(startedAt: string, now: Date): number {
  return Math.max(1000, now.getTime() - parseUtc(startedAt).getTime());
}

/** "10:00–11:30" with an en dash. */
export function fmtRange(a: number | Date | string, b: number | Date | string): string {
  return `${fmtTime(a)}–${fmtTime(b)}`;
}

/** Feed times: "now", "12m", "3h", "Tue", "Oct 2". */
export function relTime(iso: string | Date, now = new Date()): string {
  const d = toDate(iso);
  if (!d) return "";
  const ms = now.getTime() - d.getTime();
  if (ms < 60_000) return "now";
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m`;
  if (ms < DAY_MS) return `${Math.floor(ms / 3_600_000)}h`;
  return dayDiff(d, now) >= -6 ? WEEKDAYS[d.getDay()] : monthDay(d, now);
}

/**
 * A percent change, unsigned: whole numbers from 10%, one decimal below that, never a trailing ".0"
 * ("4.5%", "4%", "17%"). From 1000% it reads "999%+": past that the figure is noise (a reading
 * going from −50 to a trillion), and a 14-digit percent would break the cell. KpiStrip deltas and
 * the project metric lines share it.
 */
export function percentChange(fraction: number): string {
  const pct = Math.abs(fraction) * 100;
  if (pct >= 999.5) return "999%+";
  return `${pct >= 10 ? Math.round(pct) : Number(pct.toFixed(1))}%`;
}

// ---------- Priority (P1–P5) as words: every picker, list and approval line uses these ----------

export const PRIORITY_WORDS = ["", "Critical", "High", "Normal", "Low", "Someday"] as const;

/** "Critical", "High", "Normal", "Low", "Someday"; anything missing or out of range reads Normal. */
export function priorityLabel(priority: number | null | undefined): string {
  return PRIORITY_WORDS[Math.min(5, Math.max(1, Math.round(priority ?? 3)))];
}

/** "1 task", "2 tasks"; pass `plural` for irregular words. */
export function pluralize(n: number, word: string, plural?: string): string {
  return `${n} ${n === 1 ? word : (plural ?? `${word}s`)}`;
}

// ---------- Names and days in sentences (toasts, the capture summary) ----------

/**
 * Curly quotes around an entity name in copy (§6 rule 5). A name that already carries double
 * quotes (a nudge title like “Email Prof. Lee” is due tomorrow) has them turned to single ones,
 * as nested quotes are written, so the copy never shows ““…””.
 */
export function quoted(name: string): string {
  return `“${name.replace(/"([^"]*)"/g, "‘$1’").replace(/“/g, "‘").replace(/”/g, "’")}”`;
}

/** "tomorrow", "Mon", "Oct 19" for sentences ("Added “X” for tomorrow"). */
export function dayWord(iso: string, now = new Date()): string {
  const text = dueLabel(iso, now)?.text ?? iso;
  return text === "Today" || text === "Tomorrow" ? text.toLowerCase() : text;
}

/** A name cut to 48 characters for a toast, as EntityForm's recordName cuts a record's name. */
export function clipName(name: string, n = 48): string {
  const t = name.trim().replace(/\s+/g, " ");
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

/**
 * "Added “Email TA” for tomorrow in CSC 263" (§3.5): what a new task's toast says, in the web app
 * (components/task/actions addedCopy) and from the Mac app's quick add (POST /api/capture). `where`
 * is its course's code or its project's name. The title and that name are each cut to 48
 * characters, so a long one never pushes the day out of the toast.
 */
export function addedSentence(
  title: string,
  fields: { scheduled_for?: string | null; deadline?: string | null },
  where: string | null,
  now = new Date(),
): string {
  const when = fields.scheduled_for ? ` for ${dayWord(fields.scheduled_for, now)}` : fields.deadline ? `, due ${dayWord(fields.deadline, now)}` : "";
  return `Added ${quoted(clipName(title))}${when}${where ? ` in ${clipName(where)}` : ""}`;
}

// ---------- Ranking reasons (priority.ts emits lowercase fragments) ----------

/**
 * Reasons that never get words of their own: the status circle and the Resume or Waiting-on line
 * already say them, and the Now block's fit line says when a task runs past the free time. Rows
 * (TaskRow), project sublines and sentences (reasonSentence) all skip them.
 */
export const SKIP_REASONS: ReadonlySet<string> = new Set([
  "already in progress",
  "blocked by another task",
  "longer than your free time",
]);

/**
 * Engine reasons that count against a task: priority.ts lowers its score for them. They say why it
 * ranks lower, never why to do it, so a reason column or sentence (the WHY) never shows them. A
 * caveat may appear only where it changes the decision, and those places word it themselves (the
 * Now block's fit line covers a task longer than the free time). Every other reason priority.ts
 * emits is a positive one (tests/format.test.ts holds the full list).
 */
export const CAVEAT_REASONS: ReadonlySet<string> = new Set(["longer than your free time", "blocked by another task"]);

export const isCaveat = (reason: string) => CAVEAT_REASONS.has(reason.trim());

/** The reasons that argue for doing the task: everything the engine said except its caveats. */
export function positiveReasons(reasons: readonly string[]): string[] {
  return reasons.filter((r) => !isCaveat(r));
}

/** `item`: the date is the linked item's, not the task's (a prep step's exam). */
type Clause = { kind: "due" | "weight" | "other"; lead: string; tail: string; item?: boolean };

/** "since Tuesday" (within six days), "since yesterday", "since Oct 3"; null for a deadline today or unknown. */
function overdueSince(deadline: Date | null, now: Date): string | null {
  if (!deadline) return null;
  const days = dayDiff(deadline, now);
  if (days >= 0) return null;
  if (days === -1) return "since yesterday";
  return days >= -6 ? `since ${WEEKDAYS_LONG[deadline.getDay()]}` : `since ${monthDay(deadline, now)}`;
}

function clause(reason: string, deadline: Date | null, now: Date): Clause {
  const r = reason.trim().replace(/"([^"]*)"/g, "“$1”");
  let m: RegExpExecArray | null;
  if (r === "overdue") {
    const since = overdueSince(deadline, now);
    return since
      ? { kind: "due", lead: `Overdue ${since}`, tail: `it’s been overdue ${since}` }
      : { kind: "due", lead: "Overdue", tail: "it’s overdue" };
  }
  if ((m = /^due in (\d+) days$/.exec(r))) {
    const text = deadline ? `due ${WEEKDAYS_LONG[deadline.getDay()]}` : `due in ${m[1]} days`;
    return { kind: "due", lead: capitalize(text), tail: text };
  }
  if (r.startsWith("due ")) {
    const text = r.replace(/within 24h$/, "within 24 hours");
    return { kind: "due", lead: capitalize(text), tail: text };
  }
  // A task that ranks by its item's date (priority.ts itemWhen): the item is due, never the task.
  // "For “Midterm” on Wednesday", "For “A2”, due tomorrow".
  if ((m = /^for (“.+”)(, due)? (today|tomorrow|in (\d+) days)$/.exec(r))) {
    const when = m[4] && deadline ? `${m[2] ? "" : "on "}${WEEKDAYS_LONG[deadline.getDay()]}` : m[3];
    const text = `for ${m[1]}${m[2] ?? ""} ${when}`;
    return { kind: "due", lead: capitalize(text), tail: `it’s ${text}`, item: true };
  }
  if ((m = /^(\d+(?:\.\d+)?)% of (.+) grade$/.exec(r)))
    return { kind: "weight", lead: `${m[1]}% of your ${m[2]} grade`, tail: `it’s ${m[1]}% of your ${m[2]} grade` };
  if ((m = /^deferred (\d+)×$/.exec(r)))
    return { kind: "other", lead: `Deferred ${m[1]} times`, tail: `it’s been deferred ${m[1]} times` };
  if (/^(?:moves|unblocks) /.test(r)) return { kind: "other", lead: capitalize(r), tail: `it ${r}` };
  if (/^(?:marked|scheduled|already|longer|blocked) /.test(r)) return { kind: "other", lead: capitalize(r), tail: `it’s ${r}` };
  // A do-on day that passed (priority.ts): "Due Friday and it was planned for Monday."
  if (/^planned for /.test(r)) return { kind: "other", lead: capitalize(r), tail: `it was ${r}` };
  return { kind: "other", lead: capitalize(r), tail: r };
}

/** A row's reason column (§4.7): the engine reason, sentence-cased. "Deferred 4×", "30% of CSC 263 grade". */
export function reasonLabel(reason: string): string {
  return capitalize(reason.trim().replace(/"([^"]*)"/g, "“$1”"));
}

/**
 * Up to three reasons as one sentence: "Due Monday, 30% of your CSC 263 grade, and it moves
 * “Graduate successfully”." The deadline lets "due in 4 days" read as a weekday and "overdue" say
 * since when ("Overdue since Tuesday"). SKIP_REASONS and caveats (CAVEAT_REASONS) are left out:
 * a penalty is never a reason to do something.
 */
export function reasonSentence(reasons: string[], opts: { deadline?: string | null; now?: Date } = {}): string {
  const deadline = opts.deadline ? toDate(opts.deadline) : null;
  const now = opts.now ?? new Date();
  const rank = { due: 0, weight: 1, other: 2 } as const;
  const clauses = positiveReasons(reasons)
    .filter((r) => !SKIP_REASONS.has(r.trim()))
    .slice(0, 3)
    .map((r) => clause(r, deadline, now))
    .sort((a, b) => rank[a.kind] - rank[b.kind]);
  if (!clauses.length) return "";
  // Between a deadline and a later clause, a grade weight reads as an aside: "Due Monday, 30% of your grade, and …".
  // After an item's date it always does, as the item's own share: "For “Midterm” on Wednesday, 20% of your CCT260 grade."
  const aside = (i: number) =>
    clauses[i].kind === "weight" && clauses[i - 1].kind === "due" && (i < clauses.length - 1 || !!clauses[i - 1].item);
  const parts = clauses.map((c, i) => (i === 0 || aside(i) ? c.lead : c.tail));
  const body =
    parts.length < 3 ? parts.join(parts.length === 2 && aside(1) ? ", " : " and ") : `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
  return `${body}.`;
}

// ---------- Assistant approvals ----------

/** The verb on an approval button (§4.19): "Delete task", "Archive project", "Change priority". Never a tool name. */
export function toolVerb(tool: string, input: Record<string, unknown> = {}): string {
  const status = typeof input.status === "string" ? input.status : null;
  switch (tool) {
    case "delete_task":
      return "Delete task";
    case "delete_project":
      return "Delete project";
    case "delete_calendar_event":
      return "Cancel event";
    case "delete_memory":
      return "Forget memory";
    case "delete_content_item":
      return "Delete item";
    case "update_project":
      return status === "archived" ? "Archive project" : status === "paused" ? "Pause project" : status === "done" ? "Mark project done" : "Change project";
    case "update_goal":
      if (status === "dropped") return "Archive goal";
      if (status === "paused") return "Pause goal";
      if (status === "done") return "Mark goal done";
      if (input.title !== undefined) return "Rename goal";
      if (input.priority !== undefined) return "Change priority";
      return "Change goal";
    default:
      return "Apply change";
  }
}

