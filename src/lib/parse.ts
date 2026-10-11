// Deterministic capture parser (docs/DESIGN.md §3.5). One implementation for the palette's New task
// mode and every inline "Add task" row. Isomorphic, no network, no assistant.
//
//   "Email TA tomorrow 15m #CSC263 p1" → title "Email TA", scheduled tomorrow, 15 min, CSC 263, P1
//   "Finish essay by oct 20"           → title "Finish essay", due Oct 20 ("due", "by", "before", "!")
//
// Tokens are whole words. When a kind appears twice, the last one wins and earlier ones stay in the
// title. An unmatched #word stays in the title.
//
// Words that are also ordinary words or acronyms only count in a date-like position, so a title is
// never cut mid-sentence:
//   - a weekday ("sun", "Monday"), a month and day ("mar 3") or a spelled-out estimate ("10 min")
//     counts when introduced ("by mar 3", "this sat", "for 10 min") or at the end, among the other
//     tokens: "Read Sun Tzu", "Review mar 3 lecture notes" and "Take a 10 min break" keep their
//     words, while "Read Sun Tzu sat" is for Saturday. "on" also names a topic, so "on fri" counts
//     mid-sentence only before a joining word: "Dentist on fri at 3pm", but "Essay on Sun Tzu";
//   - no bare date counts right after a word that makes it a topic: "Talk about monday",
//     "Essay for Friday", "Plan for tomorrow", "Sit in the sun";
//   - a short weekday or month name in capitals is an acronym: "Study for SAT", "MON standup".

import { dueLabel, fmtDuration } from "./format";
import { fuzzyScore } from "./fuzzy";
import type { Course, Project } from "./types";

export type TokenKind = "date" | "deadline" | "duration" | "course" | "project" | "priority" | "energy";
export type Energy = "low" | "medium" | "high";

/** A recognized span of the input. `value` is an ISO date, minutes, an id, 1–5 or an energy level. */
export type ParsedToken = { start: number; end: number; kind: TokenKind; value: string | number; label: string };

export type ParsedFields = {
  scheduled_for?: string;
  deadline?: string;
  estimate_min?: number;
  project_id?: number;
  course_id?: number;
  priority?: number;
  energy?: Energy;
};

export type ParseResult = { title: string; tokens: ParsedToken[]; fields: ParsedFields };

export type ParseContext = {
  now?: Date;
  projects?: readonly Pick<Project, "id" | "name">[];
  courses?: readonly Pick<Course, "id" | "code" | "name">[];
  /** Raw token texts the user un-parsed by clicking them; they stay in the title (case-insensitive). */
  ignore?: readonly string[];
};

type Word = { text: string; start: number };

const WEEKDAY = new Map(
  Object.entries({
    sun: 0, sunday: 0,
    mon: 1, monday: 1,
    tue: 2, tues: 2, tuesday: 2,
    wed: 3, weds: 3, wednesday: 3,
    thu: 4, thur: 4, thurs: 4, thursday: 4,
    fri: 5, friday: 5,
    sat: 6, saturday: 6,
  }),
);

const MONTH = new Map(
  Object.entries({
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5,
    jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10,
    dec: 11, december: 11,
  }),
);

/** The short names: typed in capitals ("SAT", "SUN", "MAR"), they are acronyms, not dates. */
const SHORT_NAMES = new Set([
  "sun", "mon", "tue", "tues", "wed", "weds", "thu", "thur", "thurs", "fri", "sat",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
]);

/**
 * Words after which a date is the topic, not when: "about monday", "for Friday", "from tuesday",
 * "the sun", "every monday". A bare date right after one stays in the title.
 */
const TOPIC_WORDS = new Set([
  "about", "re", "regarding", "for", "of", "from", "since", "than", "after", "until", "till", "to", "with",
  "without", "like", "the", "a", "an", "my", "your", "our", "their", "his", "her", "its", "every", "each",
  "last", "per",
]);

/** Words that go on after a date rather than name with it: "on fri at 3pm", "on monday about plans". */
const JOINING = new Set([
  "at", "about", "with", "to", "and", "then", "before", "after", "for", "in", "morning", "afternoon", "evening",
  "night", "noon",
]);

function isJoining(w: Word | undefined): boolean {
  const t = norm(w);
  return JOINING.has(t) || /^\d{1,2}(?::\d{2})?(?:am|pm)$|^\d{1,2}:\d{2}$/.test(t);
}

/** Spelled-out estimate units: "10 min", "2 hours". */
const UNIT = /^(?:mins?|minutes?|hrs?|hours?)$/;

const ENERGY_LABEL: Record<Energy, string> = { low: "Low energy", medium: "Medium energy", high: "High energy" };

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plusDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Lowercase, without trailing punctuation, so "tomorrow," still reads as a date. */
const norm = (w: Word | undefined) => (w ? w.text.toLowerCase().replace(/[.,;:!?)]+$/, "") : "");
/** Space- and punctuation-insensitive form for #context matching ("CSC 263" ≈ "csc263"). */
const compact = (s: string) => s.toLowerCase().replace(/[\s\-_.,:;'"()[\]/&+]+/g, "");

function dayOfMonth(word: string): number | null {
  const m = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(word);
  return m && +m[1] >= 1 && +m[1] <= 31 ? +m[1] : null;
}

/** A calendar date this year, or next year once it has passed. Null for impossible dates (Feb 30). */
function upcoming(month: number, day: number, today: Date): Date | null {
  for (const year of [today.getFullYear(), today.getFullYear() + 1]) {
    const d = new Date(year, month, day);
    if (d.getMonth() !== month) return null;
    if (d >= today) return d;
  }
  return null;
}

/** "SAT", "SUN", "MAR.": a short weekday or month name typed in capitals, so an acronym. */
function isAcronym(w: Word | undefined): boolean {
  const letters = (w?.text ?? "").replace(/^!/, "").replace(/[.,;:!?)]+$/, "");
  return /^[A-Z]{3,5}$/.test(letters) && SHORT_NAMES.has(letters.toLowerCase());
}

type DateRead = {
  span: number;
  date: Date;
  /** A weekday or a month and day, which are also words: it counts only where a date belongs. */
  weak: boolean;
};

/**
 * A date expression starting at words[i]. `first` overrides the first word (for "!fri"), and
 * `explicit` (the "!" prefix) reads a capitalized short name as a date too.
 */
function readDateAt(words: Word[], i: number, today: Date, opts: { first?: string; explicit?: boolean } = {}): DateRead | null {
  const first = opts.first ?? norm(words[i]);
  const second = norm(words[i + 1]);
  const named = (k: number) => opts.explicit || !isAcronym(words[k]);
  if (first === "today") return { span: 1, date: today, weak: false };
  if (first === "tomorrow" || first === "tmr") return { span: 1, date: plusDays(today, 1), weak: false };
  // A weekday is the next one after today; "next week" is next Monday.
  const nextMonday = (8 - today.getDay()) % 7 || 7;
  const weekday = WEEKDAY.get(first);
  if (weekday !== undefined) return named(i) ? { span: 1, date: plusDays(today, (weekday - today.getDay() + 7) % 7 || 7), weak: true } : null;
  if (first === "next" && second === "week") return { span: 2, date: plusDays(today, nextMonday), weak: false };
  // "this fri" is the coming one, today included; "next fri" is next week's, as "next week" is.
  const named2 = WEEKDAY.get(second);
  if ((first === "this" || first === "next") && named2 !== undefined && named(i + 1)) {
    const days = first === "this" ? (named2 - today.getDay() + 7) % 7 : nextMonday + ((named2 + 6) % 7);
    return { span: 2, date: plusDays(today, days), weak: false };
  }
  if (first === "in" && /^\d{1,3}$/.test(second)) {
    const unit = norm(words[i + 2]);
    const days = unit === "day" || unit === "days" ? 1 : unit === "week" || unit === "weeks" ? 7 : 0;
    return days ? { span: 3, date: plusDays(today, +second * days), weak: false } : null;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(first);
  if (iso) {
    const d = new Date(+iso[1], +iso[2] - 1, +iso[3]);
    return d.getMonth() === +iso[2] - 1 ? { span: 1, date: d, weak: false } : null;
  }
  const [month, day] = MONTH.has(first) ? [named(i) ? MONTH.get(first) : undefined, dayOfMonth(second)] : [named(i + 1) ? MONTH.get(second) : undefined, dayOfMonth(first)];
  const date = month !== undefined && day ? upcoming(month, day, today) : null;
  return date ? { span: 2, date, weak: true } : null;
}

/** "15m", "90min", "2h", "1h30", "1h30m", "1.5h", "10 min", "2 hours" → minutes; null for anything else. Case-insensitive. */
export function readDuration(text: string): number | null {
  const word = text.trim().toLowerCase().replace(/\s+/g, "");
  const hm = /^(\d{1,2})h(\d{1,2})(?:m|min)?$/.exec(word);
  if (hm) return +hm[1] * 60 + +hm[2];
  const single = /^(\d+(?:\.\d+)?)(m|mins?|minutes?|h|hrs?|hours?)$/.exec(word);
  if (!single) return null;
  const min = Math.round(+single[1] * (single[2].startsWith("h") ? 60 : 1));
  return min > 0 && min <= 24 * 60 ? min : null;
}

/** An estimate starting at words[i]: "15m" (one word), or "10 min" (two, which are also words). */
function readDurationAt(words: Word[], i: number): { span: number; min: number; weak: boolean } | null {
  const w = norm(words[i]);
  const one = readDuration(w);
  if (one !== null) return { span: 1, min: one, weak: false };
  const unit = norm(words[i + 1]);
  const two = /^\d+(?:\.\d+)?$/.test(w) && UNIT.test(unit) ? readDuration(w + unit) : null;
  return two !== null ? { span: 2, min: two, weak: true } : null;
}

type Candidate = { id: number; kind: "course" | "project"; label: string; names: string[] };

/** Exact, then prefix, then fuzzy subsequence over course codes, course names and project names. */
function readContext(token: string, ctx: ParseContext): Candidate | null {
  const q = compact(token);
  if (!q) return null;
  const candidates: Candidate[] = [
    ...(ctx.courses ?? []).map((c) => ({ id: c.id, kind: "course" as const, label: c.code || c.name, names: [c.code, c.name].filter((n): n is string => !!n) })),
    ...(ctx.projects ?? []).map((p) => ({ id: p.id, kind: "project" as const, label: p.name, names: [p.name] })),
  ];
  let best: { c: Candidate; rank: number } | null = null;
  for (const c of candidates) {
    for (const name of c.names) {
      const n = compact(name);
      // Fuzzy matches must be mostly runs or word starts, not letters scattered across a long name.
      const fuzzy = q.length >= 3 ? fuzzyScore(q, name) : null;
      const rank =
        n === q ? 3000 : q.length >= 2 && n.startsWith(q) ? 2000 - n.length : fuzzy !== null && fuzzy >= q.length * 2 ? 1000 + fuzzy : -1;
      if (rank >= 0 && (!best || rank > best.rank)) best = { c, rank };
    }
  }
  return best?.c ?? null;
}

export function parseCapture(input: string, ctx: ParseContext = {}): ParseResult {
  const now = ctx.now ?? new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const ignored = new Set((ctx.ignore ?? []).map((s) => s.toLowerCase()));
  const words: Word[] = [...input.matchAll(/\S+/g)].map((m) => ({ text: m[0], start: m.index ?? 0 }));

  /**
   * What the words read as, left to right. A null token is words that stay in the title but sit
   * where tokens do: a token the user un-parsed, or an unmatched #word.
   */
  const reads: { first: number; span: number; token: ParsedToken | null; weak: boolean }[] = [];
  /**
   * Records words[i..i+span) as a token, or as kept words if the user un-parsed it, so none of its
   * words parses on its own ("by fri" clicked keeps "fri" too). Returns the words consumed.
   */
  const take = (i: number, span: number, kind: TokenKind, value: string | number, label: string, weak = false) => {
    const last = words[i + span - 1];
    const start = words[i].start;
    const end = last.start + last.text.replace(/[.,;:!?)]+$/, "").length; // trailing punctuation stays in the title
    const token = ignored.has(input.slice(start, end).toLowerCase()) ? null : { start, end, kind, value, label };
    reads.push({ first: i, span, token, weak });
    return span;
  };
  const takeDate = (i: number, span: number, kind: "date" | "deadline", date: Date, weak = false) =>
    take(i, span, kind, isoDay(date), dueLabel(isoDay(date), now)?.text ?? isoDay(date), weak);
  const takeDuration = (i: number, span: number, min: number, weak = false) => take(i, span, "duration", min, fmtDuration(min), weak);

  const readAt = (i: number): number => {
    const w = norm(words[i]);
    if (w.startsWith("!")) {
      const d = readDateAt(words, i, today, { first: w.slice(1), explicit: true });
      return d ? takeDate(i, d.span, "deadline", d.date) : 0;
    }
    // "due fri", "by Friday", "before oct 20" set the deadline and "on fri" the day. The word goes
    // only with a date after it, so "Sort by date" keeps its "by" and "Work on essay" its "on".
    if (w === "due" || w === "by" || w === "before") {
      const d = readDateAt(words, i + 1, today);
      return d ? takeDate(i, d.span + 1, "deadline", d.date) : 0;
    }
    // "on" also names a topic ("Essay on Sun Tzu", "Work on sat prep"), so a weekday or a month and
    // day after it counts mid-sentence only before a comma or a joining word ("on fri at 3pm",
    // "on monday about plans"); elsewhere it is weak and counts at the end, as a bare one does.
    if (w === "on") {
      const d = readDateAt(words, i + 1, today);
      if (!d) return 0;
      const joined = /[,;:]$/.test(words[i + d.span].text) || isJoining(words[i + d.span + 1]);
      return takeDate(i, d.span + 1, "date", d.date, d.weak && !joined);
    }
    // "for 30m", "for 10 min": the estimate takes its "for" along. Never a date: "Essay for Friday".
    if (w === "for") {
      const d = readDurationAt(words, i + 1);
      return d ? takeDuration(i, d.span + 1, d.min) : 0;
    }
    if (w.startsWith("#")) {
      const c = readContext(w.slice(1), ctx);
      if (c) return take(i, 1, c.kind, c.id, c.label);
      reads.push({ first: i, span: 1, token: null, weak: false });
      return 1;
    }
    if (/^p[1-5]$/.test(w)) return take(i, 1, "priority", +w[1], `P${w[1]}`);
    const energy = /^@(low|medium|high)$/.exec(w);
    if (energy) return take(i, 1, "energy", energy[1], ENERGY_LABEL[energy[1] as Energy]);
    const min = readDurationAt(words, i);
    if (min) return takeDuration(i, min.span, min.min, min.weak);
    const d = readDateAt(words, i, today);
    if (!d) return 0;
    // "about monday", "for Friday", "the sun": the date is the topic, and all its words stay.
    return TOPIC_WORDS.has(norm(words[i - 1])) ? d.span : takeDate(i, d.span, "date", d.date, d.weak);
  };
  for (let i = 0; i < words.length; ) i += readAt(i) || 1;

  // A weak read (a bare weekday, month and day, or "10 min") counts only in the run of tokens that
  // ends the text: "Read Sun Tzu" keeps "Sun", and "Read Sun Tzu sat 15m" is for Saturday.
  let tail = words.length;
  const found: ParsedToken[] = [];
  for (const r of [...reads].reverse()) {
    const ending = r.first + r.span === tail;
    if (ending) tail = r.first;
    if (r.token && (ending || !r.weak)) found.unshift(r.token);
  }

  // The last token of each kind wins; earlier ones go back into the title.
  const last = new Map<TokenKind, ParsedToken>();
  for (const t of found) last.set(t.kind, t);
  const tokens = found.filter((t) => last.get(t.kind) === t);

  const fields: ParsedFields = {};
  for (const t of tokens) {
    if (t.kind === "date") fields.scheduled_for = t.value as string;
    else if (t.kind === "deadline") fields.deadline = t.value as string;
    else if (t.kind === "duration") fields.estimate_min = t.value as number;
    else if (t.kind === "course") fields.course_id = t.value as number;
    else if (t.kind === "project") fields.project_id = t.value as number;
    else if (t.kind === "priority") fields.priority = t.value as number;
    else fields.energy = t.value as Energy;
  }

  let title = "";
  let cursor = 0;
  for (const t of tokens) {
    title += input.slice(cursor, t.start);
    cursor = t.end;
  }
  title = (title + input.slice(cursor))
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/^[\s,;:]+|[\s,;:]+$/g, "");

  return { title, tokens, fields };
}

/**
 * The course (its code, else its name) or project a new task is in, as the added toast names it
 * ("Added “Email TA” for tomorrow in CSC 263", lib/format addedSentence). The course wins.
 */
export function contextLabel(fields: { course_id?: number | null; project_id?: number | null }, ctx: Pick<ParseContext, "courses" | "projects">): string | null {
  const course = fields.course_id ? ctx.courses?.find((c) => c.id === fields.course_id) : undefined;
  if (course) return course.code ?? course.name;
  return (fields.project_id && ctx.projects?.find((p) => p.id === fields.project_id)?.name) || null;
}

// ---------- One day, from a date field ----------

export type ReadDateOptions = {
  now?: Date;
  /**
   * How a month and day without a year resolve. "nearest" (the default for fields) picks the
   * occurrence closest to today, so backfilled dates and plans both read naturally; "upcoming"
   * reads it as capture does: this year, or next year once it has passed.
   */
  year?: "nearest" | "upcoming";
};

const WEEKDAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
/** "fri", "frid" and "friday" all name Friday; at least three letters. */
const prefixIndex = (names: string[], word: string) => (word.length >= 3 ? names.findIndex((n) => n.startsWith(word)) : -1);

function exactDay(year: number, month: number, day: number): Date | null {
  const d = new Date(year, month, day);
  return d.getMonth() === month && d.getDate() === day ? d : null;
}

function nearestDay(month: number, day: number, today: Date): Date | null {
  const options = [-1, 0, 1]
    .map((dy) => exactDay(today.getFullYear() + dy, month, day))
    .filter((d): d is Date => d !== null);
  return options.sort((a, b) => Math.abs(+a - +today) - Math.abs(+b - +today))[0] ?? null;
}

/**
 * Reads one day from a date field (DateInput, property rows): "today", "tomorrow", "yesterday",
 * weekdays (the next one after today, as in capture), "next week" (next Monday), "in 3 days",
 * "in 2 weeks", "oct 19", "19 oct", "10/19", "10/19/27", "2026-10-19", and the formatted value
 * "Mon, Oct 12, 2027" so a field round-trips. Returns YYYY-MM-DD, null for empty text, or
 * undefined when the text is not a date.
 */
export function readDate(text: string, opts: ReadDateOptions = {}): string | null | undefined {
  const now = opts.now ?? new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monthDay = (month: number, day: number) =>
    opts.year === "upcoming" ? upcoming(month, day, today) : nearestDay(month, day, today);
  // "Mon, Oct 12, 2027" reads as "oct 12 2027": a leading weekday before a month name is dropped.
  const t = text
    .toLowerCase()
    .replace(/[,.]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[a-z]+ (?=[a-z]+ \d)/, (w) => (prefixIndex(WEEKDAY_NAMES, w.trim()) >= 0 ? "" : w));
  if (!t) return null;
  if (/^(?:today|tod|now)$/.test(t)) return isoDay(today);
  if (/^(?:tomorrow|tmr|tmrw|tom)$/.test(t)) return isoDay(plusDays(today, 1));
  if (t === "yesterday") return isoDay(plusDays(today, -1));
  if (t === "next week") return isoDay(plusDays(today, (8 - today.getDay()) % 7 || 7));

  let m = /^in (\d{1,3}) ?(d|days?|w|wks?|weeks?)$/.exec(t);
  if (m) return isoDay(plusDays(today, +m[1] * (m[2].startsWith("w") ? 7 : 1)));

  const weekday = /^[a-z]+$/.test(t) ? prefixIndex(WEEKDAY_NAMES, t) : -1;
  if (weekday >= 0) return isoDay(plusDays(today, (weekday - today.getDay() + 7) % 7 || 7));

  let d: Date | null = null;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t))) d = exactDay(+m[1], +m[2] - 1, +m[3]);
  else if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(t))) {
    const year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null;
    d = year ? exactDay(year, +m[1] - 1, +m[2]) : monthDay(+m[1] - 1, +m[2]);
  } else if ((m = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(t))) {
    const month = prefixIndex(MONTH_NAMES, m[1]);
    if (month >= 0) d = m[3] ? exactDay(+m[3], month, +m[2]) : monthDay(month, +m[2]);
  } else if ((m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?$/.exec(t))) {
    const month = prefixIndex(MONTH_NAMES, m[2]);
    if (month >= 0) d = m[3] ? exactDay(+m[3], month, +m[1]) : monthDay(month, +m[1]);
  }
  return d ? isoDay(d) : undefined;
}
