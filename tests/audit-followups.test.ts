import "./setup";
import "./next-als";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dueWindowText as universityDueWindowText } from "../src/app/university/_components/data";
import { toReceipt } from "../src/components/assistant/humanize";
import { classSource, EventDetails } from "../src/components/calendar/EventPopover";
import { tasksThatFit } from "../src/components/today/FitsPopover";
import { NowBlock } from "../src/components/today/NowBlock";
import { expiryOf } from "../src/components/today/RankingPopover";
import { anthropic } from "../src/lib/ai/model";
import { runTurn, SYSTEM_PROMPT } from "../src/lib/ai/orchestrator";
import { executeToolAsync, toolDefinitionsFor } from "../src/lib/ai/tools";
import { dueWindowText } from "../src/lib/assessmentDates";
import { db } from "../src/lib/db";
import { planAllPrep, prepErrorSentence, reconcilePrep } from "../src/lib/prep";
import * as repo from "../src/lib/repo";
import { buildSnapshot } from "../src/lib/snapshot";
import { addDays, isoDate } from "../src/lib/time";
import type { Assessment, Course, Project, ScoredTask } from "../src/lib/types";

// The Oct 10 2026 audit's last cross-cluster follow-ups: one-shot composer focus, a Stopped
// plan_prep, immediate prep transactions, /welcome's docked composer, the syllabus 503, the Tasks
// ranking line's hours, one tool set for next and explain, the split-task prompt line, one
// dueWindowText, shelved tasks off the Now block, and the class popover's source line.

process.env.ANTHROPIC_API_KEY ??= "test-key";

const ROOT = path.resolve(__dirname, "..");
const APP = "http://127.0.0.1:3100";
const d = (n: number, from = new Date()) => isoDate(addDays(from, n));
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

function reset() {
  for (const t of ["prep_steps", "activity", "plans", "focus_sessions", "tasks", "assessments", "courses", "projects", "goals", "events"])
    db().prepare(`DELETE FROM ${t}`).run();
  db().prepare(`DELETE FROM settings WHERE key IN ('prep_checked_at', 'profile')`).run();
}

/** Runs `fn` with console.error captured, so an expected failure doesn't print and can be counted. */
async function quietly<T>(fn: () => Promise<T>): Promise<{ value: T; logged: unknown[][] }> {
  const logged: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(args);
  try {
    return { value: await fn(), logged };
  } finally {
    console.error = original;
  }
}

// ---------- 1. A focus request moves focus once ----------

test("composer focus: a request is taken once, so a composer that mounts later doesn't take focus on arrival", async () => {
  const { AssistantStore } = await import("../src/components/assistant/store");
  const store = new AssistantStore({ history: async () => [], afterRun: () => {} });
  assert.equal(store.takeFocus(), false, "nothing asked yet");

  // A starter places a draft: the composer on screen takes focus, once.
  store.placeDraft("Plan my day.");
  assert.equal(store.getState().focusNonce, 1, "the nonce still tells the composer to look");
  assert.equal(store.takeFocus(), true, "the first composer to look takes it");
  assert.equal(store.takeFocus(), false, "a docked Assistant mounting later (leaving /ai, a wider window) finds nothing");

  // ⌘J over /ai: focus, keeping the draft; again one composer, once.
  store.focusComposer();
  assert.equal(store.getState().draft, "Plan my day.");
  assert.equal(store.takeFocus(), true);
  assert.equal(store.takeFocus(), false);

  // Two requests before anyone looked are still one move of focus.
  store.focusComposer();
  store.placeDraft("What next?");
  assert.equal(store.takeFocus(), true);
  assert.equal(store.takeFocus(), false);

  // The shared composer and the kit's both claim the request; the composer focuses only on a claim.
  const composer = read("src/components/assistant/Composer.tsx");
  // (Once the key is known: focusAction, tests/audit-confirm-design_perf.test.ts.)
  assert.match(composer, /if \(takeFocus && !takeFocus\(\)\) return "none";/);
  assert.match(composer, /const action = focusAction\(\{/);
  assert.match(composer, /focusNonce=\{thread\.focusNonce\}\s*takeFocus=\{thread\.takeFocus\}/);
  assert.match(read("src/components/assistant/AssistantKit.tsx"), /focusNonce=\{thread\.focusNonce\}\s*takeFocus=\{thread\.takeFocus\}/);
});

// ---------- 2. A Stopped plan_prep, and prep's transactions ----------

test("plan_prep stopped by the person reads 'Stopped before it finished.' and ends at the course it reached", async () => {
  reset();
  assert.equal(prepErrorSentence(new Anthropic.APIUserAbortError()), "Stopped before it finished.");
  assert.equal(prepErrorSentence(new Error("boom")), "Couldn't plan prep. Try again.", "other failures read as before");

  const now = new Date();
  const courses = ["CCT211", "CCT203", "CSC263"].map((code, i) => {
    const c = repo.insert<Course>("courses", { code, name: `Course ${code}` });
    repo.insert<Assessment>("assessments", { course_id: c.id, kind: "exam", title: `Midterm ${i + 1}`, weight: 25, due_at: `${d(10 + i, now)}T10:00` });
    return c;
  });

  // Each course's request ends as the Stop ends it: model.ts underStop makes it a user abort.
  const messages = anthropic().beta.messages as unknown as { parse: unknown };
  const original = messages.parse;
  let requests = 0;
  messages.parse = async () => {
    requests++;
    throw new Anthropic.APIUserAbortError();
  };
  try {
    const { value: runs, logged } = await quietly(() => planAllPrep(now));
    assert.equal(requests, 1, "no request for the courses after the Stop");
    assert.equal(runs.length, 1);
    assert.equal(runs[0].error, "Stopped before it finished.");
    assert.deepEqual(logged, [], "a Stop is not logged as an error, once per course or at all");

    // The receipt, for every course at once and for one course.
    const all = await quietly(() => executeToolAsync("plan_prep", {}));
    assert.deepEqual(all.value.result, { error: "Stopped before it finished." });
    const one = await quietly(() => executeToolAsync("plan_prep", { course_id: courses[1].id }));
    assert.equal(one.value.ok, false);
    assert.deepEqual(one.value.result, { error: "Stopped before it finished." }, "not the SDK's “Request was aborted.”");
    assert.deepEqual([...all.logged, ...one.logged], []);
    for (const o of [all.value, one.value])
      assert.equal(toReceipt({ tool: o.tool, ok: o.ok, summary: o.summary, result: o.result }).text, "Couldn't plan prep: stopped before it finished");
    assert.equal(requests, 3);
  } finally {
    messages.parse = original;
  }
});

test("reconcilePrep reads, then writes, in immediate transactions (no SQLITE_BUSY_SNAPSHOT beside a second server)", () => {
  reset();
  const now = new Date();
  const c = repo.insert<Course>("courses", { code: "CCT211", name: "UI Programming" });
  const a = repo.insert<Assessment>("assessments", { course_id: c.id, kind: "exam", title: "Midterm", weight: 25, due_at: `${d(9, now)}T10:00` });
  db()
    .prepare(`INSERT INTO prep_steps (assessment_id, position, title, days_before, estimate_min, energy) VALUES (?, 0, 'Practice midterm', 3, 60, 'high')`)
    .run(a.id);

  // Every transaction reconcilePrep opens (not a savepoint inside one) says how it began.
  const conn = db();
  const real = conn.transaction.bind(conn);
  const began: string[] = [];
  type Txn = ((...args: unknown[]) => unknown) & Record<"deferred" | "immediate" | "exclusive", (...args: unknown[]) => unknown>;
  const wrap = (t: Txn, mode: "default" | "deferred" | "immediate" | "exclusive") => (...args: unknown[]) => {
    if (!conn.inTransaction) began.push(mode);
    return mode === "default" ? t(...args) : t[mode](...args);
  };
  (conn as unknown as { transaction: unknown }).transaction = (fn: (...args: unknown[]) => unknown) => {
    const t = real(fn) as unknown as Txn;
    return Object.assign(wrap(t, "default"), { deferred: wrap(t, "deferred"), immediate: wrap(t, "immediate"), exclusive: wrap(t, "exclusive") });
  };
  try {
    const open = { due_at: a.due_at, status: "upcoming" as const, grade: null };
    reconcilePrep(open, { id: a.id, ...open, due_at: `${d(12, now)}T10:00` }, now); // a new date: steps move
    reconcilePrep(open, { id: a.id, ...open, status: "done" }, now); // done: prep retires
    reconcilePrep({ ...open, status: "done" }, { id: a.id, ...open }, now); // un-marked: prep comes back
  } finally {
    delete (conn as unknown as { transaction?: unknown }).transaction;
  }
  assert.ok(began.length >= 3, `each edit wrote: ${began.join(", ")}`);
  assert.deepEqual([...new Set(began)], ["immediate"], "never a deferred read-then-write");
});

// ---------- 3. /welcome docks the composer as /ai does ----------

test("/welcome publishes its docked composer's height, so toasts clear Send", () => {
  const src = read("src/app/welcome/_components/WelcomeView.tsx");
  assert.match(src, /import \{ AssistantComposer, useComposerHeight \} from "@\/components\/assistant\/Composer";/);
  // The dock mounts with the interview, after the page: its own component, so the hook sees its ref.
  assert.match(src, /function ComposerDock\([^)]*\) \{\s*const dock = useRef<HTMLDivElement>\(null\);\s*useComposerHeight\(dock\);\s*return \(\s*<div ref=\{dock\} className="sticky bottom-0/);
  assert.match(src, /<ComposerDock>[\s\S]*<AssistantComposer[\s\S]*<\/ComposerDock>/);
});

// ---------- 4. The syllabus 503 says it plainly ----------

test("syllabus import without a key: a plain sentence, worded as the chat's, no variable names", async () => {
  const saved = { key: process.env.ANTHROPIC_API_KEY, token: process.env.ANTHROPIC_AUTH_TOKEN };
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  try {
    const syllabus = await (await import("../src/app/api/syllabus/route")).POST(new Request(`${APP}/api/syllabus`, { method: "POST" }));
    assert.equal(syllabus.status, 503);
    const { error } = (await syllabus.json()) as { error: string };
    assert.equal(error, "Syllabus import needs the assistant. Add your API key in Settings.");
    assert.doesNotMatch(error, /ANTHROPIC|\.env|[A-Z]+_[A-Z]+|—/);

    const chat = await (await import("../src/app/api/chat/route")).POST(
      new Request(`${APP}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "hi" }) }),
    );
    assert.equal(chat.status, 503);
    const chatError = ((await chat.json()) as { error: string }).error;
    const tail = (s: string) => s.split(". ").at(-1);
    assert.equal(tail(error), tail(chatError), "the same instruction as /api/chat and the composer's offline line");
  } finally {
    if (saved.key !== undefined) process.env.ANTHROPIC_API_KEY = saved.key;
    if (saved.token !== undefined) process.env.ANTHROPIC_AUTH_TOKEN = saved.token;
  }
});

// ---------- 5. The Tasks ranking line knows the hours ----------

test("Tasks' ranking line passes the profile's hours, so a free time set after the workday says when it resets", () => {
  const src = read("src/app/tasks/_components/RankingLine.tsx");
  assert.match(src, /<RankingPopover[\s\S]*?\bhours=\{hours\}[\s\S]*?\/>/);
  // What the hours buy: with no window left after the workday, the value lasts to the rollover.
  const hours = { workday_start: "09:00", workday_end: "22:00", day_rollover: null };
  const evening = new Date(2026, 9, 14, 23, 0);
  assert.equal(expiryOf(null, undefined, evening), null, "without hours: unknown, “Resets tomorrow.”");
  assert.equal(expiryOf(null, hours, evening), "2026-10-15T04:00", "with them: “Resets at 04:00.”");
});

// ---------- 6. and 7. One tool set and one system prompt for What next and Why this one? ----------

test("explain offers exactly next's tools, and both send the same tools and system bytes", async () => {
  assert.deepEqual(toolDefinitionsFor("explain"), toolDefinitionsFor("next"));
  assert.equal(toolDefinitionsFor("explain"), toolDefinitionsFor("next"), "the same array, so cacheTtl counts them as one prefix");
  assert.ok(toolDefinitionsFor("explain").some((t) => t.name === "break_down_task"));
  assert.notEqual(toolDefinitionsFor("plan"), toolDefinitionsFor("next"));

  const messages = anthropic().beta.messages as unknown as { stream: unknown };
  const original = messages.stream;
  const sent: { system: unknown; tools: unknown; output_config: unknown; mode: string }[] = [];
  messages.stream = (params: { system: unknown; tools: unknown; output_config: unknown; messages: { content: { text?: string }[] }[] }) => {
    const mode = /<mode>([\s\S]*?)<\/mode>/.exec(params.messages.at(-1)!.content.map((b) => b.text ?? "").join(""))?.[1] ?? "";
    sent.push(structuredClone({ system: params.system, tools: params.tools, output_config: params.output_config, mode }));
    const message = {
      model: "claude-sonnet-5-5",
      role: "assistant",
      content: [{ type: "text", text: "Because it's due first." }],
      stop_reason: "end_turn",
      usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    };
    const stream: { on(): unknown; currentMessage: typeof message; finalMessage(): Promise<typeof message> } = {
      on: () => stream,
      currentMessage: message,
      finalMessage: async () => message,
    };
    return stream;
  };
  try {
    await runTurn("What should I do next?", "next", () => {});
    await runTurn("Why is this one first?", "explain", () => {});
  } finally {
    messages.stream = original;
  }
  assert.equal(sent.length, 2);
  assert.notEqual(sent[0].mode, sent[1].mode, "the mode notes differ, in the user turn");
  assert.deepEqual(sent[1].tools, sent[0].tools, "identical tools");
  assert.deepEqual(sent[1].system, sent[0].system, "identical system block, cache_control included");
  assert.deepEqual(sent[1].output_config, sent[0].output_config);
});

test("the system prompt says how to split an existing task", () => {
  assert.match(
    SYSTEM_PROMPT,
    /to split an existing task into smaller steps, use break_down_task, never separate creates, and never make a step depend on the task it replaces\./,
  );
});

// ---------- 8. One dueWindowText ----------

test("University's dueWindowText is lib/assessmentDates's", () => {
  assert.equal(universityDueWindowText, dueWindowText);
  assert.equal(universityDueWindowText({ due_window: "2026-10-19/2026-10-23" }), "Oct 19–23");
  assert.equal(universityDueWindowText({ due_window: "2026-10-30/2026-11-02" }), "Oct 30 – Nov 2");
  assert.equal(universityDueWindowText({ due_window: null }), null);
  assert.equal(universityDueWindowText({ due_window: "Oct 19 to 23" }), null);
});

// ---------- 9. Work from an archived or done project never leads ----------

test("shelved tasks (archived or done project) never lead: snapshot.next, the Now block's pick, its plan slot, What fits", () => {
  reset();
  const now = new Date(2026, 9, 14, 11, 0); // Wednesday 11:00, inside the default workday
  const archived = repo.insert<Project>("projects", { name: "Old startup", status: "archived" });
  const done = repo.insert<Project>("projects", { name: "Finished course project", status: "done" });
  const shelved = repo.createTask({ title: "Polish the old landing page", project_id: archived.id, priority: 1, estimate_min: 30, deadline: d(0, now) });
  repo.createTask({ title: "Tidy the final report", project_id: done.id, priority: 1, estimate_min: 20 });

  // Only shelved work open: nothing is next.
  assert.equal(buildSnapshot(now).next, null);

  const live = repo.createTask({ title: "Email the TA about the lab", priority: 4, estimate_min: 15 });
  const snap = buildSnapshot(now);
  assert.equal(snap.next?.id, live.id);
  const top = snap.topTasks as ScoredTask[];
  assert.ok(top.find((t) => t.id === shelved.id)?.shelved, "still listed, last, for its project and Tasks");
  assert.equal(top.at(-1)?.shelved, true);

  const nowTitle = (s: typeof snap) => {
    const html = renderToStaticMarkup(createElement(NowBlock, { snapshot: s, shell: null, now, shortcuts: false }));
    const text = html.replace(/<[^>]+>/g, " ");
    return { live: text.includes(live.title), shelved: text.includes(shelved.title), planned: text.includes("Planned for") };
  };
  // A snapshot whose next is a shelved task (made before this rule): the block's own pick skips it.
  const shelvedTask = top.find((t) => t.id === shelved.id)!;
  assert.deepEqual(nowTitle({ ...snap, next: shelvedTask, topTasks: [shelvedTask, ...top.filter((t) => t.id !== shelved.id)] }), {
    live: true,
    shelved: false,
    planned: false,
  });
  // A plan slot made before the project was archived doesn't lead either.
  const plan = { id: 1, date: isoDate(now), blocks: [{ start: "10:30", end: "12:00", title: shelved.title, kind: "task", task_id: shelved.id }], summary: null, created_at: "" };
  assert.deepEqual(nowTitle({ ...snap, plan }), { live: true, shelved: false, planned: false });

  // What fits (and the shorter task a too-short window offers) leaves it out.
  assert.deepEqual(
    tasksThatFit(top, 60, now).map((t) => t.id),
    [live.id],
  );
});

// ---------- 10. A class from a schedule says where it comes from ----------

test("a class made from a course's schedule: “From the CCT211 schedule in University.”, linked to the course", () => {
  const cls = { origin: "syllabus", course_id: 7 };
  const courses = [{ id: 7, code: "CCT211", name: "Fundamentals of User Interface Programming" }];
  assert.deepEqual(classSource(cls, courses), { label: "CCT211", href: "/university?panel=course:7" });
  assert.deepEqual(classSource(cls, null), { label: "course", href: "/university?panel=course:7" }, "before the course list loads");
  assert.deepEqual(classSource({ origin: "syllabus", course_id: 8 }, [{ id: 8, code: null, name: "Linear Algebra" }])?.label, "Linear Algebra");
  assert.equal(classSource({ origin: null, course_id: 7 }, courses), null, "a class typed in by hand");
  assert.equal(classSource({ origin: "syllabus", course_id: null }, courses), null);

  // EventDetails reads the app router (Edit opens the event on Calendar).
  const router = { back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {} };
  const render = (e: Parameters<typeof EventDetails>[0]["event"]) =>
    renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, createElement(EventDetails, { event: e })));
  const event = { id: 1, title: "CCT211 lecture", start_at: "2026-10-14T10:00", end_at: "2026-10-14T12:00", kind: "class", location: null, notes: null, source_id: null, ...cls };
  const line = /<p[^>]*>From the[\s\S]*?<\/p>/.exec(render(event))?.[0] ?? "";
  const link = /<a [^>]*>/.exec(line)?.[0] ?? "";
  assert.match(link, /href="\/university\?panel=course:7"/, "to the course's panel");
  assert.match(link, /class="[^"]*\btext-fg\b[^"]*\bunderline\b/, "an inline link, fg and underlined");
  assert.equal(line.replace(/<[^>]+>/g, ""), "From the course schedule in University.", "server render: the course list isn't loaded yet");
  assert.doesNotMatch(render({ ...event, origin: null, course_id: null }), /From the/);
});

// ---------- 11. Docs ----------

test("DESIGN.md records the follow-ups' behaviour", () => {
  const doc = read("docs/DESIGN.md");
  for (const phrase of [
    "*Erratum, audit Oct 10 (closed projects):* a task whose own project is archived or done is **shelved**",
    "*Erratum, audit Oct 10 (project delete):*",
    "*Erratum, audit Oct 10 (private feed):*",
    "*Erratum, audit Oct 10 (second person):*",
    "brings back the prep that retiring it took (`revivePrep`)",
    "*Erratum, audit Oct 10 (classes):* a class made from its course's schedule",
  ])
    assert.ok(doc.includes(phrase), phrase);
});
