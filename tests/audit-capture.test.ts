import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PaletteRow } from "../src/components/shell/CommandPalette";
import { fuzzyScore, isStrongMatch } from "../src/lib/fuzzy";
import { parseCapture, readDuration, type ParseContext } from "../src/lib/parse";

// The Oct 10 audit, capture: the quick-add parser, the ⌘K palette's ↵, the palette with no API
// key, a way back to an unfinished setup, and the Break it down prompt.

// Next's server modules read globalThis.AsyncLocalStorage when they load (next start sets it), so
// anything that imports next/* is loaded after this, with a dynamic import.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
const palette = () => import("../src/components/shell/CommandPalette");

// Saturday, October 10 2026, the audit's day.
const now = new Date(2026, 9, 10, 9, 0);
const ctx: ParseContext = {
  now,
  projects: [{ id: 1, name: "ZamonPrep" }],
  courses: [{ id: 7, code: "CSC 263", name: "Data Structures & Analysis" }],
};
const parse = (input: string, extra: Partial<ParseContext> = {}) => parseCapture(input, { ...ctx, ...extra });

// ---------- today_tasks-10, code_correctness-16: words that are also dates ----------

test("capture: acronyms and ordinary words stay in the title (SAT, sun, mar 3, about monday)", () => {
  for (const text of [
    "Study for SAT",
    "Study for SAT prep",
    "SAT math mock test review",
    "Write SAT reading questions for ZamonPrep",
    "MON standup notes",
    "Read Sun Tzu",
    "Buy 2 sun hats",
    "Plan 3 sun salutation sessions",
    "Review mar 3 lecture notes",
    "Review March 3 lecture",
    "Talk about monday standup",
    "Call mom about monday plans",
    "Talk about this friday",
    "Sit in the sun",
    "Gym every monday",
    "Notes from friday",
    "Talk to Sun",
    "Take a 10 min break",
    "Register by SAT",
    // "on" names a topic too: a date after it mid-sentence stays, with its "on".
    "Essay on Sun Tzu",
    "Work on sat prep",
    "Focus on mon tasks",
    "Notes on mar 3 lecture",
  ]) {
    const r = parse(text);
    assert.equal(r.title, text, text);
    assert.deepEqual(r.fields, {}, text);
    assert.deepEqual(r.tokens, [], text);
  }
});

test("capture: a date after “for” or “about” is the topic, and the title never ends on a dangling word", () => {
  // The audit's 305-character "Write … for Friday": Friday became a Do on date and the title ended in "for".
  const long = `Write the long-form CCT260 reflection essay ${"on planning and review ".repeat(11)}for Friday`;
  assert.equal(parse(long).title, long);
  assert.deepEqual(parse(long).fields, {});
  for (const text of ["Write essay for Friday", "Plan for tomorrow", "Talk about next week", "Prep slides for tomorrow"]) {
    assert.equal(parse(text).title, text, text);
    assert.deepEqual(parse(text).fields, {}, text);
  }
  // Its own tokens after it still read.
  assert.deepEqual(parse("Write essay for Friday 30m #CSC263").fields, { estimate_min: 30, course_id: 7 });
  assert.equal(parse("Write essay for Friday 30m #CSC263").title, "Write essay for Friday");
});

test("capture: weekdays and month days still read where a date belongs", () => {
  const cases: [string, string, Record<string, unknown>][] = [
    // At the end, alone or among other tokens.
    ["Read Sun Tzu sat", "Read Sun Tzu", { scheduled_for: "2026-10-17" }],
    ["Read Sun Tzu sat 15m #CSC263", "Read Sun Tzu", { scheduled_for: "2026-10-17", estimate_min: 15, course_id: 7 }],
    ["Review lecture notes mar 3", "Review lecture notes", { scheduled_for: "2027-03-03" }],
    ["Call mom monday", "Call mom", { scheduled_for: "2026-10-12" }],
    // An unmatched #word sits where tokens do.
    ["Read chapter fri #cct211", "Read chapter #cct211", { scheduled_for: "2026-10-16" }],
    // Introduced by on, this, next, by, due or !.
    ["Meet Sara on friday", "Meet Sara", { scheduled_for: "2026-10-16" }],
    ["Call mom on monday about plans", "Call mom about plans", { scheduled_for: "2026-10-12" }],
    ["Dentist on fri at 3pm", "Dentist at 3pm", { scheduled_for: "2026-10-16" }],
    ["Call mom on fri, then pack", "Call mom, then pack", { scheduled_for: "2026-10-16" }],
    ["Exam on oct 20 in room 5", "Exam in room 5", { scheduled_for: "2026-10-20" }],
    // Before a plain word "on mon" is a topic, and the tokens after it still read.
    ["Focus on mon tasks 30m", "Focus on mon tasks", { estimate_min: 30 }],
    ["Groceries this sat", "Groceries", { scheduled_for: "2026-10-10" }], // today is Saturday
    ["Groceries this sun", "Groceries", { scheduled_for: "2026-10-11" }],
    ["Groceries next mon", "Groceries", { scheduled_for: "2026-10-12" }],
    ["Groceries next sat", "Groceries", { scheduled_for: "2026-10-17" }],
    ["Submit SAT registration by fri", "Submit SAT registration", { deadline: "2026-10-16" }],
    ["Problem set due mar 3", "Problem set", { deadline: "2027-03-03" }],
    ["Register !SAT", "Register", { deadline: "2026-10-17" }], // the ! asks for a date outright
    // The unambiguous words read anywhere, as before.
    ["Email TA tomorrow about the lab", "Email TA about the lab", { scheduled_for: "2026-10-11" }],
    ["Check in tomorrow", "Check in", { scheduled_for: "2026-10-11" }],
  ];
  for (const [text, title, fields] of cases) {
    const r = parse(text);
    assert.equal(r.title, title, text);
    assert.deepEqual(r.fields, fields, text);
  }
});

test("capture: a spelled-out estimate reads at the end or after “for”", () => {
  const cases: [string, string, number][] = [
    ["Practice 10 min", "Practice", 10],
    ["Read 1.5 hours", "Read", 90],
    ["Read 2 hrs #CSC263", "Read", 120],
    ["Run for 30m", "Run", 30],
    ["Read for 10 min before bed", "Read before bed", 10],
    ["Stretch for 20 minutes tomorrow", "Stretch", 20],
  ];
  for (const [text, title, min] of cases) {
    const r = parse(text);
    assert.equal(r.title, title, text);
    assert.equal(r.fields.estimate_min, min, text);
    const t = r.tokens.find((k) => k.kind === "duration")!;
    assert.equal(r.tokens.length, text.includes("#CSC263") || text.includes("tomorrow") ? 2 : 1, text);
    assert.match(text.slice(t.start, t.end), /\d/, text);
  }
  assert.equal(readDuration("2 hours"), 120);
  assert.equal(readDuration("45 minutes"), 45);
});

test("capture: un-parsing a token keeps all its words in the title", () => {
  // Clicking "by fri" used to leave "fri" behind as a Do on date.
  const r = parse("Finish essay by fri", { ignore: ["by fri"] });
  assert.equal(r.title, "Finish essay by fri");
  assert.deepEqual(r.fields, {});
  // An un-parsed token still sits where tokens do, so the date before it keeps reading.
  const kept = parse("Call mom fri 15m", { ignore: ["15m"] });
  assert.equal(kept.title, "Call mom 15m");
  assert.deepEqual(kept.fields, { scheduled_for: "2026-10-16" });
});

// ---------- today_tasks-11: weak fuzzy matches must not take ↵ ----------

const LONG_TASK =
  "Write the long-form CCT260 reflection essay on how my week of planning, reviewing and travel affected my " +
  "productivity, including a plan for the next trip and a review of what my habits looked like over the past month, " +
  "with citations from the course readings and a short conclusion about what to change for the final project";

test("fuzzy: several words name a row only in order, close together, in a short label or a keyword", () => {
  // The audit's cases: matches (scores 30 to 50) but only brushing past a long title.
  for (const q of ["Plan trip", "Review my week"]) {
    assert.ok(fuzzyScore(q, LONG_TASK) !== null, q);
    assert.equal(isStrongMatch(q, LONG_TASK), false, q);
  }
  // Commands and titles the words do name.
  const named: [string, string][] = [
    ["plan day", "Plan my day"],
    ["set energy high", "Set energy to high"],
    ["finish session", "Complete session"],
    ["complete session", "Complete task and end session"],
    ["start focus write", "Start focus on “Write the pricing experiment”"],
    ["hash table", "CSC A2 — implement hash table"],
    ["goal align", "Check goal alignment"],
    ["new ev", "New event"],
    ["write the long", LONG_TASK],
    ["the next trip", LONG_TASK],
  ];
  for (const [q, label] of named) assert.equal(isStrongMatch(q, label), true, `${q} → ${label}`);
  // One word is a search: it always names what it matches.
  assert.equal(isStrongMatch("trip", LONG_TASK), true);
  // A keyword phrase counts too (a task found by its course name).
  assert.equal(isStrongMatch("data structures", "Problem set 3", ["Data Structures & Analysis"]), true);
  // Words may split between the label and its keywords (a project, a course, a place's other
  // name), in any order; a short label takes its words in any order, and initials count.
  const mixed: [string, string, string[]][] = [
    ["project zamonprep", "ZamonPrep", ["project", "startup"]],
    ["zamonprep project", "ZamonPrep", ["project", "startup"]],
    ["course csc", "CSC 263 Data Structures & Analysis", ["course"]],
    ["zamonprep pricing", "Write the pricing experiment", ["ZamonPrep"]],
    ["csc263 problem", "Problem set 3", ["Data Structures & Analysis", "CSC 263"]],
    ["data structures problem", "Problem set 3", ["Data Structures & Analysis", "CSC 263"]],
    ["calendar events", "Calendar", ["events", "week"]],
    ["settings preferences", "Settings", ["preferences"]],
    ["ask weekly", "Weekly review", ["ask", "assistant"]],
    ["review week", "Weekly review", []],
    ["focus pricing", "Start focus on “Write the pricing experiment”", []],
    ["ps 3", "Problem set 3", []],
    ["cct260 essay", LONG_TASK, ["Reflective Practice", "CCT260"]],
  ];
  for (const [q, label, keywords] of mixed) assert.equal(isStrongMatch(q, label, keywords), true, `${q} → ${label}`);
  // A keyword doesn't loosen the long label: the words that land there still need order and closeness.
  assert.equal(isStrongMatch("cct260 plan trip", LONG_TASK, ["Reflective Practice", "CCT260"]), false);
  assert.equal(isStrongMatch("Review my week", LONG_TASK, ["Reflective Practice", "CCT260"]), false);
});

const row = (id: string, group: PaletteRow["group"], label: string, extra: Partial<PaletteRow> = {}): PaletteRow => ({
  id,
  group,
  label,
  run: () => {},
  ...extra,
});

function paletteRows(query: string): PaletteRow[] {
  return [
    row("go:today", "Go to", "Today"),
    row("go:tasks", "Go to", "Tasks"),
    row("go:calendar", "Go to", "Calendar", { keywords: ["events", "week"] }),
    row("go:project:1", "Go to", "ZamonPrep", { keywords: ["project", "startup"] }),
    row("go:course:7", "Go to", "CSC 263 Data Structures & Analysis", { keywords: ["course"] }),
    row("create:task", "Create", query ? `New task “${query}”` : "New task", { matchText: "New task", keywords: ["add task"] }),
    row("create:idea-text", "Create", `New idea “${query}”`),
    row("create:event", "Create", "New event"),
    row("task:9", "Tasks", LONG_TASK, { keywords: [null, "Reflective Practice", "CCT260"] }),
    row("task:10", "Tasks", "CSC A2 — implement hash table", { keywords: [null, "Data Structures & Analysis", "CSC 263"] }),
    row("task:11", "Tasks", "Write the pricing experiment", { keywords: ["ZamonPrep", null, null] }),
    row("task:12", "Tasks", "Problem set 3", { keywords: [null, "Data Structures & Analysis", "CSC 263"] }),
    row("ask:plan", "Ask the assistant", "Plan my day", { keywords: ["ask", "assistant"] }),
    row("ask:weekly", "Ask the assistant", "Weekly review", { keywords: ["ask", "assistant"] }),
    row("today:energy-high", "Today", "Set energy to high"),
  ];
}

test("⌘K: a weak match inside a long title leaves ↵ to create the task", async () => {
  const { searchRows } = await palette();
  for (const q of ["Plan trip", "Review my week", "cct260 plan trip"]) {
    const { shown, noMatch } = searchRows(paletteRows(q), q);
    assert.equal(noMatch, true, q);
    assert.equal(shown[0].id, "create:task", `${q}: the echo row comes first, so ↵ adds “${q}”`);
    assert.equal(shown[1].id, "create:idea-text");
    assert.ok(shown.some((i) => i.id === "task:9"), `${q}: the long task still shows, one arrow away`);
  }
  // Words that name a row keep ↵ on it, and the echo row last.
  for (const [q, first] of [
    ["plan day", "ask:plan"],
    ["hash table", "task:10"],
    ["set energy high", "today:energy-high"],
    ["write the long", "task:9"],
    ["tasks", "go:tasks"],
    // Words split between a row's label and its keywords still name it.
    ["project zamonprep", "go:project:1"],
    ["course csc", "go:course:7"],
    ["zamonprep pricing", "task:11"],
    ["csc263 problem", "task:12"],
    ["calendar events", "go:calendar"],
    ["review week", "ask:weekly"],
    ["ps 3", "task:12"],
  ] as const) {
    const { shown, noMatch } = searchRows(paletteRows(q), q);
    assert.equal(noMatch, false, q);
    assert.equal(shown[0].id, first, q);
    assert.deepEqual(shown.slice(-2).map((i) => i.id), ["create:task", "create:idea-text"], q);
  }
  // A named row outranks a brushed-past one even when the long title scores higher.
  const { shown } = searchRows([...paletteRows("plan review"), row("ask:x", "Ask the assistant", "Plan review session")], "plan review");
  assert.equal(shown[0].id, "ask:x");
  // Text with tokens matches nothing and is a capture, as before.
  assert.equal(searchRows(paletteRows("Email Sara tomorrow 15m"), "Email Sara tomorrow 15m").noMatch, true);
});

// ---------- firstrun-14: the palette with no API key ----------

test("⌘K offline: Tab and ⌘↵ stay in the footer and say the assistant is offline", async () => {
  const { PaletteFooter } = await palette();
  const offline = renderToStaticMarkup(createElement(PaletteFooter, { enter: "Add task", details: false, offline: true }));
  assert.match(offline, /Assistant offline/);
  assert.match(offline, /Tab/);
  assert.match(offline, /↵/);
  assert.doesNotMatch(offline, /Ask the assistant|Let the assistant file it/);
  const online = renderToStaticMarkup(createElement(PaletteFooter, { enter: "Open", details: false, offline: false }));
  assert.match(online, /Ask the assistant/);
  assert.match(online, /Let the assistant file it/);
  assert.doesNotMatch(online, /Assistant offline/);
});

test("⌘K offline: ⌘↵ and Tab explain instead of doing nothing", async () => {
  const fs = await import("node:fs");
  const source = fs.readFileSync(new URL("../src/components/shell/CommandPalette.tsx", import.meta.url), "utf8");
  const body = (name: string) => source.slice(source.indexOf(`const ${name} = `), source.indexOf("};", source.indexOf(`const ${name} = `)));
  // Both keys reach these functions offline (the keydown handler calls them), and both explain.
  assert.match(body("fileIt"), /if \(offline\) return explainOffline\(\);/);
  assert.match(body("askWithText"), /if \(offline\) return explainOffline\(\);/);
  assert.match(source, /toast\(OFFLINE_HINT, \{[\s\S]*?detail: "Add your API key in Settings\."[\s\S]*?label: "Settings"/);
});

// ---------- firstrun-10: a way back to an unfinished setup ----------

test("⌘K: an unfinished setup is suggested, and setup is always a command away", async () => {
  const { searchRows, setupCommand } = await palette();
  const go = () => {};
  const active = setupCommand({ status: "active", covered: 3, topics: 7 }, { offline: false, pathname: "/", run: go })!;
  assert.equal(active.group, "Suggested");
  assert.equal(active.label, "Continue setup");
  assert.equal(active.hint, "3 of 7 topics");
  assert.equal(active.disabled, false);

  assert.equal(setupCommand({ status: "done", covered: 7, topics: 7 }, { offline: false, pathname: "/", run: go })!.label, "Run setup again");
  assert.equal(setupCommand({ status: "skipped", covered: 0, topics: 7 }, { offline: false, pathname: "/", run: go })!.label, "Start setup");
  assert.equal(setupCommand({ status: "done", covered: 7, topics: 7 }, { offline: false, pathname: "/", run: go })!.group, "General");

  // Offline it can't run: not suggested, disabled with the reason.
  const offline = setupCommand({ status: "active", covered: 3, topics: 7 }, { offline: true, pathname: "/", run: go })!;
  assert.equal(offline.group, "General");
  assert.equal(offline.disabled, true);
  assert.equal(offline.hint, "Assistant offline");

  // /welcome has its own commands; before the shell answers there is nothing to offer.
  assert.equal(setupCommand({ status: "active", covered: 3, topics: 7 }, { offline: false, pathname: "/welcome", run: go }), null);
  assert.equal(setupCommand(undefined, { offline: false, pathname: "/", run: go }), null);

  // Typing finds it by its words.
  for (const q of ["setup", "onboarding", "interview"]) {
    const { shown } = searchRows([...paletteRows(q), active], q);
    assert.equal(shown[0].id, "general:setup", q);
  }
});

test("shell: GET /api/shell says where the setup interview stands", async () => {
  const { startIntake, updateIntake } = await import("../src/lib/onboarding");
  const { GET } = await import("../src/app/api/shell/route");
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  const shell = async () => (await workAsyncStorage.run({ forceStatic: true, route: "/test" } as never, () => GET())).json();
  startIntake();
  updateIntake(["about", "priorities"]);
  assert.deepEqual((await shell()).setup, { status: "active", covered: 2, topics: 7 });
});

// ---------- gapfill-3 (prompt): Break it down leaves the first step free ----------

test("Break it down asks for break_down_task and says what happens to the original", async () => {
  const { assistantStore } = await import("../src/components/assistant/store");
  const { taskActions } = await import("../src/components/task/actions");
  const { TOOLS } = await import("../src/lib/ai/tools");
  const sent: { text: string; mode?: string; opts?: { label?: string; subject?: string; ref?: string } }[] = [];
  const { send, ensureLoaded } = assistantStore;
  assistantStore.ensureLoaded = () => {};
  assistantStore.send = (text, mode, opts) => (sent.push({ text, mode, opts }), true);
  try {
    taskActions.breakDown({ id: 2, title: "CSC A2 — implement hash table" } as Parameters<typeof taskActions.breakDown>[0]);
  } finally {
    assistantStore.send = send;
    assistantStore.ensureLoaded = ensureLoaded;
  }
  assert.equal(sent.length, 1);
  const { text, mode, opts } = sent[0];
  assert.equal(mode, "chat");
  assert.deepEqual([opts?.label, opts?.subject, opts?.ref], ["Break it down", "CSC A2 — implement hash table", "task t2"]);
  assert.match(text, /with break_down_task/);
  assert.match(text, /no step should wait on it/);
  assert.match(text, /the original is cancelled \(a repeating task waits on the last step instead\)/);
  assert.doesNotMatch(text, /Create them as tasks/, "separate creates are what left step one blocked");
  // The prompt describes the tool as it behaves.
  const tool = TOOLS.break_down_task.description;
  assert.match(tool, /the task is cancelled, or kept until the last step/);
  assert.match(tool, /keep its links and deadline/);
});

