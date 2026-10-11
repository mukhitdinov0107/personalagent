// Text matching for syllabus imports (lib/syllabus.ts), pure and isomorphic so the University page
// can ask the same questions: is an extracted item one the course already has, does a remembered
// rule only repeat an item's date or weight, and is a new rule a rephrasing of one already kept.

import type { Assessment } from "./types";

type ItemLike = Pick<Assessment, "kind" | "title" | "weight" | "due_at">;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
/** Words that carry no meaning of their own in a title or a rule. Negations stay: "no late work". */
const FILLER = new Set(
  "a an and are as at be been by each for from has have in into is it its of on or per than that the their then this to was were will with within about".split(" "),
);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Letters and digits only, lowercased: "CSC 263H1" is "csc263h1". */
export const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The words of a title or a rule: lowercased, hyphenated words joined ("Mid-Term" is "midterm",
 * "in-class" is "inclass"), plurals folded ("labs" is "lab"), filler dropped. Numbers stay words.
 */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/([a-z])[-‐](?=[a-z])/g, "$1")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !FILLER.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}

/** "MM-DD" for every date a text names: "2026-10-16", "Oct 16", "October 16, 2026", "16 Oct", "Oct 19–23" (both ends). */
export function datesIn(text: string): Set<string> {
  const out = new Set<string>();
  const md = (m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? out.add(`${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`) : out);
  for (const m of text.matchAll(/\b\d{4}-(\d{2})-(\d{2})\b/g)) md(+m[1], +m[2]);
  for (const m of text.matchAll(new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?!\\d)(?:\\s*[–-]\\s*(\\d{1,2})(?![\\d:]))?`, "gi"))) {
    const month = MONTHS.indexOf(m[1].toLowerCase()) + 1;
    md(month, +m[2]);
    if (m[3]) md(month, +m[3]);
  }
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})\\s+${MONTH}\\b`, "gi"))) md(MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  return out;
}

/** The percentages a text names: "40%" and "−10 %" give 40 and 10. */
function percentsIn(text: string): Set<number> {
  return new Set([...text.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => round1(Number(m[1]))));
}

/**
 * The checkable facts in a rule: its dates ("10-16"), percentages ("40%"), times ("23:59") and
 * other numbers ("8"). Two phrasings of one rule carry the same facts.
 */
function factsIn(text: string): Set<string> {
  const out = new Set<string>(datesIn(text));
  let rest = text
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(new RegExp(`\\b${MONTH}\\s+\\d{1,2}(?!\\d)(?:\\s*[–-]\\s*\\d{1,2}(?![\\d:]))?`, "gi"), " ")
    .replace(new RegExp(`\\b\\d{1,2}\\s+${MONTH}\\b`, "gi"), " ");
  for (const m of rest.matchAll(/(\d+(?:\.\d+)?)\s*%/g)) out.add(`${round1(Number(m[1]))}%`);
  rest = rest.replace(/\d+(?:\.\d+)?\s*%/g, " ");
  for (const m of rest.matchAll(/(?<!\d)(\d{1,2}):(\d{2})(?!\d)/g)) out.add(`${m[1].padStart(2, "0")}:${m[2]}`);
  rest = rest.replace(/(?<!\d)\d{1,2}:\d{2}(?!\d)/g, " ");
  // Numbers on their own: the digits inside a course code ("CCT219H5") or a room are not facts.
  for (const m of rest.matchAll(/(?<![A-Za-z0-9.])\d+(?:\.\d+)?(?![A-Za-z0-9])/g)) out.add(String(Number(m[0])));
  return out;
}

const numbersIn = (title: string) => new Set(title.match(/\d+/g)?.map(Number) ?? []);
const subset = <T>(a: Set<T>, b: Set<T>) => [...a].every((x) => b.has(x));

/** 1 for the same title, 0.9 when one starts the other ("Midterm Exam (week 6)"), else word overlap (Dice). */
export function titleSimilarity(a: string, b: string): number {
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const [short, long] = na.length <= nb.length ? [na, nb] : [nb, na];
  if (short.length >= 4 && long.startsWith(short)) return 0.9;
  const wa = new Set(words(a));
  const wb = new Set(words(b));
  if (!wa.size || !wb.size) return 0;
  let both = 0;
  for (const w of wa) if (wb.has(w)) both++;
  return (2 * both) / (wa.size + wb.size);
}

/** Whole days between two stored dates, or null when either is missing. */
function dayGap(a: string | null | undefined, b: string | null | undefined): number | null {
  const day = (s: string | null | undefined) => {
    const m = s ? /^(\d{4})-(\d{2})-(\d{2})/.exec(s) : null;
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
  };
  const x = day(a);
  const y = day(b);
  return x === null || y === null ? null : Math.abs(x - y) / 86_400_000;
}

/** The score an extracted item needs against an existing one to count as the same item. */
export const SAME_ITEM = 2;

/**
 * How alike two items are: the title counts double, then the kind, the weight and the due date
 * each push it up or down. Numbered titles that disagree ("Lab 5" and "Lab 6", "Term Test 1" and
 * "Term Test 2") are never the same item. At SAME_ITEM or above it is the same item.
 */
export function itemScore(a: ItemLike, b: ItemLike): number {
  const na = numbersIn(a.title);
  const nb = numbersIn(b.title);
  if (na.size && nb.size && !subset(na, nb) && !subset(nb, na)) return -Infinity;
  let s = 2 * titleSimilarity(a.title, b.title);
  s += a.kind === b.kind ? 0.5 : -0.5;
  if (a.weight != null && b.weight != null) s += Math.abs(a.weight - b.weight) < 0.05 ? 1 : -1;
  const gap = dayGap(a.due_at, b.due_at);
  if (gap !== null) s += gap === 0 ? 1 : gap <= 7 ? 0.5 : gap > 21 ? -1.5 : 0;
  return s;
}

/**
 * Pairs extracted items with existing ones, one to one: the same title first, then the most alike
 * at SAME_ITEM or above. Returns extracted index to existing item.
 */
export function matchItems<E extends ItemLike>(extracted: readonly ItemLike[], existing: readonly E[]): Map<number, E> {
  const pairs: { i: number; e: E; score: number }[] = [];
  extracted.forEach((a, i) => {
    for (const e of existing) {
      const same = norm(a.title) === norm(e.title);
      const score = same ? 10 + (a.kind === e.kind ? 1 : 0) : itemScore(a, e);
      if (score >= SAME_ITEM) pairs.push({ i, e, score });
    }
  });
  pairs.sort((x, y) => y.score - x.score);
  const out = new Map<number, E>();
  const used = new Set<E>();
  for (const p of pairs) {
    if (out.has(p.i) || used.has(p.e)) continue;
    out.set(p.i, p.e);
    used.add(p.e);
  }
  return out;
}

/**
 * Whether a rule only repeats what the course's items already hold, so it would go stale when an
 * item moves: a grading breakdown (three of the listed weights, or two under "grading"), or an
 * item's due date with the item named ("CCT224 midterm is on Fri 2026-10-16"). Policies that
 * mention one weight ("items worth 20% or more need an SCR") stay.
 */
export function repeatsItems(content: string, items: readonly Pick<Assessment, "title" | "due_at" | "weight">[]): boolean {
  const weights = new Set(items.flatMap((i) => (i.weight != null && i.weight > 0 ? [round1(i.weight)] : [])));
  let listed = 0;
  for (const p of percentsIn(content)) if (weights.has(p)) listed++;
  if (listed >= 3 || (listed >= 2 && /\bgrading\b|\bbreakdown\b/i.test(content))) return true;
  const days = datesIn(content);
  if (!days.size) return false;
  const said = new Set(words(content));
  return items.some((i) => {
    if (!i.due_at || !days.has(i.due_at.slice(5, 10))) return false;
    const title = [...new Set(words(i.title))];
    return title.length > 0 && title.filter((w) => said.has(w)).length * 2 >= title.length;
  });
}

/**
 * Whether two rules say the same thing in other words. Their facts (dates, numbers, percentages)
 * must agree: one's are all in the other's, so "proposal due Oct 23" and "essay due Dec 4" differ
 * however alike the wording. Then two in five of their words agree (distinct rules of one course
 * stay under that: at most 0.38 across the 66 real ones), or the shared facts carry it: two or
 * more facts with a quarter of the words, three or more with a tenth. `ignore` holds words every
 * rule of the course carries, like its code.
 */
export function sameRule(a: string, b: string, ignore: ReadonlySet<string> = new Set()): boolean {
  const fa = factsIn(a);
  const fb = factsIn(b);
  const [small, large] = fa.size <= fb.size ? [fa, fb] : [fb, fa];
  if (!subset(small, large)) return false;
  const wa = new Set(words(a).filter((w) => !ignore.has(w) && !/^\d/.test(w)));
  const wb = new Set(words(b).filter((w) => !ignore.has(w) && !/^\d/.test(w)));
  let both = 0;
  for (const w of wa) if (wb.has(w)) both++;
  const jaccard = both / (wa.size + wb.size - both || 1);
  // Three shared words at least: "late policy: no late work" and "late policy: −10% per day" differ.
  if (jaccard >= 0.4 && both >= 3) return true;
  return (small.size >= 2 && jaccard >= 0.25) || (small.size >= 3 && jaccard >= 0.1);
}

/** The words a course's rules all carry ("cct260h5", "cct260", "f"), left out when rules are compared. */
export function courseWords(course: { code: string | null; name: string }): Set<string> {
  const out = new Set<string>([norm(course.code)]);
  const short = course.code?.match(/^([A-Za-z]+)\s*(\d+)/);
  if (short) out.add(norm(short[1] + short[2]));
  for (const w of words(course.code ?? "")) out.add(w);
  out.delete("");
  return out;
}

