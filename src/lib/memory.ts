import { parseUtc } from "./format";
import { aboutUser, ALWAYS_LIMIT, alwaysIds } from "./memory-rules";
import { list } from "./repo";
import { addDays, isoDate } from "./time";
import type { Assessment, Course, Memory, MemoryType } from "./types";

/*
 * Long-term memory retrieval, keyword based. Two readers share one scoring:
 *
 * - contextMemories, the memory part of every turn's context. A budget rather than a top 12: the
 *   user's memories weighted Always (memory-rules) come on every turn; of the other slots a few are
 *   kept for their decisions, lessons, patterns and commitments; course facts (syllabus imports)
 *   fill the rest only when the message or the coming days touch them. A course fact is timely when
 *   the message names its course, asks about a day it mentions or shares an uncommon word with it,
 *   when it mentions a day in the next two weeks, or when its course has an assessment due within a
 *   week that it talks about. At most two per course unless the course is named, and one per policy
 *   every syllabus repeats (late work, regrades, missed work): the model needs the one that applies.
 * - retrieveMemories, the search_memory tool: everything that matches, best first.
 *
 * A memory's rank adds what it shares with the message (rare words count more than "week"), a named
 * course, a day asked about and a day coming up, to importance × recency. The match outweighs the
 * importance, so the specific 0.6 fact a message is about beats a 0.9 policy sharing one common word.
 */

export type RankedMemory = Memory & { rank: number };

/** Context slots after the Always memories. */
const RELEVANT_LIMIT = 12;
/** Of those, kept for the user's own memories of these types when there are some. */
const PERSONAL_RESERVED = 4;
const PERSONAL_TYPES = new Set<MemoryType>(["preference", "behavior_pattern", "decision", "lesson", "commitment"]);
/** Course facts per course in the context, and when the message names the course. */
const PER_COURSE = 2;
const PER_NAMED_COURSE = 6;
/** A dated fact is coming up within this many days; a course is busy while an assessment is due within DUE_DAYS. */
const SOON_DAYS = 14;
const DUE_DAYS = 7;
/**
 * How rare the words a message shares with a course fact must be, summed as idf, before the fact is
 * on topic: one word at most one memory in six has ("midterm"), or a few commoner ones.
 */
const TOPICAL = Math.log(6);
/** Word overlap (Jaccard) at which two courses' facts state the same policy. */
const SAME_POLICY = 0.3;

// ---------- Words ----------

const FUNCTION_WORDS = new Set(
  "a an the and or but if of to in on at for with is are was were be been i me my you your it this that what should do does how when why which who can could would will about from have has had not no yes".split(" "),
);
const STOP = new Set([
  ...FUNCTION_WORDS,
  ..."also any all just get got need want like make help please put there they them their then than into out over some more most very much".split(" "),
  // Time words and months: days are matched as days (askedDays, datesIn). As words they would tie
  // "Plan my day" to every "−10% per day" late policy.
  ..."day week weekend today tonight tomorrow morning afternoon evening night now right next last time".split(" "),
  ..."jan january feb february mar march apr april may jun june jul july aug august sep sept september oct october nov november dec december".split(" "),
]);

/** "CCT219H5 F", "CCT 219" and "cct219" all key as "cct219": subject and number, without the campus suffix. */
export function courseKey(code: string | null | undefined): string | null {
  const m = code?.toLowerCase().match(/^\s*([a-z]{2,4})[\s-]?(\d{3,4})/);
  return m ? m[1] + m[2] : null;
}

/** Course codes become their key. A spaced "cct 219" joins only for a subject the user takes, so "room 205" stays two words. */
function joinCodes(text: string, subjects: ReadonlySet<string>) {
  return text.replace(/\b([a-z]{2,4})([\s-]?)(\d{3,4})(?:[hy]\d)?(?![a-z0-9])/g, (all, subject: string, gap: string, num: string) =>
    !gap || subjects.has(subject) ? subject + num : all,
  );
}

/** Plural to singular, so "Mondays" meets "Monday" and "classes" meets "class". */
function stem(w: string) {
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (w.endsWith("sses")) return w.slice(0, -2);
  if (w.endsWith("ies") && w.length > 4) return w.slice(0, -3) + "y";
  if (w.endsWith("s") && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

function tokens(text: string, subjects: ReadonlySet<string>): string[] {
  const t = joinCodes(text.toLowerCase().replace(/\bmid[\s-]+term/g, "midterm"), subjects);
  return t.replace(/[^a-z0-9\s]/g, " ").split(/\s+/);
}

/** The words that match a message to a memory. */
function words(text: string, subjects: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const w of tokens(text, subjects)) {
    if (w.length <= 2 || /^\d+$/.test(w)) continue;
    const s = stem(w);
    if (!STOP.has(w) && !STOP.has(s)) out.add(s);
  }
  return out;
}

/** A student asks for a "schedule"; a syllabus says when the course meets. Applied to the message's words. */
const SYNONYMS: Record<string, string[]> = {
  schedule: ["meet", "lecture", "tutorial", "practical"],
  timetable: ["meet", "lecture", "tutorial", "practical"],
};

function withSynonyms(q: Set<string>): Set<string> {
  const out = new Set(q);
  for (const w of q) for (const s of SYNONYMS[w] ?? []) out.add(s);
  return out;
}

/** The words that tell two courses' facts apart: numbers and time words count ("−10% per day"), course codes don't. */
function gistOf(text: string, subjects: ReadonlySet<string>, codes: ReadonlySet<string | null>): Set<string> {
  const out = new Set<string>();
  for (const w of tokens(text, subjects)) if (w.length >= 2 && !FUNCTION_WORDS.has(w) && !codes.has(w)) out.add(stem(w));
  return out;
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both || 1);
}

// ---------- Days ----------

/** An inclusive run of days, counted from 1970 so comparisons ignore time zones and clock times. */
type Span = { from: number; to: number };
const DAY_MS = 86_400_000;
const dayNumber = (y: number, month: number, d: number) => Math.round(Date.UTC(y, month, d) / DAY_MS);
const dayOf = (d: Date) => dayNumber(d.getFullYear(), d.getMonth(), d.getDate());
const overlaps = (a: Span, b: Span) => a.from <= b.to && b.from <= a.to;
/** A stored SQLite stamp as a date; `fallback` when it is missing or unreadable. */
const stamp = (s: string | null | undefined, fallback: Date) => {
  const d = parseUtc(s);
  return isNaN(d.getTime()) ? fallback : d;
};

const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const ISO_DAY = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;
// "Oct 12", "Nov 4, 2026", "Oct 19–23". The day is not a clock time or a percentage ("May 15%").
const MONTH_DAY = new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d%:])(?:\\s*[–-]\\s*(\\d{1,2})(?![\\d%:]))?(?:,?\\s+(\\d{4}))?`, "gi");
const DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}\\b(?:,?\\s+(\\d{4}))?`, "gi");
const monthIndex = (name: string) => "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(name.slice(0, 3).toLowerCase()) / 3;

/** The days a text names. Without a year, the one nearest `ref`: a syllabus fact written in September means this October. */
function datesIn(text: string, ref: Date): Span[] {
  const r = dayOf(ref);
  const y = ref.getFullYear();
  const at = (month: number, d: number, year?: string) =>
    year ? dayNumber(+year, month, d) : [y - 1, y, y + 1].map((n) => dayNumber(n, month, d)).reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a));
  const out: Span[] = [];
  const day = (x: number) => out.push({ from: x, to: x });
  for (const m of text.matchAll(ISO_DAY)) day(dayNumber(+m[1], +m[2] - 1, +m[3]));
  for (const m of text.matchAll(MONTH_DAY)) {
    const from = at(monthIndex(m[1]), +m[2], m[4]);
    const to = m[3] ? from + +m[3] - +m[2] : from;
    // "Oct 19–23" is a run of days; a run longer than a week counts as its two ends.
    if (to > from && to - from <= 7) out.push({ from, to });
    else {
      day(from);
      if (to > from) day(to);
    }
  }
  for (const m of text.matchAll(DAY_MONTH)) day(at(monthIndex(m[2]), +m[1], m[3]));
  return out;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** The days a message asks about: dates it names, today, tomorrow, a weekday, this or next week, the weekend. */
function askedDays(text: string, now: Date): Span[] {
  const t = text.toLowerCase();
  const today = dayOf(now);
  const dow = now.getDay();
  const nextMonday = today + ((8 - dow) % 7 || 7);
  const out = datesIn(text, now);
  const day = (x: number) => out.push({ from: x, to: x });
  if (/\b(today|tonight|right now|this (morning|afternoon|evening)|my day)\b/.test(t)) day(today);
  if (/\btomorrow\b/.test(t)) day(today + 1);
  if (/\b(this|coming) week\b|\bweek ahead\b/.test(t)) out.push({ from: today, to: today + 6 });
  if (/\bnext week\b/.test(t)) out.push({ from: nextMonday, to: nextMonday + 6 });
  const weekend = /\b(next )?weekend\b/.exec(t);
  if (weekend) {
    // This weekend's Saturday (yesterday on a Sunday), a week later for "next weekend".
    const saturday = today + ((6 - dow) % 7) - (dow === 0 ? 7 : 0) + (weekend[1] ? 7 : 0);
    out.push({ from: Math.max(saturday, today), to: saturday + 1 });
  }
  for (const m of t.matchAll(/\b(next )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)s?\b/g)) {
    const target = WEEKDAYS.indexOf(m[2]);
    day(m[1] ? nextMonday + ((target + 6) % 7) : today + ((target - dow + 7) % 7));
  }
  return out;
}

// ---------- Courses ----------

type CourseRef = { id: number; key: string | null; name: Set<string> };

const subjectsOf = (courses: Course[]) => new Set(courses.map((c) => courseKey(c.code)?.replace(/\d+$/, "")).filter((s): s is string => !!s));

function courseRefs(courses: Course[], subjects: ReadonlySet<string>): CourseRef[] {
  const names = courses.map((c) => words(c.name, subjects));
  // A word two course names share ("studies", "DEM") doesn't tell them apart.
  const seen = new Map<string, number>();
  for (const n of names) for (const w of n) seen.set(w, (seen.get(w) ?? 0) + 1);
  return courses.map((c, i) => ({
    id: c.id,
    key: courseKey(c.code),
    name: new Set([...names[i]].filter((w) => seen.get(w) === 1 && !/^[ivx]+$/.test(w))),
  }));
}

/** Words that make two words of a course name mean the course: "the web development midterm". */
const SCHOOL_WORDS = new Set(
  "course class lecture tutorial practical lab midterm exam test quiz quizze assignment homework essay syllabus grade prof professor instructor".split(" "),
);

/**
 * Courses the words name: by code ("CCT 219", "cct219h5"), by every distinctive word of the name
 * ("media economics"), or by two of them beside a school word ("research methods midterm"). Two
 * name words alone are an everyday phrase: "design the user interface for ZamonPrep" is not CCT211.
 */
function namedIn(q: ReadonlySet<string>, refs: CourseRef[]): Set<number> {
  const school = [...q].some((w) => SCHOOL_WORDS.has(w));
  const out = new Set<number>();
  for (const c of refs) {
    let hits = 0;
    for (const w of c.name) if (q.has(w)) hits++;
    const byName = c.name.size > 0 && (hits === c.name.size || (school && hits >= 2));
    if ((c.key && q.has(c.key)) || byName) out.add(c.id);
  }
  return out;
}

/** The ids of the courses a text names, matched the way retrieval matches them. */
export function mentionedCourses(text: string): number[] {
  const courses = list<Course>("courses");
  const subjects = subjectsOf(courses);
  return [...namedIn(words(text, subjects), courseRefs(courses, subjects))];
}

// ---------- Scoring ----------

type Scored = {
  m: Memory;
  rank: number;
  personal: boolean;
  /** Its course is one the message names. */
  named: boolean;
  /** Matches the message: shares a word with it, belongs to a course it names, or mentions a day it asks about. */
  hit: boolean;
  /** A course fact with a reason to be in the context now (see the top of the file). */
  timely: boolean;
  /** States a policy two other courses' facts state too (late work, regrades), and names no day. */
  common: boolean;
  /** Content words without course codes, to compare policies across courses. */
  gist: Set<string>;
};

function scoreAll(query: string, now: Date): { scored: Scored[]; asks: boolean } {
  const memories = list<Memory>("memories", "1=1", [], "id ASC");
  const courses = list<Course>("courses", "1=1", [], "id ASC");
  const subjects = subjectsOf(courses);
  const refs = courseRefs(courses, subjects);
  const keys = new Set(refs.map((r) => r.key));
  const today = dayOf(now);

  const said = words(query, subjects);
  const q = withSynonyms(said);
  const asked = askedDays(query, now);
  // On the words as written: "schedule" brings "lecture" to the match, not a school word to the naming.
  const named = namedIn(said, refs);

  // Rarer words weigh more: "midterm" says more than "week".
  const sets = memories.map((m) => words(`${m.content} ${m.type.replace("_", " ")}`, subjects));
  const df = new Map<string, number>();
  for (const s of sets) for (const w of s) df.set(w, (df.get(w) ?? 0) + 1);
  const idf = (w: string) => Math.log((memories.length + 1) / ((df.get(w) ?? 0) + 0.5));
  const shared = (a: ReadonlySet<string> | undefined, b: ReadonlySet<string>) => {
    let sum = 0;
    if (a) for (const w of a) if (b.has(w)) sum += idf(w);
    return sum;
  };

  // What each course has due this week, so its facts about those (the midterm's format) come in.
  const due = new Map<number, Set<string>>();
  const until = `${isoDate(addDays(now, DUE_DAYS))}T23:59`;
  for (const a of list<Assessment>("assessments", "status = 'upcoming' AND due_at IS NOT NULL AND due_at >= ? AND due_at <= ?", [isoDate(now), until])) {
    const s = due.get(a.course_id) ?? new Set<string>();
    for (const w of words(`${a.kind} ${a.title}`, subjects)) s.add(w);
    due.set(a.course_id, s);
  }

  // A course fact close to facts of two other courses states a policy every syllabus has. One that
  // names a day ("Reading week has no class and Oct 12 has no session") is specific, whatever its wording.
  const dated = memories.map((m) => datesIn(m.content, stamp(m.created_at, now)));
  const gists = memories.map((m) => gistOf(m.content, subjects, keys));
  // Jaccard against every other course fact, counted through the words they share (an index per word)
  // so a few hundred facts stay a few milliseconds.
  const courseIdx = memories.flatMap((m, i) => (m.course_id != null ? [i] : []));
  const withWord = new Map<string, number[]>();
  for (const i of courseIdx)
    for (const w of gists[i]) {
      const has = withWord.get(w);
      if (has) has.push(i);
      else withWord.set(w, [i]);
    }
  const both = new Int32Array(memories.length);
  const common = new Set<number>();
  for (const i of courseIdx) {
    if (dated[i].length) continue;
    const met: number[] = [];
    for (const w of gists[i]) for (const j of withWord.get(w)!) if (both[j]++ === 0) met.push(j);
    const others = new Set<number>();
    for (const j of met) {
      if (memories[j].course_id !== memories[i].course_id && both[j] / (gists[i].size + gists[j].size - both[j]) >= SAME_POLICY) others.add(memories[j].course_id!);
      both[j] = 0;
    }
    if (others.size >= 2) common.add(i);
  }

  const scored = memories.map((m, i): Scored => {
    // In calendar days, so syllabi imported minutes apart tie instead of the newest winning.
    const age = Math.max(0, today - dayOf(stamp(m.last_confirmed, now)));
    const recency = Math.max(0.35, Math.pow(0.5, age / 90));
    const text = shared(q, sets[i]);
    const isNamed = m.course_id != null && named.has(m.course_id);
    const otherNamed = m.course_id != null && named.size > 0 && !isNamed;
    const days = dated[i];
    const dateHit = days.some((d) => asked.some((a) => overlaps(a, d)));
    const ahead = days.filter((d) => d.to >= today && d.from <= today + SOON_DAYS).map((d) => Math.max(0, d.from - today));
    const soon = ahead.length ? Math.min(...ahead) : null;
    const dueMatch = m.course_id != null ? shared(due.get(m.course_id), sets[i]) : 0;

    let rank =
      0.3 * Math.min(text, 8) +
      (isNamed ? 1.5 : 0) +
      (dateHit ? 1.5 : 0) +
      (soon != null ? 0.6 * (1 - soon / (SOON_DAYS + 1)) : 0) +
      0.2 * Math.min(dueMatch, 5) +
      m.importance * recency;
    // Boilerplate yields to specifics unless the message is about it ("late policy"), and another
    // course's facts yield to the course asked about.
    if (common.has(i) && text < TOPICAL) rank *= 0.7;
    if (otherNamed && !dateHit) rank *= 0.3;
    return {
      m,
      rank: Math.round(rank * 1000) / 1000,
      personal: aboutUser(m),
      named: isNamed,
      hit: text > 0 || isNamed || dateHit,
      timely: isNamed || dateHit || soon != null || dueMatch >= TOPICAL || (text >= TOPICAL && !otherNamed),
      common: common.has(i),
      gist: gists[i],
    };
  });
  return { scored, asks: q.size > 0 || asked.length > 0 };
}

/**
 * Best first, up to `limit`, among what `fits` allows, after `chosen`. An equal rank goes to the
 * course with fewer picks so far, so no one syllabus (the newest import, say) takes every tie.
 */
function pick(pool: Scored[], limit: number, chosen: Scored[] = [], fits: (s: Scored, chosen: Scored[]) => boolean = () => true): Scored[] {
  const out = [...chosen];
  const left = new Set(pool.filter((s) => !chosen.includes(s)));
  const count = (s: Scored) => out.filter((o) => o.m.course_id === s.m.course_id).length;
  while (out.length < limit) {
    let best: Scored | undefined;
    for (const s of left)
      if (fits(s, out) && (!best || s.rank > best.rank || (s.rank === best.rank && (count(s) - count(best) || s.m.id - best.m.id) < 0))) best = s;
    if (!best) break;
    out.push(best);
    left.delete(best);
  }
  return out;
}

const row = (s: Scored): RankedMemory => ({ ...s.m, rank: s.rank });

/** The memories for one turn's context: about the user on every turn, then what the message and the coming days touch. */
export function contextMemories(query: string, opts: { now?: Date } = {}): { always: RankedMemory[]; relevant: RankedMemory[] } {
  const { scored } = scoreAll(query, opts.now ?? new Date());
  // The same ones whatever the message (memory-rules), as the Memory page marks them; one past the
  // limit competes for the slots below like any memory about the user.
  const ids = alwaysIds(scored.map((s) => s.m));
  const always = pick(scored.filter((s) => ids.has(s.m.id)), ALWAYS_LIMIT);
  const pool = scored.filter((s) => !always.includes(s) && (s.personal || s.timely));
  const reserved = pick(
    pool.filter((s) => s.personal && PERSONAL_TYPES.has(s.m.type)),
    PERSONAL_RESERVED,
  );
  const relevant = pick(pool, RELEVANT_LIMIT, reserved, (s, chosen) => {
    if (s.m.course_id == null) return true;
    if (chosen.filter((c) => c.m.course_id === s.m.course_id).length >= (s.named ? PER_NAMED_COURSE : PER_COURSE)) return false;
    // One fact per policy every syllabus repeats, unless the message names this course.
    return !s.common || s.named || !chosen.some((c) => c.common && c.m.course_id !== s.m.course_id && jaccard(c.gist, s.gist) >= SAME_POLICY);
  });
  return { always: always.map(row), relevant: relevant.sort((a, b) => b.rank - a.rank).map(row) };
}

/**
 * search_memory: the memories that match the query, best first. With a type, the rest of that type
 * follows the matches; a query with no words to match returns the most important memories.
 */
export function retrieveMemories(query: string, limit = 12, opts: { type?: MemoryType; now?: Date } = {}): RankedMemory[] {
  const { scored, asks } = scoreAll(query, opts.now ?? new Date());
  const pool = scored.filter((s) => !opts.type || s.m.type === opts.type);
  const hits = pick(asks ? pool.filter((s) => s.hit) : pool, limit);
  const rest = asks && opts.type ? pick(pool.filter((s) => !s.hit), limit - hits.length) : [];
  return [...hits, ...rest].map(row);
}

