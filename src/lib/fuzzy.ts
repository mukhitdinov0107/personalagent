// In-house fuzzy matcher for the command palette (docs/DESIGN.md §3.5). Isomorphic, no dependencies.
// Each query word must match the label or a keyword. Matches at word starts and consecutive runs
// score higher, a synonym can stand in for a word (scored as that word, a little lower), and recent
// use adds a boost.
//
// Short words (one or two letters) may match as any subsequence ("gt" finds "Go to Tasks"). From
// three letters on, scattered letters are noise ("cal" in "YouTube channel" or "Check goal
// alignment"), so a word must match one of these ways:
//   - runs that each start a word, the first at least two letters long: "cal" → "Calendar",
//     "csc263" → "CSC 263", "linalg" → "Linear Algebra", "logw" → "Log workout";
//   - initials, every letter starting a word: "pmd" → "Plan my day";
//   - from four letters, one unbroken run inside a word: "table" → "hashtable".

/** Words that mean the same thing to someone typing a command. Typing any of them finds the others. */
const SYNONYMS: readonly (readonly string[])[] = [
  ["complete", "done", "finish"],
  ["delete", "remove", "trash"],
  ["not today", "defer", "postpone", "later"],
  ["new", "add", "create"],
  ["assistant", "ai", "ask", "chat"],
  ["inbox", "notifications", "nudges"],
  ["review", "analytics", "stats"],
  ["settings", "preferences"],
  ["focus", "timer", "pomodoro"],
  ["calendar", "events"],
  ["university", "courses", "school"],
  ["log workout", "gym", "exercise", "training"],
  ["weigh-in", "weight"],
  ["log meals", "nutrition", "food"],
  ["memory", "remember"],
];

const BOUNDARY = 8;
const CHAR = 1;
const CONSECUTIVE = 4;
const GAP = 2;
const SYNONYM_WEIGHT = 0.8;
const KEYWORD_WEIGHT = 0.9;
const RECENCY_MAX = 6;
const RECENCY_DAYS = 7;

const isAlnum = (c: string) => /[a-z0-9]/i.test(c) || c > "\u007f";
const isUpper = (c: string) => c !== c.toLowerCase();

function isBoundary(text: string, j: number): boolean {
  if (j === 0) return true;
  const prev = text[j - 1];
  const cur = text[j];
  if (!isAlnum(prev)) return true;
  if (isUpper(cur) && !isUpper(prev)) return true; // camelCase
  return /\d/.test(cur) !== /\d/.test(prev); // CSC263
}

/** From this many letters a word can't match as scattered letters. */
const STRICT_FROM = 3;
/** From this many letters a word may match as one run inside a word. */
const INSIDE_FROM = 4;

/**
 * How a word may align: "loose" (any subsequence), "runs" (runs that each start a word, the first
 * two letters or longer), "initials" (every letter starts a word) or "run" (one unbroken run anywhere).
 */
type Align = "loose" | "runs" | "initials" | "run";

/** Best alignment of `word` in `text` under `mode`, or null. Dynamic programming over positions. */
function align(word: string, text: string, mode: Align): number | null {
  const t = text.toLowerCase();
  const n = t.length;
  const m = word.length;
  if (!m) return 0;
  if (m > n) return null;
  const anchored = mode === "runs" || mode === "initials";
  let prev = new Array<number>(n).fill(-Infinity);
  for (let j = 0; j < n; j++) {
    if (t[j] !== word[0] || (anchored && !isBoundary(text, j))) continue;
    prev[j] = (isBoundary(text, j) ? BOUNDARY : CHAR) - j * 0.05;
  }
  for (let i = 1; i < m; i++) {
    const cur = new Array<number>(n).fill(-Infinity);
    let before = -Infinity; // best score with the previous letter at least two positions back
    for (let j = i; j < n; j++) {
      if (j >= 2) before = Math.max(before, prev[j - 2]);
      if (t[j] !== word[i]) continue;
      const boundary = isBoundary(text, j);
      if (mode === "initials" && !boundary) continue;
      // Continue the run (initials only through a boundary), or jump a gap: anywhere when loose,
      // to a word start for initials and for runs after their first two letters.
      const stepOk = mode !== "initials" || boundary;
      const gapOk = mode === "loose" || mode === "initials" || (mode === "runs" && boundary && i >= 2);
      const best = Math.max(stepOk ? prev[j - 1] + CONSECUTIVE : -Infinity, gapOk ? before - GAP : -Infinity);
      if (best > -Infinity) cur[j] = best + (boundary ? BOUNDARY : CHAR);
    }
    prev = cur;
  }
  const best = Math.max(...prev);
  return best > -Infinity ? best : null;
}

/** Best score for `word` in `text`, or null. Short words match loosely; longer ones per the header. */
function wordScore(word: string, text: string): number | null {
  if (word.length < STRICT_FROM) return align(word, text, "loose");
  const scores = [align(word, text, "runs"), align(word, text, "initials")];
  if (word.length >= INSIDE_FROM) scores.push(align(word, text, "run"));
  const found = scores.filter((s): s is number => s !== null);
  return found.length ? Math.max(...found) : null;
}

function alternatives(word: string): string[] {
  if (word.length < 2) return [];
  return SYNONYMS.filter((group) => group.some((w) => w === word || (word.length >= 3 && w.startsWith(word)))).flatMap((group) =>
    group.filter((w) => w !== word),
  );
}

const selfScores = new Map<string, number>();

/** A word aligned against itself: its best natural score, the scale its other matches are read on. */
function selfScore(word: string): number {
  let s = selfScores.get(word);
  if (s === undefined) {
    s = wordScore(word, word) ?? 1;
    selfScores.set(word, s);
  }
  return s;
}

/**
 * A synonym stands in for the typed word, so it scores on the typed word's scale, never its own:
 * how well the synonym matched (against its own best), times the typed word's best, times
 * SYNONYM_WEIGHT. "gym" finding "Log workout" counts as a three-letter match, not an eleven-letter
 * one, and a literal match at a word start always ranks above it.
 */
function synonymScore(word: string, alt: string, text: string): number | null {
  const s = wordScore(alt, text);
  return s === null ? null : Math.min(1, s / selfScore(alt)) * selfScore(word) * SYNONYM_WEIGHT;
}

/**
 * Scores `query` against a label and optional keywords (project names, course codes). Null means
 * no match. Every query word must match somewhere; keywords and synonyms count a little less.
 */
export function fuzzyScore(query: string, label: string, keywords: readonly (string | null | undefined)[] = []): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const fields = [label, ...keywords.filter((k): k is string => !!k)];
  let total = 0;
  for (const word of q.split(/\s+/)) {
    const alts = alternatives(word);
    let best = -Infinity;
    for (let i = 0; i < fields.length; i++) {
      const weight = i === 0 ? 1 : KEYWORD_WEIGHT;
      best = Math.max(best, (wordScore(word, fields[i]) ?? -Infinity) * weight);
      for (const alt of alts) best = Math.max(best, (synonymScore(word, alt, fields[i]) ?? -Infinity) * weight);
    }
    if (best === -Infinity) return null;
    total += best;
  }
  // The label itself spelling out what was typed: literal by construction, never a synonym.
  const l = label.toLowerCase();
  if (l === q) total += 20;
  else if (l.startsWith(q)) total += 10;
  return total - label.length * 0.02;
}

/** A label of at most this many words, or the query's words plus SHORT_EXTRA_WORDS, is short. */
const SHORT_WORDS = 8;
const SHORT_EXTRA_WORDS = 3;
/** In a long label, at most this many words between two typed words that land there. */
const LONG_GAP = 1;
const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * Whether the query names the row rather than brushing past it. One word always does: it is a
 * search. Several words do when each starts a word of the label or of a keyword (a project, a
 * course, a place's other name), literally or as a synonym:
 *   - a keyword takes its words in any order: "project zamonprep", "csc263 problem" (a task in
 *     CSC 263), "calendar events";
 *   - a short label too (at most eight words, or three more than the query): "plan day" names
 *     "Plan my day", "review week" names "Weekly review", "focus pricing" names "Start focus on
 *     “Write the pricing experiment”";
 *   - a long label only in the order typed, at most one word apart: "the next trip" names a
 *     300-character essay task, while "plan trip" only brushes past it ("a plan for the next
 *     trip"). In the palette that text is a new task, not a search.
 */
export function isStrongMatch(query: string, label: string, keywords: readonly (string | null | undefined)[] = []): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return true;
  const inKeyword = (w: string) => keywords.some((k) => !!k && spans(w, prepare(k)).length > 0);
  const rest = words.filter((w) => !inKeyword(w));
  if (!rest.length) return true;
  const text = prepare(label);
  const found: [number, number][][] = [];
  for (const w of rest) {
    const s = spans(w, text);
    if (!s.length) return false;
    found.push(s);
  }
  if (rest.length === 1 || text.starts.length <= Math.max(SHORT_WORDS, words.length + SHORT_EXTRA_WORDS)) return true;
  // Long: each word starts after the last one ends, with at most LONG_GAP words between.
  let ends = found[0].map(([, last]) => last);
  for (const next of found.slice(1)) {
    ends = next.filter(([first]) => ends.some((e) => first > e && first - e - 1 <= LONG_GAP)).map(([, last]) => last);
    if (!ends.length) return false;
  }
  return true;
}

/** A text read for isStrongMatch: lowercased unit for unit, which units are letters or digits, and where words start. */
type Prepared = { t: string; word: boolean[]; starts: number[] };
const prepared = new Map<string, Prepared>();

/** Letters and digits only, so "—" and "“" in a title are not words. Cached: titles repeat at every keystroke. */
function prepare(text: string): Prepared {
  let p = prepared.get(text);
  if (p) return p;
  const t = text.split("").map((c) => (c.toLowerCase().length === 1 ? c.toLowerCase() : c)).join("");
  const word = text.split("").map((c) => WORD_CHAR.test(c));
  const starts: number[] = [];
  for (let j = 0; j < text.length; j++) if (word[j] && (j === 0 || !word[j - 1] || isBoundary(text, j))) starts.push(j);
  p = { t, word, starts };
  if (prepared.size >= 2000) prepared.clear();
  prepared.set(text, p);
  return p;
}

/**
 * The words of a text, as [first, last] indexes into its starts, that `word` or a synonym covers
 * when it starts a word: letter for letter, spaces and punctuation aside ("csc263" in "CSC 263",
 * "plan" in "planning"), or as initials ("ps" in "Problem set 3").
 */
function spans(word: string, { t, word: isWord, starts }: Prepared): [number, number][] {
  const out: [number, number][] = [];
  for (const form of [word, ...alternatives(word)]) {
    const letters = form.split("").filter((c) => WORD_CHAR.test(c));
    if (!letters.length) continue;
    starts.forEach((s, first) => {
      let j = s;
      for (const c of letters) {
        while (j < t.length && !isWord[j]) j++;
        if (t[j] !== c) return;
        j++;
      }
      let last = first;
      while (last + 1 < starts.length && starts[last + 1] < j) last++;
      out.push([first, last]);
    });
  }
  if (word.length >= 2 && /^\p{L}+$/u.test(word)) {
    for (let first = 0; first + word.length <= starts.length; first++) {
      if (word.split("").every((c, k) => t[starts[first + k]] === c)) out.push([first, first + word.length - 1]);
    }
  }
  return out;
}

export type FuzzyOptions<T> = {
  text: (item: T) => string;
  keywords?: (item: T) => readonly (string | null | undefined)[];
  /** Epoch ms of the item's last use; recent items get up to a small boost that halves over about 5 days. */
  usedAt?: (item: T) => number | null | undefined;
  now?: number;
  limit?: number;
};

/**
 * Matching items, best first. An empty query keeps every item, ordered by recency then input order.
 * `strong` says whether the query names the item (isStrongMatch), not merely matches it.
 */
export function fuzzySearch<T>(items: readonly T[], query: string, opts: FuzzyOptions<T>): { item: T; score: number; strong: boolean }[] {
  const now = opts.now ?? Date.now();
  const scored: { item: T; score: number; strong: boolean; index: number }[] = [];
  items.forEach((item, index) => {
    const text = opts.text(item);
    const keywords = opts.keywords?.(item);
    const s = fuzzyScore(query, text, keywords);
    if (s === null) return;
    const used = opts.usedAt?.(item);
    const boost = used ? RECENCY_MAX * Math.exp(-Math.max(0, now - used) / (RECENCY_DAYS * 86_400_000)) : 0;
    scored.push({ item, score: s + boost, strong: isStrongMatch(query, text, keywords), index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, opts.limit ?? scored.length).map(({ item, score, strong }) => ({ item, score, strong }));
}

