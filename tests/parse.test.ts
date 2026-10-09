import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCapture, type ParseContext } from "../src/lib/parse";

// Thursday, October 8 2026, 09:13 local. Every token example in docs/DESIGN.md §3.5 is covered.
const now = new Date(2026, 9, 8, 9, 13);
const ctx: ParseContext = {
  now,
  projects: [
    { id: 1, name: "ZamonPrep" },
    { id: 2, name: "AI Engineering" },
  ],
  courses: [
    { id: 7, code: "CSC 263", name: "Data Structures & Analysis" },
    { id: 8, code: "MAT 223", name: "Linear Algebra" },
  ],
};
const parse = (input: string, extra: Partial<ParseContext> = {}) => parseCapture(input, { ...ctx, ...extra });

test("parse: the placeholder example", () => {
  const r = parse("Email TA tomorrow 15m #CSC263");
  assert.equal(r.title, "Email TA");
  assert.deepEqual(r.fields, { scheduled_for: "2026-10-09", estimate_min: 15, course_id: 7 });
  assert.deepEqual(
    r.tokens.map((t) => [t.kind, t.label]),
    [
      ["date", "Tomorrow"],
      ["duration", "15m"],
      ["course", "CSC 263"],
    ],
  );
});

test("parse: date tokens set scheduled_for", () => {
  const cases: [string, string, string][] = [
    ["today", "2026-10-08", "Today"],
    ["tomorrow", "2026-10-09", "Tomorrow"],
    ["tmr", "2026-10-09", "Tomorrow"],
    ["mon", "2026-10-12", "Mon"],
    ["tue", "2026-10-13", "Tue"],
    ["wed", "2026-10-14", "Wed"],
    ["thu", "2026-10-15", "Oct 15"], // today is Thursday: the next one is a week out
    ["fri", "2026-10-09", "Tomorrow"],
    ["sat", "2026-10-10", "Sat"],
    ["sun", "2026-10-11", "Sun"],
    ["Friday", "2026-10-09", "Tomorrow"],
    ["next week", "2026-10-12", "Mon"],
    ["in 3 days", "2026-10-11", "Sun"],
    ["in 2 weeks", "2026-10-22", "Oct 22"],
    ["oct 19", "2026-10-19", "Oct 19"],
    ["19 oct", "2026-10-19", "Oct 19"],
    ["October 19th", "2026-10-19", "Oct 19"],
    ["2026-10-19", "2026-10-19", "Oct 19"],
    ["sep 1", "2027-09-01", "Sep 1, 2027"], // already passed this year
  ];
  for (const [word, date, label] of cases) {
    const r = parse(`Read chapter ${word}`);
    assert.equal(r.title, "Read chapter", word);
    assert.equal(r.fields.scheduled_for, date, word);
    assert.equal(r.tokens[0].label, label, word);
    assert.equal(`Read chapter ${word}`.slice(r.tokens[0].start, r.tokens[0].end), word, word);
  }
});

test("parse: deadline tokens set deadline", () => {
  const cases: [string, string, string][] = [
    ["!fri", "2026-10-09", "Tomorrow"],
    ["!oct 19", "2026-10-19", "Oct 19"],
    ["due fri", "2026-10-09", "Tomorrow"],
    ["due next week", "2026-10-12", "Mon"],
    ["!2026-10-19", "2026-10-19", "Oct 19"],
  ];
  for (const [text, date, label] of cases) {
    const r = parse(`Problem set ${text}`);
    assert.equal(r.title, "Problem set", text);
    assert.deepEqual(r.fields, { deadline: date }, text);
    assert.deepEqual([r.tokens[0].kind, r.tokens[0].label], ["deadline", label], text);
  }
  const both = parse("Study tomorrow !fri");
  assert.deepEqual(both.fields, { scheduled_for: "2026-10-09", deadline: "2026-10-09" });
});

test("parse: “by” and “before” a date set the deadline and leave the title", () => {
  const cases: [string, string, string, string][] = [
    ["Submit reimbursement by friday", "Submit reimbursement", "2026-10-09", "Tomorrow"],
    ["Finish essay by oct 20", "Finish essay", "2026-10-20", "Oct 20"],
    ["Book flights before Oct 30", "Book flights", "2026-10-30", "Oct 30"],
    ["Pay rent due oct 30", "Pay rent", "2026-10-30", "Oct 30"],
    ["Read notes by next week", "Read notes", "2026-10-12", "Mon"],
  ];
  for (const [text, title, date, label] of cases) {
    const r = parse(text);
    assert.equal(r.title, title, text);
    assert.deepEqual(r.fields, { deadline: date }, text);
    assert.deepEqual([r.tokens[0].kind, r.tokens[0].label], ["deadline", label], text);
    assert.match(text.slice(r.tokens[0].start, r.tokens[0].end), /^(?:by|before|due) /, "the token covers the word too");
  }
  // Without a date after it, the word is just a word.
  for (const text of ["Sort by date", "Stand by", "Think before acting", "Drop by the lab"]) {
    const r = parse(text);
    assert.equal(r.title, text, text);
    assert.deepEqual(r.fields, {}, text);
  }
  // A do date and a "by" deadline together.
  assert.deepEqual(parse("Draft essay tomorrow by oct 20").fields, { scheduled_for: "2026-10-09", deadline: "2026-10-20" });
});

test("parse: durations set estimate_min", () => {
  const cases: [string, number, string][] = [
    ["15m", 15, "15m"],
    ["90min", 90, "1h 30m"],
    ["2h", 120, "2h"],
    ["1h30", 90, "1h 30m"],
    ["1h30m", 90, "1h 30m"],
  ];
  for (const [word, min, label] of cases) {
    const r = parse(`Gym ${word}`);
    assert.equal(r.title, "Gym", word);
    assert.equal(r.fields.estimate_min, min, word);
    assert.equal(r.tokens[0].label, label, word);
  }
});

test("parse: #context matches projects and course codes, space-insensitive", () => {
  assert.deepEqual(parse("Call users #ZamonPrep").fields, { project_id: 1 });
  assert.deepEqual(parse("Problem set #CSC263").fields, { course_id: 7 });
  assert.deepEqual(parse("Problem set #csc263").fields, { course_id: 7 });
  assert.deepEqual(parse("Problem set #mat223").fields, { course_id: 8 });
  assert.deepEqual(parse("Ship demo #zamon").fields, { project_id: 1 }, "prefix");
  assert.deepEqual(parse("Ship demo #AIEng").fields, { project_id: 2 }, "prefix across a space");
  assert.deepEqual(parse("Review #linalg").fields, { course_id: 8 }, "fuzzy on the course name");
  assert.deepEqual(parse("Both #CSC263 #ZamonPrep").fields, { course_id: 7, project_id: 1 });
  assert.equal(parse("Call users #ZamonPrep").tokens[0].label, "ZamonPrep");

  const unmatched = parse("Post #shipping update");
  assert.equal(unmatched.title, "Post #shipping update");
  assert.deepEqual(unmatched.fields, {});
});

test("parse: priority and energy", () => {
  for (const n of [1, 2, 3, 4, 5]) {
    const r = parse(`Task p${n}`);
    assert.equal(r.title, "Task");
    assert.equal(r.fields.priority, n);
    assert.equal(r.tokens[0].label, `P${n}`);
  }
  assert.equal(parse("Task P2").fields.priority, 2);
  assert.equal(parse("Task p6").title, "Task p6");
  for (const level of ["low", "medium", "high"] as const) {
    const r = parse(`Inbox zero @${level}`);
    assert.equal(r.title, "Inbox zero");
    assert.equal(r.fields.energy, level);
  }
});

test("parse: everything at once, with highlight offsets on the original input", () => {
  const input = "Study CSC chapter 5 tmr 1h30 !oct 19 #CSC263 p1 @high";
  const r = parse(input);
  assert.equal(r.title, "Study CSC chapter 5");
  assert.deepEqual(r.fields, { scheduled_for: "2026-10-09", estimate_min: 90, deadline: "2026-10-19", course_id: 7, priority: 1, energy: "high" });
  assert.deepEqual(
    r.tokens.map((t) => input.slice(t.start, t.end)),
    ["tmr", "1h30", "!oct 19", "#CSC263", "p1", "@high"],
  );
});

test("parse: titles keep look-alikes, earlier duplicates and punctuation", () => {
  assert.equal(parse("Watch sun documentary tomorrow").title, "Watch sun documentary", "the last date wins");
  assert.equal(parse("Watch sun documentary tomorrow").fields.scheduled_for, "2026-10-09");
  assert.equal(parse("Plan today's study").title, "Plan today's study");
  assert.deepEqual(parse("Plan today's study").fields, {});
  assert.equal(parse("Pay dues").title, "Pay dues");
  assert.equal(parse("Due diligence call").title, "Due diligence call");
  assert.equal(parse("Call mom tomorrow.").title, "Call mom.");
  assert.equal(parse("Email TA, tomorrow").title, "Email TA");
  assert.equal(parse("Buy may flowers").title, "Buy may flowers");
  assert.equal(parse("").title, "");
});

test("parse: clicking a token un-parses it", () => {
  const r = parse("Email TA tomorrow 15m", { ignore: ["tomorrow"] });
  assert.equal(r.title, "Email TA tomorrow");
  assert.deepEqual(r.fields, { estimate_min: 15 });
  const multi = parse("Plan next week", { ignore: ["next week"] });
  assert.equal(multi.title, "Plan next week");
  assert.deepEqual(multi.fields, {});
});

test("readDate: one day from a date field, as DateInput reads it", async () => {
  const { readDate } = await import("../src/lib/parse");
  const read = (text: string, year?: "nearest" | "upcoming") => readDate(text, { now, year });
  const cases: [string, string][] = [
    ["today", "2026-10-08"],
    ["tod", "2026-10-08"],
    ["tomorrow", "2026-10-09"],
    ["tmrw", "2026-10-09"],
    ["yesterday", "2026-10-07"],
    ["fri", "2026-10-09"],
    ["thursday", "2026-10-15"], // today is Thursday: the next one
    ["next week", "2026-10-12"],
    ["in 3 days", "2026-10-11"],
    ["in 2w", "2026-10-22"],
    ["oct 19", "2026-10-19"],
    ["19 oct", "2026-10-19"],
    ["October 19th", "2026-10-19"],
    ["10/19", "2026-10-19"],
    ["10/19/27", "2027-10-19"],
    ["2026-10-19", "2026-10-19"],
    ["Mon, Oct 12", "2026-10-12"], // the formatted value round-trips
    ["Tue, Oct 12, 2027", "2027-10-12"],
    ["  Oct  19, ", "2026-10-19"],
  ];
  for (const [text, iso] of cases) assert.equal(read(text), iso, text);
  assert.equal(read(""), null);
  assert.equal(read("   "), null);
  for (const bad of ["soon", "feb 30", "2026-02-30", "13/40", "in days"]) assert.equal(read(bad), undefined, bad);
});

test("readDate: a month and day without a year resolve nearest by default, upcoming on request", async () => {
  const { readDate } = await import("../src/lib/parse");
  // Backfill: last month reads as this year; a date just after New Year reads as next year.
  assert.equal(readDate("sep 1", { now }), "2026-09-01");
  assert.equal(readDate("jan 3", { now }), "2027-01-03");
  assert.equal(readDate("may 1", { now }), "2026-05-01");
  // Capture semantics: a passed date is next year's.
  assert.equal(readDate("sep 1", { now, year: "upcoming" }), "2027-09-01");
  assert.equal(readDate("oct 19", { now, year: "upcoming" }), "2026-10-19");
});

test("readDuration: estimates typed into fields", async () => {
  const { readDuration } = await import("../src/lib/parse");
  const cases: [string, number | null][] = [
    ["15m", 15],
    ["90min", 90],
    ["2h", 120],
    ["1h30", 90],
    ["1H30M", 90],
    ["1.5h", 90],
    [" 45 m ", 45],
    ["45", null],
    ["0m", null],
    ["soon", null],
  ];
  for (const [text, min] of cases) assert.equal(readDuration(text), min, text);
});

