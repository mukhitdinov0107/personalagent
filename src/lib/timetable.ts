// A course's weekly meetings and its class dates, read from the course's schedule text ("Tue
// 15:00–17:00 (lecture LEC0101); Wed 09:00–10:00 (PRA0101) or Wed 10:00–11:00 (PRA0102)") and the
// syllabus block in its notes (the dated schedule lines, reading week, "tutorials start"), and the
// classes they make for the term; also the dated to-dos in those schedule lines. Pure and
// isomorphic: University shows a course's own meetings and its section choices with it, and
// lib/classes writes the classes as calendar events and the to-dos as tasks.

import { mondayOfDay, shiftDay } from "./day";
import { expandSeries } from "./ics";
import { words } from "./syllabus-match";

export type MeetingKind = "lecture" | "tutorial" | "practical" | "lab" | "seminar" | "class";

/** One weekly meeting of a course. */
export type Meeting = {
  /** The section code, upper case without spaces ("PRA0103"); null when the schedule names none. */
  section: string | null;
  kind: MeetingKind;
  /** Days of the week it meets, 0 = Sunday. */
  days: number[];
  /** "HH:MM", 24-hour. */
  start: string;
  end: string;
  /** The room the schedule gives for this meeting ("MN2260"), else null. */
  location: string | null;
};

/** UofT section prefixes and the meeting each stands for ("LEC0101", and "L0101" in older timetables). */
const SECTION_KIND: Record<string, MeetingKind> = { LEC: "lecture", TUT: "tutorial", PRA: "practical", LAB: "lab", SEM: "seminar" };
const SHORT_KIND: Record<string, MeetingKind> = { L: "lecture", T: "tutorial", P: "practical" };
// UofT codes upper case, as timetables and file names write them ("…_CCT260H5_F_PRA_0103.pdf",
// "LEC01", "T0101"), so "Lab 1" or "sem 2026" never reads as a section; and a code of any other
// shape after the word "Section" ("Section B01", "section 2"), as formatSchedule writes one.
const SECTION_RE =
  /(?<![A-Za-z0-9])(?:(LEC|TUT|PRA|LAB|SEM)(?:[\s_-]?(\d{4})|(\d{2,3}))(?!\d)|([LTP]\d{4})(?![A-Za-z0-9]))|\b(?:[Ss]ection|SECTION)\s+([A-Z]{1,2}|[A-Za-z]{0,4}\d[A-Za-z\d]{0,6})(?!\w)/g;
const CODE_RE = /^(?:[A-Z]{1,2}|[A-Z]{0,4}\d[A-Z\d]{0,6})$/;
const KIND_WORDS: [RegExp, MeetingKind][] = [
  [/\blec(?:ture)?s?\b/i, "lecture"],
  [/\b(?:tut(?:orial)?s?|recitations?)\b/i, "tutorial"],
  [/\bprac(?:tical)?s?\b/i, "practical"],
  [/\blab(?:oratory|oratories|s)?\b/i, "lab"],
  [/\bsem(?:inar)?s?\b/i, "seminar"],
];

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY_ABBR = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const RRULE_DAY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** The section codes in a text ("PRA_0103" in a file name, "LEC0101 TUT0102", "Section B01"), normalized. */
export function sectionCodes(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const m of (text ?? "").matchAll(SECTION_RE)) {
    const code = m[1] ? `${m[1]}${m[2] ?? m[3]}` : (m[4] ?? m[5]).toUpperCase();
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

/**
 * One section code as the schedule keeps it, whatever its shape: "TUT0102" for "TUT 0102",
 * "T0101", "B01" for "Section B01", "2" for "section 2". Null for text that isn't a code ("TBA").
 */
export function sectionCode(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  const bare = text.replace(/^sect?(?:ion)?\.?\s*/i, "").toUpperCase();
  return sectionCodes(text)[0] ?? (CODE_RE.test(bare) ? bare : null);
}

/** The codes a course's `section` holds, in its order ("PRA0102", "LEC0101 TUT0103", "B01 T0101"). */
export function chosenSections(section: string | null | undefined): string[] {
  const text = (section ?? "").replace(SECTION_RE, (m) => ` ${sectionCodes(m)[0] ?? ""} `);
  return [...new Set(text.split(/[\s,;/]+/).flatMap((w) => sectionCode(w) ?? []))];
}

/** The meeting a code stands for ("TUT0102" a tutorial, "P0101" a practical); undefined for a code that doesn't say. */
const kindOfCode = (code: string): MeetingKind | undefined => SECTION_KIND[code.slice(0, 3)] ?? (/^[LTP]\d{4}$/.test(code) ? SHORT_KIND[code[0]] : undefined);

// ---------- Reading a schedule ----------

type Span = { at: number; end: number };
type Day = Span & { days: number[] };
type Time = Span & { start: number; stop: number | null; bare: boolean };

/** A day word ("Mon", "Tues", "Thursdays", "Weds") as 0–6, or null. */
function dayOfWord(word: string): number | null {
  const w = word.toLowerCase().replace(/\.$/, "");
  const i = DAY_NAMES.findIndex((n) => n.startsWith(w.slice(0, 3)));
  if (i < 0) return null;
  const full = DAY_NAMES[i];
  return full.startsWith(w) || w === `${full}s` || w === "weds" ? i : null;
}

/** A weekday as written ("Tue", "Tuesday", "Thurs") as 0–6, Sunday 0; null for anything else. */
export const weekdayIndex = (word: string | null | undefined): number | null => (word?.trim() ? dayOfWord(word.trim()) : null);

/** "Wednesday" for 3. */
export const weekdayName = (day: number) => DAY_NAMES[day].charAt(0).toUpperCase() + DAY_NAMES[day].slice(1);

/** Day words and compact day runs ("MWF", "TTh", "M/W") in order, each a list of days. */
function findDays(text: string): Day[] {
  const out: Day[] = [];
  for (const m of text.matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?/gi)) {
    const d = dayOfWord(m[0]);
    if (d !== null) out.push({ at: m.index!, end: m.index! + m[0].length, days: [d] });
  }
  // Compact runs only right before a time, so a room like "MS 2158" never reads as days.
  for (const m of text.matchAll(/\b((?:Th|Tu|[MTWRF])(?:\/?(?:Th|Tu|[MTWRF])){1,4})(?=\s*\d)/g)) {
    const days = [...m[1].matchAll(/Th|Tu|[MTWRF]/g)].map((t) => ({ M: 1, T: 2, Tu: 2, W: 3, R: 4, Th: 4, F: 5 })[t[0]] as number);
    out.push({ at: m.index!, end: m.index! + m[0].length, days });
  }
  out.sort((a, b) => a.at - b.at);
  // Neighbours joined by "/", "&", "and" or a comma are one group ("Mon/Wed"); a dash is a range ("Mon–Fri").
  const groups: Day[] = [];
  for (const d of out) {
    const last = groups.at(-1);
    const between = last ? text.slice(last.end, d.at) : null;
    if (last && between !== null && /^\s*(?:[/&,+]|and)?\s*$/i.test(between)) groups[groups.length - 1] = { ...last, end: d.end, days: [...last.days, ...d.days] };
    else if (last && between !== null && /^\s*(?:-|–|—|to)\s*$/i.test(between) && last.days.length === 1 && d.days.length === 1) {
      const span: number[] = [];
      for (let k = last.days[0]; ; k = (k + 1) % 7) {
        span.push(k);
        if (k === d.days[0] || span.length > 7) break;
      }
      groups[groups.length - 1] = { ...last, end: d.end, days: span };
    } else groups.push({ ...d });
  }
  return groups.map((g) => ({ ...g, days: [...new Set(g.days)] }));
}

const AMPM = String.raw`(am|pm|a\.m\.|p\.m\.)?`;
const RANGE_RE = new RegExp(
  String.raw`(?<![\w:./-])(\d{1,2})(?:[:.](\d{2}))?\s*${AMPM}\s*(?:–|—|-|to|until)\s*(\d{1,2})(?:[:.](\d{2}))?\s*${AMPM}(?![\w:])`,
  "gi",
);
const SINGLE_RE = new RegExp(String.raw`(?<![\w:./-])(\d{1,2})(?:[:.](\d{2}))\s*${AMPM}(?![\w:])|(?<![\w:./-])(\d{1,2})\s*(am|pm|a\.m\.|p\.m\.)(?!\w)`, "gi");

const isPm = (ap: string | undefined) => !!ap && ap[0].toLowerCase() === "p";
const withHalf = (h: number, ap: string | undefined) => (ap ? (h % 12) + (isPm(ap) ? 12 : 0) : h);

/** An hour written as the 24-hour clock writes it: with a leading zero ("06:30", "00:00"). */
const zeroHour = (raw: string | undefined) => !!raw && raw.startsWith("0");

/**
 * A range's minutes after midnight. Hours without am/pm before 7 are afternoon ("6-9" is
 * 18:00–21:00), as classes are, except on the 24-hour clock: an hour with a leading zero
 * ("06:30–08:00", "00:00–00:30", as formatSchedule writes them) or past 12 ("5–17:00").
 */
function rangeMinutes(m: RegExpMatchArray): { start: number; stop: number } | null {
  const [h1, m1, ap1, h2, m2, ap2] = [Number(m[1]), Number(m[2] ?? 0), m[3], Number(m[4]), Number(m[5] ?? 0), m[6]];
  if (h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59) return null;
  const clock24 = zeroHour(m[1]) || zeroHour(m[4]) || h1 > 12 || h2 > 12;
  let e = withHalf(h2, ap2);
  let s: number;
  if (ap1) {
    s = withHalf(h1, ap1);
    // "6pm-9" ends at 21:00.
    if (!ap2 && !clock24 && e * 60 + m2 <= s * 60 + m1 && e + 12 <= 24) e += 12;
  } else if (ap2) {
    // "6-9pm" is 18:00–21:00; "11-1pm" starts at 11:00; "10-11:30am" is all morning.
    s = (h1 % 12) + (isPm(ap2) ? 12 : 0);
    if (s * 60 + m1 >= e * 60 + m2) s -= 12;
    if (s < 0) s += 12;
  } else {
    s = h1;
    if (!clock24 && s < 7) s += 12;
    if (!clock24 && e * 60 + m2 <= s * 60 + m1 && e + 12 <= 24) e += 12;
  }
  const start = s * 60 + m1;
  const stop = Math.min(e * 60 + m2, 24 * 60 - 1);
  return stop > start ? { start, stop } : null;
}

function findTimes(text: string, days: readonly Day[]): Time[] {
  const out: Time[] = [];
  for (const m of text.matchAll(RANGE_RE)) {
    const mins = rangeMinutes(m);
    if (!mins) continue;
    const bare = !m[2] && !m[5] && !m[3] && !m[6];
    // "9-12" is a time only right after a day ("Mon 9-12"), never "Weeks 1-5".
    if (bare && !days.some((d) => /^\s*$/.test(text.slice(d.end, m.index!)) && d.end <= m.index!)) continue;
    out.push({ at: m.index!, end: m.index! + m[0].length, start: mins.start, stop: mins.stop, bare });
  }
  for (const m of text.matchAll(SINGLE_RE)) {
    const at = m.index!;
    if (out.some((t) => at < t.end && at + m[0].length > t.at)) continue;
    const h = Number(m[1] ?? m[4]);
    const min = Number(m[2] ?? 0);
    const ap = m[3] ?? m[5];
    if (h > 23 || min > 59) continue;
    let hour = withHalf(h, ap);
    if (!ap && hour < 7 && !zeroHour(m[1])) hour += 12;
    out.push({ at, end: at + m[0].length, start: hour * 60 + min, stop: null, bare: false });
  }
  return out.sort((a, b) => a.at - b.at);
}

const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Where one item ends and the next begins between two times: the last top-level ; , "or" or "and". */
function boundary(text: string, from: number, to: number, depthAt: number[], marks: readonly number[]): number {
  let cut = -1;
  for (let i = from; i < to; i++) {
    if (depthAt[i] !== 0) continue;
    if (text[i] === ";" || text[i] === ",") cut = i + 1;
    else if (/^\s(?:or|and|&)\s/i.test(text.slice(i, i + 5))) cut = i + 1;
  }
  if (cut >= 0) return cut;
  // No separator ("Mon 10:00–11:00 Wed 12:00–13:00"): the next item starts at its own day or section.
  const next = marks.find((at) => at >= from && at < to);
  return next ?? to;
}

/** The first room-like part inside an item's parentheses ("MN2260", "IB 140", "Bahen 1170"): a part with a number that isn't a section, a time or a kind. */
function roomOf(item: string): string | null {
  for (const group of item.matchAll(/\(([^()]*)\)/g)) {
    for (const raw of group[1].split(",")) {
      const part = raw.trim();
      if (!/\d/.test(part) || sectionCodes(part).length || /\d{1,2}[:.]\d{2}|\d\s*(?:am|pm)\b/i.test(part)) continue;
      if (KIND_WORDS.some(([re]) => re.test(part)) || /\b(?:weeks?|hours?|hrs?|min(?:utes)?|from|until|starting)\b/i.test(part)) continue;
      if (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d/i.test(part)) continue;
      return part.replace(/\s+/g, " ");
    }
  }
  return null;
}

/**
 * The weekly meetings a schedule text names: each time range ("15:00–17:00", "6-9pm", "13:00")
 * with the days before it (or after it, or the item before it in the same ;-part), its section
 * code and its kind (from the code, else a word like "lecture"), and a room in its parentheses. A
 * time with no end lasts an hour. Text it can't read gives nothing, never a guess.
 */
export function parseSchedule(text: string | null | undefined): Meeting[] {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return [];
  const days = findDays(t);
  const times = findTimes(t, days);
  if (!times.length) return [];
  const depthAt: number[] = [];
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === ")" || t[i] === "]") depth = Math.max(0, depth - 1);
    depthAt.push(depth);
    if (t[i] === "(" || t[i] === "[") depth++;
  }
  const marks = [...days.map((d) => d.at), ...[...t.matchAll(SECTION_RE)].map((m) => m.index!)].sort((a, b) => a - b);
  const bounds = times.map((time, i) => ({
    from: i === 0 ? 0 : boundary(t, times[i - 1].end, time.at, depthAt, marks),
    to: i === times.length - 1 ? t.length : boundary(t, time.end, times[i + 1].at, depthAt, marks),
  }));

  const out: Meeting[] = [];
  let prev: { days: number[]; part: number } | null = null;
  times.forEach((time, i) => {
    const { from, to } = bounds[i];
    const part = (t.slice(0, from).match(/;/g) ?? []).length;
    const before = t.slice(from, time.at);
    const after = t.slice(time.end, to);
    const item = before + after;
    const own = days.filter((d) => d.at >= from && d.end <= time.at);
    const later = days.filter((d) => d.at >= time.end && d.end <= to);
    const dayList = own.at(-1)?.days ?? later[0]?.days ?? (prev && prev.part === part ? prev.days : null);
    if (!dayList?.length) return;
    prev = { days: dayList, part };
    const codes = [...sectionCodes(before).slice(-1), ...sectionCodes(after).slice(0, 1)];
    const section = codes[0] ?? null;
    const kind = (section && kindOfCode(section)) || KIND_WORDS.find(([re]) => re.test(item))?.[1] || "class";
    const end = time.stop ?? Math.min(time.start + 60, 24 * 60 - 1);
    const meeting: Meeting = { section, kind, days: [...dayList].sort((a, b) => a - b), start: hm(time.start), end: hm(end), location: roomOf(item) };
    if (!out.some((m) => sameMeeting(m, meeting))) out.push(meeting);
  });
  return out;
}

const sameMeeting = (a: Meeting, b: Meeting) =>
  a.section === b.section && a.kind === b.kind && a.start === b.start && a.end === b.end && a.days.join() === b.days.join();

/**
 * Meetings as the schedule text the importer stores and parseSchedule reads back:
 * "LEC0101 Tue 15:00–17:00 (lecture, IB 140); PRA0101 Wed 09:00–10:00 (practical, CC 2130)", and a
 * code that sectionCodes wouldn't read on its own after the word Section ("Section B01 Fri …").
 */
export function formatSchedule(meetings: readonly Meeting[]): string {
  const code = (s: string) => (sectionCodes(s)[0] === s ? s : `Section ${s}`);
  return meetings
    .map((m) => {
      const what = [m.kind === "class" ? null : m.kind, m.location].filter(Boolean).join(", ");
      return `${m.section ? `${code(m.section)} ` : ""}${m.days.map((d) => DAY_ABBR[d]).join("/")} ${m.start}–${m.end}${what ? ` (${what})` : ""}`;
    })
    .join("; ");
}

// ---------- Sections ----------

export type SectionChoice = { kind: MeetingKind; sections: { code: string; meetings: Meeting[] }[] };

/** The kinds a course offers more than one section of (four tutorials, two practicals): the student is in one of each. */
export function sectionChoices(meetings: readonly Meeting[]): SectionChoice[] {
  const byKind = new Map<MeetingKind, Map<string, Meeting[]>>();
  for (const m of meetings) {
    if (!m.section) continue;
    const sections = byKind.get(m.kind) ?? new Map<string, Meeting[]>();
    sections.set(m.section, [...(sections.get(m.section) ?? []), m]);
    byKind.set(m.kind, sections);
  }
  return [...byKind]
    .filter(([, sections]) => sections.size > 1)
    .map(([kind, sections]) => ({ kind, sections: [...sections].map(([code, ms]) => ({ code, meetings: ms })) }));
}

/**
 * The student's section of a kind: the first code `section` holds that the kind offers (a course
 * that names two practicals is in the first), else null until they choose.
 */
export function chosenSection(choice: SectionChoice, section: string | null | undefined): string | null {
  return chosenSections(section).find((code) => choice.sections.some((s) => s.code === code)) ?? null;
}

/**
 * The meetings the student goes to: every meeting, except that where the course offers several
 * sections of a kind only their one counts (`section` holds the chosen codes, "PRA0102" or
 * "LEC0101 TUT0103"; see chosenSection). A kind with no section chosen yet has none, and is `pending`.
 */
export function ownMeetings(meetings: readonly Meeting[], section: string | null | undefined): { meetings: Meeting[]; pending: SectionChoice[] } {
  const choices = sectionChoices(meetings);
  const picked = new Map(choices.map((c) => [c.kind, chosenSection(c, section)]));
  const pending = choices.filter((c) => !picked.get(c.kind));
  const own = meetings.filter((m) => {
    const choice = m.section ? choices.find((c) => c.kind === m.kind) : undefined;
    return !choice || picked.get(m.kind) === m.section;
  });
  return { meetings: own, pending };
}

/** `section` with `code` in place of the other sections of its kind in `meetings` ("PRA0101 TUT0102" + "PRA0102"). */
export function withSection(section: string | null | undefined, code: string, meetings: readonly Meeting[]): string {
  const wanted = sectionCode(code) ?? code.trim().toUpperCase();
  const choice = sectionChoices(meetings).find((c) => c.sections.some((s) => s.code === wanted));
  return [...chosenSections(section).filter((c) => c !== wanted && !choice?.sections.some((s) => s.code === c)), wanted].join(" ");
}

/** "Tue 15:00–17:00 lecture", with `section` "Wed 10:00–11:00 practical PRA0102", without `kind` "Wed 10:00–11:00". */
export function meetingLabel(m: Meeting, opts: { section?: boolean; kind?: boolean } = {}): string {
  return [
    `${m.days.map((d) => DAY_ABBR[d]).join("/")} ${m.start}–${m.end}`,
    m.kind === "class" || opts.kind === false ? null : m.kind,
    opts.section && m.section ? m.section : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * A course's schedule as the student lives it: their own meetings ("Tue 15:00–17:00 lecture, Wed
 * 10:00–11:00 practical"), never the other sections'. With `pending`, a kind still to choose is
 * named ("tutorial section not chosen: TUT0101, TUT0102"). The schedule text as it is when it has
 * no times to read; null when there is none.
 */
export function ownSchedule(course: { schedule: string | null; section?: string | null }, opts: { section?: boolean; pending?: boolean } = {}): string | null {
  const all = parseSchedule(course.schedule);
  if (!all.length) return course.schedule?.trim() || null;
  const { meetings, pending } = ownMeetings(all, course.section);
  const parts = meetings.map((m) => meetingLabel(m, opts));
  if (opts.pending) for (const c of pending) parts.push(`${c.kind} section not chosen: ${c.sections.map((s) => s.code).join(", ")}`);
  return parts.join(", ") || null;
}

/**
 * The instructor of the student's own section when the professor text lists one per section
 * ("Dr. Leon Lu (Mon 9-12); Benjamin Ginzberg (Tue 6-9pm); …" with PRA0103 on Tuesdays is
 * "Benjamin Ginzberg (Tue 6-9pm)"): the parts naming a chosen section or one of its meeting times.
 * The text as it is when no part does.
 */
export function ownProfessor(course: { professor: string | null; schedule: string | null; section?: string | null }): string | null {
  const text = course.professor?.trim() || null;
  const parts = text?.split(/\s*;\s*/) ?? [];
  if (parts.length < 2) return text;
  const all = parseSchedule(course.schedule);
  const choices = sectionChoices(all);
  const mine = ownMeetings(all, course.section).meetings.filter((m) => choices.some((c) => c.kind === m.kind));
  if (!mine.length) return text;
  const keep = parts.filter((p) => {
    if (sectionCodes(p).some((code) => mine.some((m) => m.section === code))) return true;
    return parseSchedule(p.match(/\(([^()]*)\)/)?.[1]).some((t) => mine.some((m) => m.start === t.start && t.days.some((d) => m.days.includes(d))));
  });
  return keep.length ? keep.join("; ") : text;
}

// ---------- Class dates from the syllabus notes ----------

/** Days without class, inclusive: for every meeting (`kinds` null) or only the kinds named. */
export type Skip = { from: string; to: string; kinds: MeetingKind[] | null };

export type ClassDates = {
  /** The Monday of the first week classes run and the last day they can ("YYYY-MM-DD"). */
  first: string;
  last: string;
  skips: Skip[];
  /** A kind that starts after the first week ("tutorials start" in week 2): the Monday of its first week. */
  starts: Partial<Record<MeetingKind, string>>;
  /** Days the dated schedule lines name, to spot a weekly session the list leaves out (a holiday). */
  listed: string[];
  /** Mondays of the weeks a "week of" line names. */
  weeks: string[];
};

const ISO_RE = /\d{4}-\d{2}-\d{2}/g;
const BLOCK_RE = /--- Syllabus[^\n]*---\n([\s\S]*?)--- end syllabus ---/g;
const MEETING_WORD = String.raw`(?:lectures?|tutorials?|labs?|practicals?|seminars?|class(?:es)?|sessions?|meetings?)`;
const MEETING_WORD_RE = new RegExp(MEETING_WORD, "gi");
// "no tutorials", "no in-person lecture", "no lectures or practicals" (as classDateLines writes
// two kinds), "no lecture, tutorial or lab", "no class or tutorial": the meetings it names are off.
const NO_KIND_RE = new RegExp(
  String.raw`\bno (?:in[- ]person )?(${MEETING_WORD}(?:\s*(?:,\s*(?:or\s+|and\s+)?|\/|&|\bor\b|\band\b)\s*${MEETING_WORD})*)\b`,
  "gi",
);
const NO_CLASS_RE = /\b(?:reading|study|fall|winter|spring|thanksgiving) (?:week|break)\b|\bholiday\b|\bthanksgiving\b|\b(?:university|campus) (?:is )?closed\b/i;
const WEEK_LONG_RE = /\b(?:reading|study|fall|winter|spring) (?:week|break)\b/i;
const CANCELLED_RE = /\b(?:(lectures?|tutorials?|labs?|practicals?|seminars?)\s+(?:is\s+|are\s+)?)?cancell?ed\b/i;
const STARTS_RE = /\b(lectures?|tutorials?|labs?|practicals?|seminars?)\s+(?:start|begin)s?\b|\bfirst (lecture|tutorial|lab|practical|seminar)\b/i;
const EXAM_ONLY_RE = /\bfinal exam(?:ination)?s?\b(?!\s+(?:review|prep))|\bexam(?:ination)? period\b/i;

const kindOfWord = (w: string): MeetingKind => KIND_WORDS.find(([re]) => re.test(w))?.[1] ?? "class";
const weekdayOf = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
};

/**
 * The term's class dates from the syllabus block in a course's notes: the "Class dates" lines the
 * importer writes (first and last class, days without class) and the dated "Schedule" lines
 * ("2026-10-28: Fall Reading Week — no class or tutorial", "Week 6 (week of 2026-10-19): Midterm",
 * "2026-09-16 (Class 2): …; tutorials start"). Without first and last class, the term runs from
 * the week of the first dated line to the week of the last (four lines at least; a line only about
 * the final exam doesn't count). Null when the notes give no dates.
 */
export function classDates(notes: string | null | undefined): ClassDates | null {
  const body = [...(notes ?? "").matchAll(BLOCK_RE)].at(-1)?.[1];
  if (!body) return null;
  let heading: "schedule" | "dates" | null = null;
  let first: string | null = null;
  let last: string | null = null;
  const spans: { from: string; to: string }[] = [];
  const skips: Skip[] = [];
  const starts: Partial<Record<MeetingKind, string>> = {};
  const listed: string[] = [];
  const weeks: string[] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) {
      heading = null;
      continue;
    }
    if (/^schedule:$/i.test(line)) heading = "schedule";
    else if (/^class dates:$/i.test(line)) heading = "dates";
    else if (/^[A-Z][\w ]*:$/.test(line)) heading = null;
    if (!heading || !/^[•*-]\s/.test(line)) continue;
    const text = line.replace(/^[•*-]\s*/, "");
    const firstClass = /\bfirst class (\d{4}-\d{2}-\d{2})/i.exec(text)?.[1];
    const lastClass = /\blast class (\d{4}-\d{2}-\d{2})/i.exec(text)?.[1];
    if (firstClass || lastClass) {
      first = firstClass ?? first;
      last = lastClass ?? last;
      continue;
    }
    const colon = text.indexOf(": ");
    const when = colon > 0 ? text.slice(0, colon) : "";
    // The topic, without its readings ("— read: …"), which may say anything.
    const topic = (colon > 0 ? text.slice(colon + 2) : text).replace(/\s+[—–]\s+read:[\s\S]*$/i, "");
    const dates = when.match(ISO_RE) ?? [];
    if (!dates.length) continue;
    const weekOf = /\bweek of\b/i.test(when);
    let from: string = dates[0]!;
    let to: string = dates[1] ?? from;
    if (to < from) [from, to] = [to, from];
    if (weekOf && dates.length === 1) {
      from = mondayOfDay(from);
      to = shiftDay(from, 6);
    }
    // The term and its weekly sessions come from the Schedule lines; a Class dates line is a day off or a late start.
    if (heading === "schedule") {
      if (weekOf && dates.length === 1) weeks.push(from);
      else if (dates.length === 1) listed.push(from);
      if (!EXAM_ONLY_RE.test(topic)) spans.push({ from, to });
    }

    // Days without class: the whole week for a reading week, else the day (or range) the line names.
    // A Class dates line names its meetings itself; its reason ("(Thanksgiving)") never adds to them.
    const said = heading === "dates" ? topic.replace(/\s*\([^()]*\)\s*$/, "") : topic;
    const weekLong = WEEK_LONG_RE.test(topic) && dates.length === 1 && !weekOf;
    const [skipFrom, skipTo] = weekLong ? [mondayOfDay(from), shiftDay(mondayOfDay(from), 6)] : [from, to];
    const cancelled = CANCELLED_RE.exec(said);
    const off = [...said.matchAll(NO_KIND_RE)].flatMap((m) => m[1].match(MEETING_WORD_RE) ?? []).map(kindOfWord);
    if (cancelled?.[1]) off.push(kindOfWord(cancelled[1]));
    if (NO_CLASS_RE.test(said) || off.includes("class") || (cancelled && !cancelled[1])) skips.push({ from: skipFrom, to: skipTo, kinds: null });
    else if (off.length) skips.push({ from: skipFrom, to: skipTo, kinds: [...new Set(off)] });

    const start = STARTS_RE.exec(topic);
    if (start) {
      const kind = kindOfWord(start[1] ?? start[2]);
      const monday = mondayOfDay(from);
      if (!starts[kind] || monday < starts[kind]!) starts[kind] = monday;
    }
  }
  if (!first || !last) {
    if (spans.length < 4) return null;
    first ??= mondayOfDay(spans.reduce((a, s) => (s.from < a ? s.from : a), spans[0].from));
    last ??= shiftDay(mondayOfDay(spans.reduce((a, s) => (s.to > a ? s.to : a), spans[0].to)), 6);
  }
  if (last < first) return null;
  return { first, last, skips, starts, listed, weeks };
}

/**
 * Lines for the syllabus notes block that classDates reads back: the first and last class, the
 * days without class, and the kinds that start late. Empty when there is nothing to say.
 */
export function classDateLines(d: {
  first: string | null;
  last: string | null;
  noClass: readonly { from: string; to: string | null; kinds: readonly MeetingKind[] | null; reason: string | null }[];
  starts: Partial<Record<MeetingKind, string>>;
}): string[] {
  const lines: string[] = [];
  if (d.first && d.last) lines.push(`• First class ${d.first}, last class ${d.last}`);
  for (const n of d.noClass) {
    const when = n.to && n.to !== n.from ? `${n.from} to ${n.to}` : n.from;
    const what = n.kinds?.length ? `no ${n.kinds.map((k) => (k === "class" ? "class" : `${k}s`)).join(" or ")}` : "no class";
    lines.push(`• ${when}: ${what}${n.reason ? ` (${n.reason})` : ""}`);
  }
  for (const [kind, day] of Object.entries(d.starts)) lines.push(`• ${day}: ${kind}s start`);
  return lines;
}

// ---------- The classes a term makes ----------

export type ClassOccurrence = {
  /** Stable within the course: the section (or kind) and the local start, so a rewrite updates the same row. */
  key: string;
  meeting: Meeting;
  start: string; // local "YYYY-MM-DDTHH:MM"
  end: string;
};

const skipped = (skips: readonly Skip[], day: string, kind: MeetingKind) =>
  skips.some((s) => s.from <= day && day <= s.to && (!s.kinds || s.kinds.includes(kind)));

/**
 * Days a dated weekly schedule leaves out: when the syllabus lists (nearly) every week's session
 * on one of the course's days ("2026-10-05: Session 4", then "2026-10-19: Session 5"), a week it
 * skips on that day has no session (Thanksgiving Monday). Needs four listed weeks and three in four
 * weeks listed; weeks named "week of" or already without class don't count either way.
 */
function unlistedSessions(dates: ClassDates, meetingDays: ReadonlySet<number>): Set<string> {
  const out = new Set<string>();
  for (const day of meetingDays) {
    const on = dates.listed.filter((d) => weekdayOf(d) === day);
    if (on.length < 4) continue;
    const listedWeeks = new Set(on.map(mondayOfDay));
    const considered: string[] = [];
    for (let monday = mondayOfDay(dates.first); monday <= dates.last; monday = shiftDay(monday, 7)) {
      const date = shiftDay(monday, (day + 6) % 7);
      if (date < dates.first || date > dates.last || dates.weeks.includes(monday) || skipped(dates.skips, date, "class")) continue;
      considered.push(monday);
    }
    const hits = considered.filter((m) => listedWeeks.has(m)).length;
    if (considered.length < 4 || hits / considered.length < 0.75) continue;
    for (const monday of considered) if (!listedWeeks.has(monday)) out.add(shiftDay(monday, (day + 6) % 7));
  }
  return out;
}

/**
 * Every class the meetings make in the term: weekly from the term's first week (or the week a kind
 * starts) through its last day, leaving out days without class, a weekly session the dated
 * schedule skips, and (with `taken`) times the calendar already has a class of this course at.
 * Expanded as a weekly series (lib/ics expandSeries), on the wall clock.
 */
export function classOccurrences(
  meetings: readonly Meeting[],
  dates: ClassDates,
  taken: readonly { start_at: string; end_at: string | null }[] = [],
): ClassOccurrence[] {
  const unlisted = unlistedSessions(dates, new Set(meetings.flatMap((m) => m.days)));
  const out: ClassOccurrence[] = [];
  for (const m of meetings) {
    if (!m.days.length) continue;
    const from = dates.starts[m.kind] && dates.starts[m.kind]! > dates.first ? dates.starts[m.kind]! : dates.first;
    let day = from;
    while (!m.days.includes(weekdayOf(day)) && day <= dates.last) day = shiftDay(day, 1);
    if (day > dates.last) continue;
    const [y, mo, d] = day.split("-").map(Number);
    const [ly, lm, ld] = dates.last.split("-").map(Number);
    const series = expandSeries(
      {
        start: `${day}T${m.start}`,
        end: `${day}T${m.end}`,
        rrule: `FREQ=WEEKLY;BYDAY=${m.days.map((x) => RRULE_DAY[x]).join(",")};UNTIL=${dates.last.replace(/-/g, "")}T235900`,
      },
      new Date(y, mo - 1, d),
      new Date(ly, lm - 1, ld + 1),
    );
    for (const o of series) {
      const date = o.start.slice(0, 10);
      if (!o.end || skipped(dates.skips, date, m.kind) || unlisted.has(date)) continue;
      if (taken.some((e) => e.start_at.length > 10 && e.start_at < o.end! && (e.end_at ?? e.start_at) > o.start)) continue;
      out.push({ key: `${m.section ?? m.kind}@${o.start}`, meeting: m, start: o.start, end: o.end });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

/**
 * Where a meeting is: its own room, else the course's location for its kind ("Lecture: IB 140;
 * Practicals: CC 2130"), else the course's location without its asides ("IB 245 (In Person);
 * check ACORN" is IB 245).
 */
export function meetingLocation(m: Meeting, courseLocation: string | null | undefined): string | null {
  if (m.location) return m.location;
  const loc = courseLocation?.trim();
  if (!loc) return null;
  const bare = (s: string) => s.replace(/\s*\(.*$/, "").trim() || null;
  // Labelled by kind: only this kind's place, never another kind's room.
  const byKind = loc
    .split(";")
    .map((p) => /^\s*([^:]+):\s*(.+)$/.exec(p))
    .filter((x): x is RegExpExecArray => !!x && KIND_WORDS.some(([re]) => re.test(x[1])));
  if (byKind.length) {
    const hit = byKind.find((x) => kindOfWord(x[1]) === m.kind);
    return hit ? bare(hit[2]) : null;
  }
  return bare(loc.split(";")[0].replace(/^\s*[^:]+:\s*(?=\S)/, ""));
}

// ---------- Dated to-dos in the syllabus notes ----------

export type NotesTodo = { title: string; date: string; time: string | null };

const TODO_RE = /^(?:please\s+)?(?:complete|fill (?:in|out)|sign up|register|submit|book)\b/i;
const BY_RE = /\s+(?:before|by|no later than)\s+(.+)$/i;
const GRADED_RE = /\b(?:quiz(?:zes)?|tests?|exams?|midterms?|assignments?|essays?|proposals?|projects?|labs?|reports?|presentations?|papers?)\b/i;
const MONTHS_SHORT = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "12:00" for "noon", "17:00" for "5 pm", "23:59" for "midnight"; null when the text gives no time. */
function clockIn(text: string): string | null {
  if (/\bnoon\b/i.test(text)) return "12:00";
  if (/\bmidnight\b/i.test(text)) return "23:59";
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i.exec(text) ?? /\b(\d{1,2}):(\d{2})\b/.exec(text);
  if (!m) return null;
  const h = withHalf(Number(m[1]), m[3]);
  const min = Number(m[2] ?? 0);
  return h < 24 && min < 60 ? hm(h * 60 + min) : null;
}

/**
 * Dated to-dos in the schedule lines of a course's syllabus notes that aren't graded items: a
 * clause that starts with something to do (complete, fill out, sign up, register, submit) and says
 * by when, as in "complete class SurveyMonkey survey before noon Oct 14". Its day is the one the
 * clause names, in the line's year, else the line's own; "noon" is 12:00. For syllabi imported
 * before the importer read to-dos (lib/syllabus does now).
 */
export function notesTodos(notes: string | null | undefined): NotesTodo[] {
  const body = [...(notes ?? "").matchAll(BLOCK_RE)].at(-1)?.[1];
  if (!body) return [];
  const out: NotesTodo[] = [];
  let inSchedule = false;
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (/^schedule:$/i.test(line)) inSchedule = true;
    else if (!line || /^[A-Z][\w ]*:$/.test(line)) inSchedule = false;
    if (!inSchedule || !/^[•*-]\s/.test(line)) continue;
    const text = line.replace(/^[•*-]\s*/, "");
    const colon = text.indexOf(": ");
    const lineDay = colon > 0 ? text.slice(0, colon).match(ISO_RE)?.[0] : undefined;
    if (!lineDay) continue;
    const topic = text.slice(colon + 2).replace(/\s+[—–]\s+read:[\s\S]*$/i, "");
    for (const clause of topic.split(/\s*;\s*/)) {
      const by = BY_RE.exec(clause.trim());
      const what = by ? clause.trim().slice(0, by.index).trim() : "";
      if (!by || !TODO_RE.test(what) || GRADED_RE.test(what)) continue;
      const named = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i.exec(by[1]);
      const date = named
        ? `${lineDay.slice(0, 4)}-${String(MONTHS_SHORT.indexOf(named[1].toLowerCase()) + 1).padStart(2, "0")}-${named[2].padStart(2, "0")}`
        : lineDay;
      out.push({ title: what.charAt(0).toUpperCase() + what.slice(1), date, time: clockIn(by[1]) });
    }
  }
  return out;
}

/** Two to-dos for one day that say the same thing ("Complete the class survey", "complete class survey"). */
export function sameTodo(a: { title: string; day: string | null }, b: { title: string; day: string | null }): boolean {
  if (a.day !== b.day) return false;
  const wa = new Set(words(a.title));
  const wb = new Set(words(b.title));
  const shared = [...wa].filter((w) => wb.has(w)).length;
  return shared > 0 && shared / Math.min(wa.size, wb.size) >= 0.6;
}

/** "CCT211" for "CCT211H5 F", "CSC 263" for "CSC 263", else the course's name: how a class title names its course. */
export function classLabel(course: { code: string | null; name: string }): string {
  return /^\s*[A-Za-z]{2,4}\s?\d{2,4}/.exec(course.code ?? "")?.[0].trim() || course.code?.trim() || course.name;
}

