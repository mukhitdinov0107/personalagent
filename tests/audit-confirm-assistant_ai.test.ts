import "./setup";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { capToolResult, executeTool, isTruncatedMarker, RESULT_CHARS } from "../src/lib/ai/tools";
import { saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import type { Course } from "../src/lib/types";

// Confirmation pass 2, assistant and AI. A long text beside heavy data: the first page shrank to
// 2,000 characters beside a list the cap cut anyway, and every later page sent that list again, so
// 61k of syllabus notes took 31 calls (more than a turn's 14 steps). And receipts at night: the
// habit day, not the calendar date, decides whether a check-in names its date.

const PAGE = 12000;

/** Syllabus-like text: `n` numbered lines, so a skipped or repeated stretch shows. */
const lines = (n: number) => Array.from({ length: n }, (_, i) => `L${String(i).padStart(4, "0")} ${"syllabus text ".repeat(4)}`).join("\n");

type Page = { sent: string; raw: string; row: Record<string, unknown>; text: string; rest?: string };

/** Every page of a long text, followed as the model follows it: through the cap, from each rest note. */
function readAll(tool: string, base: Record<string, unknown>, field: string): Page[] {
  const pages: Page[] = [];
  let from = 0;
  for (let guard = 0; guard < 40; guard++) {
    const result = executeTool(tool, { ...base, ...(from ? { [`${field}_from`]: from } : {}) }).result;
    const sent = capToolResult(result, RESULT_CHARS);
    const row = (JSON.parse(sent) as Record<string, unknown>[])[0];
    const rest = row[`${field}_rest`] as string | undefined;
    pages.push({ sent, raw: JSON.stringify(result), row, text: String(row[field] ?? ""), rest });
    if (!rest) break;
    const m = new RegExp(`^Characters (\\d+)-(\\d+) of \\d+\\. .* ${field}_from: (\\d+) for the rest\\.$`).exec(rest);
    assert.ok(m, rest);
    assert.equal(Number(m[1]), from, "the page starts where it was asked to");
    assert.equal(Number(m[2]), from + String(row[field]).length, "and says where it stops");
    from = Number(m[3]);
  }
  return pages;
}

function heavyCourse(code: string, notes: string, count: number, note: string): Course {
  const c = repo.insert<Course>("courses", { code, name: `${code} course`, notes });
  for (let k = 1; k <= count; k++)
    repo.insert("assessments", { course_id: c.id, kind: "assignment", title: `HW ${k}`, due_at: `2026-11-${String((k % 28) + 1).padStart(2, "0")}T23:59`, weight: 2, notes: note });
  return c;
}

// ---------- the first page keeps half a page; later pages are the text alone ----------

test("61k of notes beside 45 heavy assessments: six calls, not 31, and the list is never sent twice", () => {
  const notes = lines(970); // 61k
  const c = heavyCourse("CNF101", notes, 45, "Rubric details ".repeat(40));
  const pages = readAll("get_courses", { course_id: c.id }, "notes");

  assert.equal(pages.map((p) => p.text).join(""), notes, "every character, in order, none twice");
  for (const p of pages) {
    assert.ok(p.sent.length <= RESULT_CHARS, `${p.sent.length} chars sent`);
    assert.doesNotMatch(p.text, /more characters not shown/);
  }
  assert.equal(pages.length, 1 + Math.ceil((notes.length - pages[0].text.length) / PAGE), "whole pages after the first");
  assert.ok(pages.length <= 6, `${pages.length} calls, well within a turn's 14 steps`);

  // The first page: half a page at least, the grade, and the soonest assessments. The later ones
  // gave way, with a pointer the model can follow; the cap had nothing left to cut.
  const [first, ...later] = pages;
  assert.ok(JSON.stringify(first.text).length > PAGE / 2 - 50, `first page ${first.text.length} chars`);
  assert.equal(first.sent, first.raw, "the tool sized the page; the cap didn't cut it after the fact");
  assert.ok(first.row.grade);
  const list = first.row.assessments as unknown[];
  const marker = list.at(-1);
  assert.ok(isTruncatedMarker(marker));
  assert.equal(list.length - 1 + marker.omitted, 45);
  assert.ok(list.length - 1 > 10, `${list.length - 1} assessments kept, more than beside a full page`);
  // An offset, not a date range: from/to never match undated items (tests/audit-last.test.ts).
  assert.equal(marker.hint, `Call get_assessments with course_id ${c.id} and offset: ${list.length - 1} for the rest, in the same order.`);
  const next = executeTool("get_assessments", { course_id: c.id, offset: list.length - 1 }).result as unknown[];
  const tail = next.at(-1);
  assert.equal(next.filter((x) => !isTruncatedMarker(x)).length + (isTruncatedMarker(tail) ? tail.omitted : 0), marker.omitted, "the pointer leads to all of them");

  // Later pages: the notes alone, a whole page each but the last.
  for (const p of later) {
    assert.deepEqual(Object.keys(p.row).filter((k) => !["notes", "notes_rest"].includes(k)), ["id", "code", "name"]);
    assert.ok(p.sent.length < PAGE + 600, `${p.sent.length} chars: no assessments sent again`);
  }
  for (const p of later.slice(0, -1)) assert.equal(p.text.length, PAGE);
});

test("assessments that fit beside the page all come, and the page takes what they leave", () => {
  const notes = lines(400); // 25k
  const c = heavyCourse("CNF102", notes, 13, "Rubric details ".repeat(40));
  const pages = readAll("get_courses", { course_id: c.id }, "notes");
  const list = pages[0].row.assessments as unknown[];
  assert.equal(list.length, 13);
  assert.ok(!list.some(isTruncatedMarker), "nothing cut");
  assert.ok(pages[0].text.length < PAGE && pages[0].text.length > PAGE / 2, `first page ${pages[0].text.length} chars`);
  assert.equal(pages[0].sent, pages[0].raw);
  assert.equal(pages.map((p) => p.text).join(""), notes);
  assert.equal(pages.length, 3);
});

test("the list without a course, and a course without its notes, are as before", () => {
  const c = heavyCourse("CNF103", lines(300), 3, "Short rubric.");
  const lean = executeTool("get_courses", { course_id: c.id, include_notes: false, notes_from: 500 }).result as Record<string, unknown>[];
  assert.equal(lean[0].notes_chars, lines(300).length);
  assert.equal((lean[0].assessments as unknown[]).length, 3);
  assert.equal("notes" in lean[0], false);
  const all = executeTool("get_courses", {}).result as Record<string, unknown>[];
  assert.ok(all.every((x) => !("notes" in x) && Array.isArray(x.assessments)));
});

test("get_content: the first page carries the item, later pages are the script alone", () => {
  const script = lines(800); // 50k
  const item = repo.insert<{ id: number }>("content_items", { title: "Long video", status: "scripted", hook: "Open on the desk. ".repeat(20), notes: "Shot list and b-roll ideas. ".repeat(320), script });
  const pages = readAll("get_content", { id: item.id }, "script");
  assert.equal(pages.map((p) => p.text).join(""), script);
  const [first, ...later] = pages;
  assert.ok(first.row.notes && first.row.hook && first.row.status, "the item's fields come with the first page");
  for (const p of later) assert.deepEqual(Object.keys(p.row).filter((k) => !["script", "script_rest"].includes(k)), ["id", "title"]);
  for (const p of later.slice(0, -1)) assert.equal(p.text.length, PAGE);
  for (const p of pages) assert.ok(p.sent.length <= RESULT_CHARS);
});

test("get_content: an item whose own notes are huge still gets half a page; the notes are what the cap shortens", () => {
  const script = lines(500);
  const item = repo.insert<{ id: number }>("content_items", { title: "Notes-heavy", notes: "Research dump. ".repeat(2400), script });
  const pages = readAll("get_content", { id: item.id }, "script");
  const first = pages[0];
  assert.ok(first.text.length > PAGE / 2 - 200, `first page ${first.text.length} chars`);
  assert.doesNotMatch(first.text, /more characters not shown/);
  assert.match(String(first.row.notes), /more characters not shown\]$/, "the item's notes say how much is left out");
  assert.ok(first.sent.length <= RESULT_CHARS);
  assert.equal(pages.map((p) => p.text).join(""), script);
  assert.ok(pages.length <= 1 + Math.ceil((script.length - first.text.length) / PAGE));
});

// ---------- receipts at night name a date only when it isn't the habit day ----------

test("at 00:30, before the rollover, log_habit's receipt names a date only when it isn't the habit day", () => {
  saveProfile({ workday_start: "09:00", workday_end: "22:00" });
  const h = repo.insert<{ id: number }>("habits", { name: "Read 20 pages", cadence: "daily" });
  mock.timers.enable({ apis: ["Date"], now: new Date(2026, 9, 11, 0, 30).getTime() });
  try {
    const plain = executeTool("log_habit", { habit_id: h.id });
    assert.equal((plain.result as { date: string }).date, "2026-10-10", "the night still belongs to Saturday");
    assert.equal(plain.summary, 'Checked off "Read 20 pages"');
    assert.equal(executeTool("log_habit", { habit_id: h.id, date: "2026-10-10" }).summary, 'Checked off "Read 20 pages"', "the habit day needs no date");
    assert.equal(executeTool("log_habit", { habit_id: h.id, date: "2026-10-11" }).summary, 'Checked off "Read 20 pages" for 2026-10-11', "the calendar date isn't the habit day yet");
    assert.equal(executeTool("log_habit", { habit_id: h.id, date: "2026-10-09" }).summary, 'Checked off "Read 20 pages" for 2026-10-09');
  } finally {
    mock.timers.reset();
  }
});
