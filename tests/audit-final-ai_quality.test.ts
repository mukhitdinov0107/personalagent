import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { historyMessages, runTurn, SYSTEM_PROMPT, turnStamp } from "../src/lib/ai/orchestrator";
import { anthropic } from "../src/lib/ai/model";
import { capToolResult, executeTool, requestTools, RESULT_CHARS, TOOL_SEARCH, TOOLS, toolDefinitionsFor } from "../src/lib/ai/tools";
import { db } from "../src/lib/db";
import * as repo from "../src/lib/repo";
import type { Course } from "../src/lib/types";

// Final re-verification, area ai_quality: the everyday tool set with the rest behind tool search
// (ai_quality-11 and the chat cost regression), long notes paged without a gap when the result is
// also capped, the thread's last exchange sent with a short reply, and the offline test env.
// Every Claude call here is a scripted fake; nothing leaves the machine.

if (!process.env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY = "test-key";
process.env.ANTHROPIC_BASE_URL ||= "http://127.0.0.1:9";

// ---------- A scripted stand-in for client.beta.messages.stream ----------

type Params = { tools: { name: string; type?: string; defer_loading?: boolean; cache_control?: unknown }[]; messages: { role: string; content: unknown }[] };
const calls: Params[] = [];
let steps: { content: unknown[]; stop: string }[] = [];
(anthropic().beta.messages as unknown as { stream: unknown }).stream = (params: Params) => {
  const step = steps[Math.min(calls.length, steps.length - 1)];
  calls.push(structuredClone(params));
  const message = {
    model: "claude-sonnet-5-5",
    role: "assistant",
    content: step.content,
    stop_reason: step.stop,
    usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  };
  const stream = { on: () => stream, currentMessage: message, finalMessage: async () => message };
  return stream;
};
const script = (...s: typeof steps) => {
  calls.length = 0;
  steps = s;
};

const json = (v: unknown) => JSON.stringify(v).length;
const loaded = <T extends object>(tools: readonly T[]) => tools.filter((t) => !(t as { defer_loading?: boolean | null }).defer_loading);

// ---------- ai_quality-11 and the chat cost regression: the everyday set, the rest deferred ----------

test("chat loads the everyday set and offers every other tool behind tool search", () => {
  const sent = requestTools("chat");
  const defs = toolDefinitionsFor("chat");
  const all = Object.keys(TOOLS);
  assert.deepEqual(defs.map((t) => t.name), all, "every tool is still offered, in TOOLS order, once");
  assert.equal(sent.at(-1), TOOL_SEARCH, "with the server's tool search");
  assert.equal(sent.length, all.length + 1);
  assert.ok(!TOOL_SEARCH.defer_loading, "the search tool itself always loads");
  assert.ok(sent.every((t) => !("cache_control" in t)), "a deferred tool can't carry a breakpoint, and none does");

  const names = loaded(defs).map((t) => t.name);
  for (const n of ["get_tasks", "create_task", "update_task", "complete_task", "defer_task", "get_calendar", "get_plan", "save_daily_plan", "create_tasks", "break_down_task", "search_memory", "create_memory", "get_courses", "get_assessments", "create_assessment", "update_assessment", "create_calendar_event", "log_activity", "log_habit", "save_review", "withdraw_pending_action"])
    assert.ok(names.includes(n), `${n} loads up front`);
  for (const n of ["log_workout", "log_body_metrics", "log_nutrition", "create_content_items", "update_content_item", "create_experiment", "log_metric", "upsert_resource", "upsert_skill", "update_profile", "create_goal", "create_project", "plan_prep", "create_study_plan", "delete_task", "delete_memory"])
    assert.ok(!names.includes(n) && defs.some((t) => t.name === n && t.defer_loading === true), `${n} waits behind tool search`);

  // What goes into the prompt: well under the full set the audit measured (57 tools, 25,383
  // chars) plus its 4.9k system prompt, and under 60% of every schema there is now.
  const prefix = json(loaded(sent)) + SYSTEM_PROMPT.length;
  assert.ok(prefix < (25_383 + 4_900) * 0.8, `chat's prompt prefix is ${prefix} chars`);
  const everySchema = JSON.stringify(defs).replaceAll(`,"defer_loading":true`, "").length;
  assert.ok(json(loaded(defs)) < everySchema * 0.6, "about half the schemas load");
  assert.match(SYSTEM_PROMPT, /Tool search: when it is offered, the less frequent tools \(fitness and nutrition logs, content/);
});

test("capture and weekly share chat's set (one cache entry); onboarding adds the intake's tools; the quick modes stay closed", () => {
  for (const mode of ["capture", "weekly", "something-new", "constructor", "__proto__", "toString"]) {
    assert.equal(toolDefinitionsFor(mode), toolDefinitionsFor("chat"), mode);
    assert.equal(requestTools(mode), requestTools("chat"), `${mode}: the same array, so cacheTtl counts it as chat's prefix`);
  }
  const capture = loaded(toolDefinitionsFor("capture"));
  const before = 18_347; // capture's 39 tools before this fix
  assert.ok(json(capture) < before * 0.85, `capture loads ${json(capture)} chars`);
  assert.ok(json(capture) < 25_383 * 0.6, "about half of what every tool cost before the lean sets");

  const onboarding = loaded(toolDefinitionsFor("onboarding")).map((t) => t.name);
  for (const n of ["update_intake", "update_profile", "create_goal", "create_project", "create_course", "create_task", "create_memory"]) assert.ok(onboarding.includes(n), n);
  assert.equal(requestTools("onboarding").at(-1), TOOL_SEARCH);

  for (const mode of ["next", "explain", "plan", "review"]) {
    const defs = toolDefinitionsFor(mode);
    assert.equal(requestTools(mode), defs, `${mode} sends its closed set as it is`);
    assert.ok(defs.every((t) => !t.defer_loading), mode);
  }
});

test("a chat turn can find a deferred tool: the search blocks go back unchanged and the found tool runs", async () => {
  repo.clearChat();
  const search = { type: "server_tool_use", id: "srvtoolu_01", name: "tool_search_tool_regex", input: { pattern: "workout" } };
  const found = { type: "tool_search_tool_result", tool_use_id: "srvtoolu_01", content: { type: "tool_search_tool_search_result", tool_references: [{ type: "tool_reference", tool_name: "log_workout" }] } };
  const use = { type: "tool_use", id: "toolu_w1", name: "log_workout", input: { kind: "cardio", title: "5k run", duration_min: 30 } };
  script({ content: [search, found, use], stop: "tool_use" }, { content: [{ type: "text", text: "Logged your 5k run." }], stop: "end_turn" });
  const text = await runTurn("Ran 5k this morning, 30 minutes", "chat", () => {});
  assert.equal(text, "Logged your 5k run.");
  assert.equal(calls.length, 2);
  assert.ok(calls[0].tools.some((t) => t.type === "tool_search_tool_regex_20251119"));
  assert.ok(calls[0].tools.some((t) => t.name === "log_workout" && t.defer_loading === true), "the definition is sent, deferred");
  const [assistant, results] = calls[1].messages.slice(-2) as { role: string; content: { type: string; tool_use_id?: string }[] }[];
  assert.equal(assistant.role, "assistant");
  assert.deepEqual(assistant.content, [search, found, use], "the search and its result are passed back as they came");
  assert.deepEqual(results.content.map((b) => [b.type, b.tool_use_id]), [["tool_result", "toolu_w1"]], "no tool_result for the server's search");
  assert.deepEqual(calls[1].tools, calls[0].tools, "the same tools every step");
  const workouts = db().prepare(`SELECT title, duration_min FROM workouts ORDER BY id DESC LIMIT 1`).get() as { title: string; duration_min: number };
  assert.deepEqual({ ...workouts }, { title: "5k run", duration_min: 30 });
});

// ---------- Regression: a capped notes page skipped text ----------

/** Every page get_courses sends for one course, through the same cap the orchestrator applies. */
function readAllNotes(courseId: number) {
  const pages: { sent: string; notes: string; rest?: string }[] = [];
  let from: number | undefined;
  for (let guard = 0; guard < 20; guard++) {
    const result = executeTool("get_courses", { course_id: courseId, ...(from === undefined ? {} : { notes_from: from }) }).result;
    const sent = capToolResult(result, RESULT_CHARS);
    const course = (JSON.parse(sent) as { notes?: string; notes_rest?: string }[])[0];
    pages.push({ sent, notes: course.notes ?? "", rest: course.notes_rest });
    if (!course.notes_rest) break;
    from = Number(/notes_from: (\d+) for the rest\.$/.exec(course.notes_rest)![1]);
  }
  return pages;
}

test("a long syllabus beside many assessments: each page fits whole, says where it stops, and the pages join up exactly", () => {
  const notes = Array.from({ length: 400 }, (_, i) => `L${String(i).padStart(3, "0")} ${"syllabus text ".repeat(4)}`).join("\n");
  const c = repo.insert<Course>("courses", { code: "GAP998H5 F", name: "Gap course", notes });
  for (let k = 1; k <= 13; k++)
    repo.insert("assessments", { course_id: c.id, kind: "assignment", title: `HW ${k}`, due_at: `2026-11-${String(k).padStart(2, "0")}`, weight: 5, notes: "Rubric details ".repeat(40) });

  const pages = readAllNotes(c.id);
  assert.ok(pages.length >= 3, `${pages.length} pages`);
  let at = 0;
  for (const p of pages) {
    assert.ok(p.sent.length <= RESULT_CHARS, `${p.sent.length} chars sent`);
    assert.doesNotMatch(p.notes, /more characters not shown/, "the cap never cuts a page after the fact");
    const course = JSON.parse(p.sent)[0] as { assessments?: unknown[] };
    // Every assessment comes with the first page; later pages are the notes alone (audit-confirm-assistant_ai).
    if (p === pages[0]) assert.equal(course.assessments?.length, 13, "every assessment comes too");
    else assert.equal(course.assessments, undefined, "a later page doesn't send them again");
    if (p.rest) assert.equal(p.rest, `Characters ${at}-${at + p.notes.length} of ${notes.length}. Call get_courses with course_id ${c.id} and notes_from: ${at + p.notes.length} for the rest.`);
    at += p.notes.length;
  }
  assert.equal(pages.map((p) => p.notes).join(""), notes, "every character, in order, none twice");
  const firstTwo = pages[0].notes + pages[1].notes;
  for (const line of ["L166", "L167", "L180", "L193", "L194"]) assert.ok(firstTwo.includes(`\n${line} `), `${line}, which the verifier saw skipped, is on page 1 or 2`);
});

test("a course whose notes fit one page still pages when its assessments leave too little room", () => {
  const notes = "Week 1: intro. ".repeat(700).trim(); // 10.5k: one page on its own
  const c = repo.insert<Course>("courses", { code: "GAP997H5 F", name: "Short notes course", notes });
  for (let k = 1; k <= 14; k++) repo.insert("assessments", { course_id: c.id, kind: "quiz", title: `Quiz ${k}`, due_at: `2026-12-${String(k).padStart(2, "0")}`, weight: 2, notes: "Covers the week's reading. ".repeat(25) });
  const pages = readAllNotes(c.id);
  assert.ok(pages.length >= 2);
  assert.equal(pages.map((p) => p.notes).join(""), notes);
  assert.ok(pages.every((p) => !/more characters not shown/.test(p.notes)));
});

test("capToolResult: a page it must still cut ends at the cut, and its rest note moves back with it", () => {
  const text = "abcdefghij".repeat(3000); // 30k
  const page = text.slice(12000, 24000);
  const rest = `Characters 12000-24000 of 30000. Call get_courses with course_id 9 and notes_from: 24000 for the rest.`;
  const out = JSON.parse(capToolResult([{ id: 9, notes: page, notes_rest: rest, policy: "p".repeat(9000) }], RESULT_CHARS)) as { notes: string; notes_rest: string; policy: string }[];
  const kept = out[0].notes;
  assert.ok(kept.length < page.length && page.startsWith(kept), "the start of the page, as it was");
  assert.doesNotMatch(kept, /more characters not shown/);
  assert.equal(out[0].notes_rest, `Characters 12000-${12000 + kept.length} of 30000. Call get_courses with course_id 9 and notes_from: ${12000 + kept.length} for the rest.`);
  assert.ok(JSON.stringify(out).length <= RESULT_CHARS);
  // A text that is not a page still says how much is left out.
  const plain = JSON.parse(capToolResult([{ id: 1, notes: page, policy: "p".repeat(9000) }], RESULT_CHARS)) as { notes: string }[];
  assert.match(plain[0].notes, /more characters not shown\]$/);
});

test("get_content pages a long script around the item's other fields too", () => {
  const script = Array.from({ length: 900 }, (_, i) => `Beat ${i}: say the thing.`).join("\n");
  const item = repo.insert<{ id: number }>("content_items", { title: "Long video", script, notes: "Shot list and b-roll ideas. ".repeat(320) });
  const parts: string[] = [];
  let from = 0;
  for (let guard = 0; guard < 20; guard++) {
    const sent = capToolResult(executeTool("get_content", { id: item.id, script_from: from }).result, RESULT_CHARS);
    const row = (JSON.parse(sent) as { script: string; script_rest?: string; notes: string }[])[0];
    assert.ok(sent.length <= RESULT_CHARS);
    assert.doesNotMatch(row.script, /more characters not shown/);
    parts.push(row.script);
    if (!row.script_rest) break;
    from = Number(/script_from: (\d+) for the rest\.$/.exec(row.script_rest)![1]);
  }
  assert.equal(parts.join(""), script);
});

// ---------- Regression: a short reply to the thread's last question reached the model alone ----------

const sqliteAgo = (ms: number) => new Date(Date.now() - ms).toISOString().slice(0, 19).replace("T", " ");
const addAt = (role: "user" | "assistant", content: string, agoMs: number) =>
  db().prepare(`INSERT INTO chat_messages (role, content, created_at) VALUES (?, ?, ?)`).run(role, content, sqliteAgo(agoMs));
const textOf = (m: { content: unknown }) => (m.content as { text: string }[])[0].text;

test("with nothing from the last hours, the thread's last exchange still goes, stamped with its day", async () => {
  repo.clearChat();
  const H = 3_600_000;
  addAt("user", "What should I do with the ZamonPrep project?", 34 * H);
  addAt("assistant", "Old advice from two days ago.", 34 * H - 60_000);
  addAt("user", "I want to ship ZamonPrep this month.", 33 * H);
  addAt("assistant", "Want me to break the project into tasks and plan your weekend?", 33 * H - 60_000);

  const h = historyMessages();
  assert.equal(h.length, 2, "only the last exchange, not the older turns before it");
  assert.equal(textOf(h[0]), `${turnStamp(new Date(Date.now() - 33 * H))} I want to ship ZamonPrep this month.`);
  assert.equal(textOf(h[1]), "Want me to break the project into tasks and plan your weekend?");
  assert.deepEqual((h[1].content as { cache_control?: unknown }[])[0].cache_control, { type: "ephemeral" });

  script({ content: [{ type: "text", text: "Here's the breakdown." }], stop: "end_turn" });
  await runTurn("yes", "chat", () => {});
  const sent = calls[0].messages;
  assert.equal(sent.length, 3, "the question 'yes' answers, then 'yes'");
  assert.equal(textOf(sent[1] as { content: unknown }), "Want me to break the project into tasks and plan your weekend?");

  // Once this session has turns of its own, the window is those turns again.
  const after = historyMessages();
  assert.deepEqual(after.map(textOf).map((t) => t.replace(/^\[[^\]]+\] /, "")), ["yes", "Here's the breakdown."]);

  // A thread that ends on a reply with no question before it in reach sends nothing.
  repo.clearChat();
  addAt("assistant", "A stray reply.", 30 * H);
  assert.deepEqual(historyMessages(), []);
});

// ---------- Regression: the runtime tests in the offline env ----------

test("the ai_runtime tests treat an empty key as no key and never wait unbounded on a request", () => {
  const src = fs.readFileSync("tests/audit-ai_runtime.test.ts", "utf8");
  assert.doesNotMatch(src, /ANTHROPIC_API_KEY \?\?=/, "?\\?= keeps the offline env's empty key, and every turn is turned away");
  assert.match(src, /if \(!process\.env\.ANTHROPIC_API_KEY\) process\.env\.ANTHROPIC_API_KEY = "test-key";/);
  assert.doesNotMatch(src, /^\s*await (first|again);$/m, "a request that never goes out fails the test instead of hanging the file");
});
