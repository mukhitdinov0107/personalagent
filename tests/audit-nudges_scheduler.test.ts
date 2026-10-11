import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { assistantErrorSentence } from "../src/lib/ai/errors";
import { runTurn } from "../src/lib/ai/orchestrator";
import { db } from "../src/lib/db";
import { addNotification, clipWords, expireNotifications, listNotifications, runNotificationRules } from "../src/lib/notify";
import { detectPatterns } from "../src/lib/patterns";
import { saveAutomation, saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { noteAppSeen, tick, type RunTurn } from "../src/lib/scheduler";
import type { Assessment, Course, Task } from "../src/lib/types";

// Inbox nudges and the scheduler (audit Oct 2026, nudges_scheduler): graded work weighted by its
// share of the grade, the day's cap on the local day, the morning plan's gates and honest failures,
// the weekly review's catch-up, and assistant error sentences. Times are fixed in October 2026 in a
// zone west of UTC, where UTC midnight falls at 20:00 local; no real assistant call is made.
process.env.TZ = "America/Toronto";
process.env.ANTHROPIC_API_KEY = "test-key";

// Every request the SDK makes lands here (installed before the client is first built).
let respond: (url: string, init?: RequestInit) => Promise<Response> = async () => {
  throw new Error("no network in tests");
};
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => respond(String(input), init)) as typeof fetch;

/** Local October 2026. */
const at = (day: number, h: number, m = 0) => new Date(2026, 9, day, h, m);
const sqlUtc = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
const live = () => listNotifications(100);
const titles = () => live().map((n) => n.title);

function reset() {
  for (const t of ["notifications", "prep_steps", "tasks", "assessments", "courses", "plans", "activity", "events", "settings", "chat_messages"]) db().prepare(`DELETE FROM ${t}`).run();
  saveProfile({ workday_start: "09:00", workday_end: "22:00" });
}

const course = (code: string) => repo.insert<Course>("courses", { code, name: code });
const item = (c: Course, kind: string, title: string, weight: number | null, due_at: string) =>
  repo.insert<Assessment>("assessments", { course_id: c.id, kind, title, weight, due_at, status: "upcoming" });

// ---------- value_real-4, background-1: weighted by grade, projects and assignments included ----------

test("value_real-4: a 20% project and a lab get nudges, a 1% quiz only the day before, and the heaviest goes first", () => {
  reset();
  const cct211 = course("CCT211");
  const cct224 = course("CCT224");
  item(cct211, "quiz", "Week 6 Kahoot Quiz", 1, "2026-10-13T23:59");
  item(cct211, "project", "Project 1", 20, "2026-10-13T23:59");
  item(cct211, "assignment", "Lab 5", 1.36, "2026-10-12T23:59");
  item(cct224, "exam", "Midterm", 25, "2026-10-16");

  runNotificationRules(at(10, 10));
  assert.deepEqual(titles(), ["“Project 1” is due in 3 days"], "Saturday: the project, never the 1% quiz three days out");
  assert.equal(live()[0].body, "20% of CCT211. Nothing on it has been started yet.");

  runNotificationRules(at(11, 10));
  assert.ok(titles().includes("“Lab 5” is due tomorrow"), "an assignment gets the day-before reminder");
  assert.ok(titles().includes("Your CCT224 exam is 5 days away"));
  assert.ok(!titles().some((t) => t.includes("quiz")), "a 1% quiz is quiet two days out");

  runNotificationRules(at(12, 10));
  assert.ok(titles().includes("“Project 1” is due tomorrow"));
  assert.ok(titles().includes("Your CCT211 quiz is 1 day away"), "its one reminder, the day before");

  runNotificationRules(at(13, 10));
  assert.ok(titles().includes("“Project 1” is due today"), "the due day itself");
  assert.ok(!titles().includes("Your CCT211 quiz is today"), "no second reminder for a 1% quiz");
});

test("background-1: a run sends the heaviest drafts first, so the cap holds back a 1% quiz, not a midterm", () => {
  reset();
  const c = course("CCT211");
  item(c, "quiz", "Kahoot", 1, "2026-10-13T23:59");
  item(c, "quiz", "Quiz 2", 2, "2026-10-13T10:00");
  item(c, "project", "Project 1", 20, "2026-10-13T23:59");
  item(c, "exam", "Midterm", 25, "2026-10-14T10:00");
  const first = runNotificationRules(at(12, 10)).map((n) => n.title);
  assert.deepEqual(first, ["“Project 1” is due tomorrow", "Your CCT211 exam is 2 days away", "Your CCT211 quiz is 1 day away"]);
  assert.match(live().find((n) => n.title === "Your CCT211 quiz is 1 day away")?.body ?? "", /^2% of CCT211/, "the 2% quiz, not the 1% one");
  const second = runNotificationRules(at(12, 10, 5)).map((n) => n.body);
  assert.deepEqual(second, ["1% of CCT211. No prep started for “Kahoot” yet."], "the lightest waits for the next run");
});

test("background-1: the nudge names the earliest prep step; prep planned for a later day is on track", () => {
  reset();
  const c = course("CCT224");
  const exam = item(c, "exam", "Midterm", 25, "2026-10-16T10:00");
  // Created last-step first: the old rule named whichever had the highest id.
  repo.insert<Task>("tasks", { title: "Skim the summary sheet", course_id: c.id, assessment_id: exam.id, scheduled_for: "2026-10-15" });
  const first = repo.insert<Task>("tasks", { title: "Review weeks 1 to 3", course_id: c.id, assessment_id: exam.id, scheduled_for: "2026-10-11" });
  runNotificationRules(at(11, 10));
  const n = live().find((x) => x.kind === "exam");
  assert.equal(n?.body, "25% of CCT224. You haven't started “Review weeks 1 to 3” yet.");
  assert.equal(n?.task_id, first.id, "Start 25 min starts the step that comes first");

  const later = item(c, "exam", "Final", 30, "2026-10-18T10:00");
  repo.insert<Task>("tasks", { title: "Plan the final review", course_id: c.id, assessment_id: later.id, scheduled_for: "2026-10-14" });
  runNotificationRules(at(13, 10));
  assert.ok(!live().some((x) => x.key.startsWith(`exam:${later.id}:`)), "its first step is planned for Wednesday: nothing to nudge yet");
});

// ---------- assistant-9: prep linked by course and title ----------

test("assistant-9: an unlinked task in the course that names the item counts as its prep", () => {
  reset();
  const mat = course("MAT 223");
  item(mat, "quiz", "Quiz 2", 10, "2026-10-05T10:00");
  const quiz = item(mat, "quiz", "Quiz 3", 10, "2026-10-12T10:00");
  // Prep for the previous quiz says "quiz" too, but it falls before Quiz 2: not prep for Quiz 3.
  repo.insert<Task>("tasks", { title: "Practice for the quiz", course_id: mat.id, deadline: "2026-10-04", status: "done" });
  const review = repo.insert<Task>("tasks", { title: "Review eigenvalue problems for MAT quiz", course_id: mat.id, deadline: "2026-10-12" });

  runNotificationRules(at(10, 10));
  const n = live().find((x) => x.key === `exam:${quiz.id}:2`);
  assert.equal(n?.body, "10% of MAT 223. You haven't started “Review eigenvalue problems for MAT quiz” yet.", "not “No prep started”");
  assert.equal(n?.task_id, review.id);

  repo.updateTask(review.id, { status: "in_progress" });
  expireNotifications(at(10, 10, 5));
  assert.equal(live().find((x) => x.key === `exam:${quiz.id}:2`), undefined, "started prep answers the nudge");
  db().prepare(`DELETE FROM notifications`).run();
  runNotificationRules(at(11, 10));
  assert.ok(!live().some((x) => x.key.startsWith(`exam:${quiz.id}:`)), "and no new one comes");

  // A task naming the item by title counts with no date at all.
  const other = item(mat, "exam", "Term test", 20, "2026-10-14T10:00");
  repo.insert<Task>("tasks", { title: "Make a cheat sheet for the term test", course_id: mat.id, status: "done" });
  runNotificationRules(at(11, 10, 5));
  assert.ok(!live().some((x) => x.key.startsWith(`exam:${other.id}:`)));
});

test("assistant-9: with no prep the nudge opens the course, where Plan prep is, and never runs the assistant itself", () => {
  reset();
  const c = course("CSC 263");
  item(c, "exam", "Midterm", 25, "2026-10-15T10:00");
  runNotificationRules(at(10, 10));
  const n = live().find((x) => x.kind === "exam");
  assert.equal(n?.url, `/university?panel=course:${c.id}`);
  assert.equal(n?.meta?.ask, undefined, "no Study plan run behind the button");
  const inbox = fs.readFileSync(path.join(__dirname, "../src/components/shell/InboxPanel.tsx"), "utf8");
  assert.match(inbox, /n\.kind === "exam" && !n\.task_id\) \{[\s\S]{0,200}"Open course"/);
  assert.doesNotMatch(inbox, /label: "Study plan"/);
});

// ---------- background-3, assistant-15, code_correctness-13, gapfill-8: the local day's cap ----------

test("background-3: the daily cap counts the local day from the rollover, not from UTC midnight", () => {
  reset();
  const c = course("CSC 263");
  item(c, "exam", "Midterm", 25, "2026-10-14T10:00");
  item(c, "project", "Project", 20, "2026-10-13T23:59");
  const fill = (from: Date) => {
    for (let i = 0; i < 8; i++)
      addNotification({ key: `filler:${from.toISOString()}:${i}`, kind: "habit", title: "Filler" }, new Date(from.getTime() + i * 60_000));
  };

  // Eight nudges by 10:00: none at 20:30, which is past UTC midnight in Toronto.
  fill(at(10, 10));
  assert.deepEqual(runNotificationRules(at(10, 20, 30)), [], "still the same local day, so still capped");

  // Eight sent late in the evening: the next morning starts a new day.
  db().prepare(`DELETE FROM notifications`).run();
  fill(at(10, 21));
  const morning = runNotificationRules(at(11, 9, 30));
  assert.ok(morning.length > 0, "yesterday evening's nudges don't count against today");

  // The plan and the review are not suggestions: they don't use up the day's eight.
  db().prepare(`DELETE FROM notifications`).run();
  for (let i = 0; i < 8; i++) addNotification({ key: `plan:x${i}`, kind: "plan", title: "Your plan for today is ready" }, at(11, 9, i));
  assert.ok(runNotificationRules(at(11, 10)).length > 0);
});

// ---------- background-14: the free-window nudge ----------

test("background-14: a free window never names the same task twice a day, comes at most twice, and never during a planned block", () => {
  reset();
  const essay = repo.createTask({ title: "Draft the essay outline", priority: 2, estimate_min: 50 });
  const free = () => live().filter((n) => n.kind === "free_window");
  /** Free-window nudges sent since the morning of `day` (dismissed ones too). */
  const sentFrom = (day: number) =>
    (db().prepare(`SELECT COUNT(*) n FROM notifications WHERE kind = 'free_window' AND created_at >= ?`).get(sqlUtc(at(day, 4))) as { n: number }).n;

  runNotificationRules(at(10, 9));
  assert.equal(free().length, 1);
  assert.equal(free()[0].task_id, essay.id);
  runNotificationRules(at(10, 12, 1));
  assert.equal(free().length, 1, "three hours on, the same task again says nothing new");

  const urgent = repo.createTask({ title: "Email the TA", priority: 1, estimate_min: 15, deadline: "2026-10-10" });
  runNotificationRules(at(10, 12, 2));
  assert.equal(free().at(0)?.task_id, urgent.id, "a different top task may be named");
  repo.createTask({ title: "Read chapter 4", priority: 1, deadline: "2026-10-10" });
  repo.updateTask(urgent.id, { status: "done" });
  runNotificationRules(at(10, 15, 5));
  assert.equal(sentFrom(10), 2, "at most two a day");

  // The next day, inside a planned block: the plan already says what this hour is for.
  repo.savePlan("2026-10-11", [{ start: "09:00", end: "10:30", title: "Draft the essay outline", kind: "focus", task_id: essay.id }]);
  runNotificationRules(at(11, 9, 30));
  assert.equal(sentFrom(11), 0);
  runNotificationRules(at(11, 10, 30));
  assert.equal(sentFrom(11), 1, "once the block ends");

  // In class (an event, as classes are): the shared free window starts after it, so no nudge now.
  repo.insert("events", { title: "CSC 263 lecture", kind: "class", start_at: "2026-10-12T09:00", end_at: "2026-10-12T11:00" });
  runNotificationRules(at(12, 9, 30));
  assert.equal(sentFrom(12), 0);
});

// ---------- background-11, background-13: expiry and clipping ----------

test("background-11: “Your plan for today is ready” goes at the day's end; a review notice after a week", () => {
  reset();
  addNotification({ key: "plan:2026-10-10", kind: "plan", title: "Your plan for today is ready", url: "/" }, at(10, 9));
  addNotification({ key: "weekly:2026-10-05", kind: "review", title: "Your weekly review is ready", url: "/ai" }, at(11, 18));
  expireNotifications(at(11, 1, 30));
  assert.ok(live().some((n) => n.key === "plan:2026-10-10"), "01:30 is still Saturday night, before the 04:00 rollover");
  expireNotifications(at(11, 9));
  assert.equal(live().find((n) => n.key === "plan:2026-10-10"), undefined, "Sunday morning: Saturday's 'today' no longer holds");
  expireNotifications(at(17, 18));
  assert.ok(live().some((n) => n.key === "weekly:2026-10-05"));
  expireNotifications(at(18, 18, 30));
  assert.equal(live().find((n) => n.key === "weekly:2026-10-05"), undefined, "the next week's review is due");
});

test("background-13: bodies are cut at a word boundary with an ellipsis", () => {
  const reply =
    "Top priority today: the Pygame project. It's 20% of CCT211, it's due Tuesday, and nothing was tracked. I overrode the engine, which ranked the CCT224 review first, because the project is bigger.";
  const body = clipWords(reply, 160);
  assert.ok(body.length <= 160);
  assert.ok(body.endsWith("…"));
  assert.ok(reply.startsWith(body.slice(0, -1)), "a prefix of the text");
  assert.ok(/\s/.test(reply[body.length - 1]), "never mid-word: the cut falls before a space");
  assert.equal(clipWords("“Review weeks 1 to 3 and the summary sheet for the midterm”", 30), "“Review weeks 1 to 3 and the…”", "a quote it opens is closed");
  assert.equal(clipWords("Short line", 160), "Short line");
});

// ---------- the scheduler ----------

type Call = { text: string; mode: string };

/** A stand-in for the assistant: saves a plan or a review, fails with a sentence, or only replies. */
function assistant(behave: (call: Call, now: Date) => "plan" | "review" | "fail" | "reply") {
  const calls: Call[] = [];
  let clock = new Date();
  const run: RunTurn = async (text, mode, emit) => {
    const call = { text, mode };
    calls.push(call);
    const what = behave(call, clock);
    if (what === "plan") {
      const day = /\d{4}-\d{2}-\d{2}/.exec(text)?.[0] ?? `2026-10-${String(clock.getDate()).padStart(2, "0")}`;
      repo.savePlan(day, [{ start: "10:00", end: "11:00", title: "Project 1", kind: "focus" }], "Top priority today: Project 1, 20% of CCT211.");
      return "**Top priority today: Project 1.**";
    }
    if (what === "review") {
      repo.logActivity({ kind: "review_weekly", summary: "A quiet week: the labs done, the project not started." }, sqlUtc(clock));
      return "Saved your weekly review.";
    }
    if (what === "fail") {
      const sentence = "The assistant is busy right now. Try again in a few minutes.";
      emit({ type: "error", error: sentence });
      return sentence;
    }
    return "Which course should come first today?";
  };
  return { calls, tickAt: (now: Date) => ((clock = now), tick(now, run)) };
}

function schedulerReset() {
  reset();
  saveAutomation({ auto_plan: true, weekly_review: true, weekly_review_day: 0, weekly_review_time: "18:00", notifications: true });
  // A student who imported syllabi and typed no tasks: 45 items, 0 tasks, 0 events in the real data.
  item(course("CCT211"), "project", "Project 1", 20, "2026-10-13T23:59");
}

test("background-7, background-6: the morning plan runs for upcoming graded work alone, and only when the app was opened lately", async () => {
  schedulerReset();
  const a = assistant(() => "plan");
  await a.tickAt(at(10, 9, 5));
  assert.equal(a.calls.length, 0, "never opened: no paid run");

  noteAppSeen(at(10, 9, 7));
  await a.tickAt(at(10, 9, 10));
  assert.deepEqual(a.calls, [{ text: "Plan my day.", mode: "plan" }], "a project due in three days is something to plan");
  const ready = live().find((n) => n.key === "plan:2026-10-10");
  assert.equal(ready?.title, "Your plan for today is ready");
  assert.equal(ready?.body, "Top priority today: Project 1, 20% of CCT211.", "the plan's own summary");
  assert.equal(ready?.expires_at, "2026-10-11T04:00", "it ends with the day");

  await a.tickAt(at(10, 9, 15));
  assert.equal(a.calls.length, 1, "once a day");
  // Three days without opening the app: the plan is skipped.
  await a.tickAt(at(13, 9, 10));
  assert.equal(a.calls.length, 1);
});

test("background-5: the plan runs early in the workday, never at 21:55", async () => {
  schedulerReset();
  const a = assistant(() => "plan");
  noteAppSeen(at(11, 8));
  await a.tickAt(at(11, 21, 55));
  assert.equal(a.calls.length, 0, "five minutes of workday left");
  await a.tickAt(at(11, 14, 5));
  assert.equal(a.calls.length, 0, "after five hours of a 09:00 to 22:00 day");
  noteAppSeen(at(12, 8));
  await a.tickAt(at(12, 13, 55));
  assert.equal(a.calls.length, 1, "a late first start around midday still plans");
});

test("background-4: with overnight hours the plan belongs to the workday, not to midnight", async () => {
  schedulerReset();
  saveProfile({ workday_start: "10:00", workday_end: "02:00" });
  const a = assistant(() => "plan");
  noteAppSeen(at(12, 23));
  await a.tickAt(at(13, 0, 5));
  assert.equal(a.calls.length, 0, "00:05 is still Monday's workday; Tuesday's plan waits for 10:00");
  assert.equal(repo.getPlan("2026-10-13"), undefined);
  await a.tickAt(at(13, 10, 5));
  assert.deepEqual(a.calls.map((c) => c.text), ["Plan my day."]);
  assert.ok(repo.getPlan("2026-10-13"));
});

test("background-2: a failed plan is told as one, with one retry later that morning", async () => {
  schedulerReset();
  let fail = true;
  const a = assistant(() => (fail ? "fail" : "plan"));
  noteAppSeen(at(10, 9));
  await a.tickAt(at(10, 9, 5));
  assert.equal(a.calls.length, 1);
  assert.equal(live().find((n) => n.key === "plan:2026-10-10"), undefined, "never 'ready' without a plan");
  const failed = live().find((n) => n.key === "plan_failed:2026-10-10");
  assert.equal(failed?.title, "Couldn't make today's plan");
  assert.equal(failed?.body, "The assistant is busy right now. Try again in a few minutes. Trying again at 09:50.");
  assert.deepEqual(failed?.meta?.ask, { label: "Plan my day", message: "Plan my day.", mode: "plan" }, "its action plans the day");

  await a.tickAt(at(10, 9, 45));
  assert.equal(a.calls.length, 1, "not before the retry's time");
  fail = false;
  await a.tickAt(at(10, 9, 50));
  assert.equal(a.calls.length, 2, "the one retry");
  assert.ok(live().some((n) => n.key === "plan:2026-10-10"), "ready once the plan exists");
  assert.equal(live().find((n) => n.key === "plan_failed:2026-10-10"), undefined, "the failure no longer holds");

  // Failing twice: the second says no more tries, and none comes.
  schedulerReset();
  const b = assistant(() => "fail");
  noteAppSeen(at(11, 9));
  await b.tickAt(at(11, 9, 5));
  await b.tickAt(at(11, 9, 50));
  await b.tickAt(at(11, 10, 40));
  assert.equal(b.calls.length, 2);
  assert.equal(live().find((n) => n.key === "plan_failed:2026-10-11")?.body, "The assistant is busy right now. Try again in a few minutes.");

  // A reply that saved no plan is not 'ready' either, and isn't retried on its own.
  schedulerReset();
  const c = assistant(() => "reply");
  noteAppSeen(at(12, 9));
  await c.tickAt(at(12, 9, 5));
  await c.tickAt(at(12, 10, 0));
  assert.equal(c.calls.length, 1);
  assert.equal(live().find((n) => n.key === "plan_failed:2026-10-12")?.body, "The assistant replied without saving a plan. Its answer is in the Assistant.");
});

test("background-10: a day another server already claimed is not planned again", async () => {
  schedulerReset();
  const a = assistant(() => "plan");
  noteAppSeen(at(10, 9));
  repo.setSetting("auto_plan_last", "2026-10-10"); // the other process's claim
  repo.setSetting("prep_last", "2026-10-10");
  await a.tickAt(at(10, 9, 5));
  assert.equal(a.calls.length, 0);
});

test("verifier regression: over-planning counts the person's plans, never the morning plans the scheduler made", async () => {
  schedulerReset();
  item(course("CCT224"), "exam", "Midterm", 25, "2026-10-23T10:00");
  const a = assistant(() => "plan");
  for (let d = 10; d <= 16; d++) {
    noteAppSeen(at(d, 9));
    await a.tickAt(at(d, 9, 5));
  }
  assert.equal(a.calls.length, 7, "a morning plan every day");
  const own = (db().prepare(`SELECT COUNT(*) n FROM activity WHERE kind = 'plan' AND created_by = 'scheduler'`).get() as { n: number }).n;
  assert.equal(own, 7, "each marked as the scheduler's");
  assert.ok(!detectPatterns().some((s) => s.kind === "over_planning"), "seven plans the scheduler made say nothing about the person");
  assert.ok(!live().some((n) => n.kind === "pattern"), "and no Inbox nudge blames them for it");

  // Re-planning by hand six times with nothing done still reads as planning instead of doing.
  for (let i = 0; i < 6; i++) repo.savePlan("2026-10-16", [{ start: "13:00", end: "14:00", title: "Midterm review", kind: "focus" }], "Re-planned.");
  assert.equal(detectPatterns().find((s) => s.kind === "over_planning")?.title, "6 plans, 0 tasks done");
});

test("gapfill-7: a weekly review run by hand on Saturday stands in for Sunday's", async () => {
  schedulerReset();
  const a = assistant(() => "review");
  noteAppSeen(at(18, 9));
  repo.logActivity({ kind: "task_completed", summary: "Lab 5" }, sqlUtc(at(16, 12)));
  repo.logActivity({ kind: "review_weekly", summary: "Reviewed by hand." }, sqlUtc(at(17, 15)));
  await a.tickAt(at(18, 18, 5));
  assert.equal(a.calls.filter((c) => c.mode === "weekly").length, 0, "no second paid review that week");
  assert.equal(repo.getSetting("weekly_review_last"), "2026-10-12");
});

test("background-17, background-6: a missed weekly review catches up within three days; an idle week has none", async () => {
  schedulerReset();
  const a = assistant(() => "review");
  noteAppSeen(at(16, 9));
  repo.logActivity({ kind: "task_completed", summary: "Lab 5" }, sqlUtc(at(15, 12)));
  // Off all Sunday evening; the first tick is Monday morning.
  await a.tickAt(at(19, 9, 5));
  assert.deepEqual(
    a.calls.filter((c) => c.mode === "weekly").map((c) => c.text),
    ["Run my weekly review for the week ending 2026-10-18."],
  );
  assert.equal(live().find((n) => n.key === "weekly:2026-10-12")?.title, "Your weekly review is ready");

  // Four days late is too late: the next one is Sunday.
  schedulerReset();
  const b = assistant(() => "review");
  noteAppSeen(at(16, 9));
  repo.logActivity({ kind: "task_completed", summary: "Lab 5" }, sqlUtc(at(15, 12)));
  await b.tickAt(at(22, 19));
  assert.equal(b.calls.filter((c) => c.mode === "weekly").length, 0);

  // The app opened, but the only activity is the app's own plans and prep: nothing to review.
  schedulerReset();
  const c = assistant(() => "review");
  noteAppSeen(at(16, 9));
  for (let d = 12; d <= 18; d++) repo.logActivity({ kind: "plan", summary: `Plan for 2026-10-${d}` }, sqlUtc(at(d, 9)));
  repo.logActivity({ kind: "prep_scheduled", summary: "Review weeks 1 to 3" }, sqlUtc(at(14, 9)));
  await c.tickAt(at(18, 18, 5));
  assert.equal(c.calls.filter((x) => x.mode === "weekly").length, 0);
});

test("background-2: a failed weekly review is told as one, retried once, and goes when a review is saved", async () => {
  schedulerReset();
  const a = assistant(() => "fail");
  noteAppSeen(at(18, 9));
  repo.logActivity({ kind: "task_completed", summary: "Lab 5" }, sqlUtc(at(17, 12)));
  await a.tickAt(at(18, 18, 5));
  const failed = live().find((n) => n.key === "weekly_failed:2026-10-12");
  assert.equal(failed?.title, "Couldn't run your weekly review");
  assert.equal(failed?.body, "The assistant is busy right now. Try again in a few minutes. Trying again at 18:50.");
  assert.equal(live().find((n) => n.key === "weekly:2026-10-12"), undefined, "never 'ready' without a review");
  await a.tickAt(at(18, 18, 50));
  await a.tickAt(at(18, 19, 40));
  assert.equal(a.calls.filter((c) => c.mode === "weekly").length, 2, "one retry, then no more");

  // The person runs it from Review: the failure no longer holds.
  repo.logActivity({ kind: "review_weekly", summary: "Reviewed by hand." }, sqlUtc(at(18, 20)));
  expireNotifications(at(18, 20, 5));
  assert.equal(live().find((n) => n.key === "weekly_failed:2026-10-12"), undefined);
});

test("background-6: the app reports it is open through the Inbox's ping", async () => {
  reset();
  const { POST } = await import("../src/app/api/notifications/route");
  const res = await POST(
    new Request("http://127.0.0.1:3100/api/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "seen" }) }),
  );
  assert.deepEqual(await res.json(), { ok: true });
  const seen = Date.parse(repo.getSetting("app_seen_at") ?? "");
  assert.ok(Date.now() - seen < 60_000);
});

// ---------- background-12: error sentences ----------

test("background-12: assistant errors read as sentences, never “(undefined)” or raw JSON", async () => {
  const headers = new Headers();
  assert.equal(assistantErrorSentence(new Anthropic.APIConnectionError({ message: "Connection error." })), "The server couldn't connect to the assistant. Check the internet connection and try again.");
  const overloaded = Anthropic.APIError.generate(529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, "529 Overloaded", headers);
  assert.equal(assistantErrorSentence(overloaded), "The assistant is busy right now. Try again in a few minutes.");
  assert.equal(assistantErrorSentence(Anthropic.APIError.generate(500, {}, "500 boom", headers)), "The assistant had a problem on its side. Try again in a few minutes.");
  assert.match(assistantErrorSentence(Anthropic.APIError.generate(401, {}, "401", headers)), /^The API key was rejected\./);

  // Through a whole turn: an overloaded API (no SDK retry) comes back as the sentence the scheduler posts.
  reset();
  respond = async () =>
    new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), {
      status: 529,
      headers: { "content-type": "application/json", "x-should-retry": "false" },
    });
  const errors: string[] = [];
  const text = await runTurn("Plan my day.", "plan", (e) => {
    if (e.type === "error") errors.push(e.error);
  });
  assert.deepEqual(errors, ["The assistant is busy right now. Try again in a few minutes."]);
  assert.doesNotMatch(text, /undefined|\{|529/);
});

