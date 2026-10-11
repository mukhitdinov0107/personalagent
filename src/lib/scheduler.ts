import { assistantErrorSentence } from "./ai/errors";
import { hasApiKey, runTurn, type ChatEvent } from "./ai/orchestrator";
import { syncAllCalendars } from "./calendar";
import { db } from "./db";
import { minutesOfDay, mondayOfDay, shiftDay, workdayOf, type Workday } from "./day";
import { addNotification, clipWords, runNotificationRules } from "./notify";
import { materializePrep, PREP_HORIZON_DAYS } from "./prep";
import { getAutomation, getProfile, type Automation } from "./profile";
import { getPlan, getSetting, setSetting } from "./repo";
import { isoDate, isoDateTime } from "./time";
import type { NotificationMeta } from "./types";

/*
 * Background jobs (docs/DESIGN.md §5.14 Automation): calendar sync, rolling prep, the morning plan,
 * the weekly review and the nudge rules, every five minutes. Paid runs are guarded: they need the
 * app opened lately and something to work on, each claims its day or week atomically (two servers
 * on one database never both run it), a failure is told as one and tried once more (or the notice
 * stops promising it), and only a saved plan or review is announced as ready. Each job runs on its
 * own, so one that throws never stops the others.
 */

const TICK_MS = 5 * 60_000;
const CALENDAR_EVERY_MS = 30 * 60_000;
const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;
/** The morning plan runs in the first half of the workday, and at most this long after it starts. */
const PLAN_WINDOW_MS = 5 * HOUR_MS;
/** A plan or review whose request failed is tried once more, this long after. */
const RETRY_MS = 45 * 60_000;
/** Automatic runs need the app opened this recently: within two days for a plan, the week for a review. */
const PLAN_SEEN_MS = 2 * DAY_MS;
const REVIEW_SEEN_MS = 7 * DAY_MS;
/** A weekly review missed while the computer was off still runs this long after its time. */
const REVIEW_CATCH_UP_MS = 3 * DAY_MS;
/** A weekly review run by hand this close before the scheduled one (or since) stands in for it. */
const REVIEW_COVERS_MS = 3 * DAY_MS;
/** Activity the app writes on its own (plans, prep, reviews, tidying), which says nothing about the person using it. */
const BACKGROUND_KINDS = ["plan", "prep_scheduled", "review_weekly", "syllabus_rules_tidied"];

/** When the app was last open in a browser, as an ISO instant (noteAppSeen). */
const SEEN_KEY = "app_seen_at";

const PLAN_ASK: NonNullable<NotificationMeta["ask"]> = { label: "Plan my day", message: "Plan my day.", mode: "plan" };
const REVIEW_ASK: NonNullable<NotificationMeta["ask"]> = { label: "Weekly review", message: "Run my weekly review.", mode: "weekly" };

declare global {
  var __personalOsScheduler: NodeJS.Timeout | undefined;
}

let running = false;
let lastCalendarSync = 0;

const count = (sql: string, ...params: unknown[]) => (db().prepare(sql).get(...params) as { n: number }).n;
/** SQLite's UTC "YYYY-MM-DD HH:MM:SS", the form created_at is stored in. */
const sqlUtc = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
/** What a failure notice adds while its one retry is booked for `at` (isoDateTime): " Trying again at 09:50." */
const retryNote = (at: string) => ` Trying again at ${at.slice(11, 16)}.`;

// ---------- Guards ----------

/** Records that the app is open in a browser: the Inbox sync's ping while a page is visible. */
export function noteAppSeen(now = new Date()): void {
  setSetting(SEEN_KEY, now.toISOString());
}

/** Whether the app was open within `ms` before `now`. Never seen counts as not lately. */
function seenWithin(now: Date, ms: number): boolean {
  const at = Date.parse(getSetting(SEEN_KEY) ?? "");
  return Number.isFinite(at) && now.getTime() - at <= ms;
}

/** Whether the person did anything the app logs since `from`, leaving out what the app writes on its own. */
function usedSince(from: Date): boolean {
  return count(`SELECT COUNT(*) n FROM activity WHERE created_at >= ? AND kind NOT IN (${BACKGROUND_KINDS.map(() => "?").join(", ")})`, sqlUtc(from), ...BACKGROUND_KINDS) > 0;
}

/**
 * Anything worth planning on `day`: open tasks, events that day, or graded work due within the
 * prep horizon (a student who imported syllabi but hasn't typed tasks yet still gets a plan).
 */
function hasSomethingToPlan(day: string): boolean {
  return (
    count(`SELECT COUNT(*) n FROM tasks WHERE status IN ('todo','in_progress')`) > 0 ||
    count(`SELECT COUNT(*) n FROM events WHERE start_at >= ? AND start_at < ?`, day, shiftDay(day, 1)) > 0 ||
    count(
      `SELECT COUNT(*) n FROM assessments WHERE status = 'upcoming' AND grade IS NULL AND substr(due_at, 1, 10) BETWEEN ? AND ?`,
      day,
      shiftDay(day, PREP_HORIZON_DAYS),
    ) > 0
  );
}

/**
 * The morning plan's window: the first half of the workday, at most PLAN_WINDOW_MS of it. "When your
 * day starts", or around midday after a late start, but never a plan at 21:55 for a day almost over.
 */
function inPlanWindow(at: Date, w: Workday): boolean {
  const into = at.getTime() - w.start.getTime();
  return into >= 0 && at < w.end && into < Math.min((w.end.getTime() - w.start.getTime()) / 2, PLAN_WINDOW_MS);
}

/** The latest weekly review time at or before `now`: the chosen weekday at the chosen time. */
function reviewSlot(now: Date, auto: Automation): Date | null {
  const m = minutesOfDay(auto.weekly_review_time);
  if (m == null) return null;
  const at = (back: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, Math.floor(m / 60), m % 60);
  const back = (now.getDay() - auto.weekly_review_day + 7) % 7;
  return at(back) <= now ? at(back) : at(back + 7);
}

/** Whether a weekly review was saved since `from`, by hand or by the scheduler. */
function reviewedSince(from: Date): boolean {
  return count(`SELECT COUNT(*) n FROM activity WHERE kind = 'review_weekly' AND created_at >= ?`, sqlUtc(from)) > 0;
}

// ---------- Claims ----------

/**
 * Claims a job for a period ("2026-10-10"): true for the one caller that moved `key` to `value`,
 * false when it already held it. One statement, so two servers on one database (next dev and next
 * start) never both run it.
 */
function claim(key: string, value: string): boolean {
  return (
    db()
      .prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value IS NOT excluded.value`,
      )
      .run(key, value).changes === 1
  );
}

/** Books the one retry for `period` at `at`. */
function bookRetry(key: string, period: string, at: Date): void {
  setSetting(key, `${period}@${isoDateTime(at)}`);
}

/** Takes the retry booked under `key` for `period` once its time has come: true for the one caller that took it. */
function takeRetry(key: string, period: string, now: Date): boolean {
  const booked = getSetting(key);
  const [forPeriod, at] = booked?.split("@") ?? [];
  if (!booked || forPeriod !== period || !at || at > isoDateTime(now)) return false;
  return db().prepare(`DELETE FROM settings WHERE key = ? AND value = ?`).run(key, booked).changes === 1;
}

/**
 * A retry whose time has come that this tick didn't take never will: the plan window closed while
 * the computer slept, the plan or a review was made by hand, the automation was turned off. It is
 * dropped, and its failure notice (`notice`:period) stops promising it, keeping the reason and its
 * verb, so the Inbox never says "Trying again at 09:45" all evening.
 */
function dropMissedRetry(key: string, notice: string, now: Date): void {
  const booked = getSetting(key);
  const [period, at] = booked?.split("@") ?? [];
  if (!booked || !at || at > isoDateTime(now)) return;
  if (db().prepare(`DELETE FROM settings WHERE key = ? AND value = ?`).run(key, booked).changes !== 1) return;
  const promise = retryNote(at);
  const row = db().prepare(`SELECT body FROM notifications WHERE key = ?`).get(`${notice}:${period}`) as { body: string | null } | undefined;
  if (row?.body?.endsWith(promise)) db().prepare(`UPDATE notifications SET body = ? WHERE key = ?`).run(row.body.slice(0, -promise.length), `${notice}:${period}`);
}

// ---------- Runs ----------

/** Collects a turn's error sentences (lib/ai/errors), so a failed request is told apart from a reply. */
const errorsInto = (errors: string[]) => (e: ChatEvent) => {
  if (e.type === "error") errors.push(e.error);
};

/** The newest activity row's id: what an automatic turn writes comes after it. */
const lastActivityId = () => count(`SELECT COALESCE(MAX(id), 0) n FROM activity`);

/**
 * Runs an automatic turn, its error sentences collected in `errors`. A failed request comes back
 * as an error event (runTurn catches it); anything else that throws (the context's reads, the
 * thread's writes) is told the same way, so a claimed day or week is never lost without its notice
 * and its retry. The plans it saved after activity row `before` are marked the scheduler's.
 */
async function automaticTurn(run: RunTurn, text: string, mode: string, errors: string[], before: number): Promise<string> {
  try {
    return await run(text, mode, errorsInto(errors), { automatic: true });
  } catch (e) {
    console.error("[scheduler]", e);
    errors.push(assistantErrorSentence(e));
    return "";
  } finally {
    markOwnPlans(before);
  }
}

/**
 * Marks the plans saved since activity row `afterId` (during an automatic turn) as the scheduler's,
 * so over-planning (lib/patterns) counts only the plans the person made.
 */
function markOwnPlans(afterId: number): void {
  db().prepare(`UPDATE activity SET created_by = 'scheduler' WHERE kind = 'plan' AND id > ? AND created_by IS NULL`).run(afterId);
}

/** A plan's summary or a reply's first line as plain words, cut at a word boundary: a notification's body. */
function bodyOf(text: string): string {
  const line = text
    .split("\n")
    .map((l) => l.replace(/[*_`#>]+/g, "").replace(/^\s*(?:[-+]|\d+[.)])\s+/, "").trim())
    .find(Boolean);
  return clipWords(line ?? "", 160);
}

/** Posts a failure, or brings the one already posted for that day or week up to date (after the retry). */
function postFailure(n: Parameters<typeof addNotification>[0], now: Date): void {
  if (!addNotification(n, now)) db().prepare(`UPDATE notifications SET body = ? WHERE key = ?`).run(n.body ?? null, n.key);
}

/**
 * The automatic "Plan my day." for the workday `w`. "Your plan for today is ready" only when a plan
 * was saved for that day; otherwise "Couldn't make today's plan" with the reason and a Plan my day
 * action, and after a failed request one more try RETRY_MS later while the plan window is open.
 */
async function morningPlan(run: RunTurn, now: Date, w: Workday, retry: boolean): Promise<void> {
  const before = lastActivityId();
  const errors: string[] = [];
  const ask = w.day === isoDate(now) ? "Plan my day." : `Plan my day for ${w.day}.`;
  const reply = await automaticTurn(run, ask, "plan", errors, before);
  // The day's end (its rollover): "today" no longer holds after it.
  const until = isoDateTime(w.dayEnd);
  const plan = getPlan(w.day);
  if (plan) {
    addNotification({ key: `plan:${w.day}`, kind: "plan", title: "Your plan for today is ready", body: bodyOf(plan.summary || reply), url: "/", expires_at: until }, now);
    return;
  }
  const next = !retry && errors.length ? new Date(now.getTime() + RETRY_MS) : null;
  const retryAt = next && inPlanWindow(next, w) ? next : null;
  if (retryAt) bookRetry("auto_plan_retry", w.day, retryAt);
  const reason = errors[0] ?? "The assistant replied without saving a plan. Its answer is in the Assistant.";
  postFailure(
    {
      key: `plan_failed:${w.day}`,
      kind: "plan",
      title: "Couldn't make today's plan",
      body: `${reason}${retryAt ? retryNote(isoDateTime(retryAt)) : ""}`,
      url: "/",
      expires_at: until,
      meta: { ask: PLAN_ASK },
    },
    now,
  );
}

/**
 * The automatic weekly review for the week whose review time is `slot`. Announced as ready only
 * when a review was saved; a failure is told, with a Run weekly review action and, after a failed
 * request, one more try RETRY_MS later. A late run says which week it covers.
 */
async function weeklyReview(run: RunTurn, now: Date, slot: Date, week: string, retry: boolean): Promise<void> {
  const before = lastActivityId();
  const errors: string[] = [];
  const late = isoDate(slot) !== isoDate(now);
  const reply = await automaticTurn(run, late ? `Run my weekly review for the week ending ${isoDate(slot)}.` : "Run my weekly review.", "weekly", errors, before);
  // Until the next review is due.
  const until = isoDateTime(new Date(slot.getTime() + 7 * DAY_MS));
  const saved = db().prepare(`SELECT summary FROM activity WHERE kind = 'review_weekly' AND id > ? ORDER BY id DESC LIMIT 1`).get(before) as
    | { summary: string }
    | undefined;
  if (saved) {
    addNotification({ key: `weekly:${week}`, kind: "review", title: "Your weekly review is ready", body: bodyOf(saved.summary || reply), url: "/analytics", expires_at: until }, now);
    return;
  }
  const next = !retry && errors.length ? new Date(now.getTime() + RETRY_MS) : null;
  const retryAt = next && next.getTime() - slot.getTime() <= REVIEW_CATCH_UP_MS ? next : null;
  if (retryAt) bookRetry("weekly_review_retry", week, retryAt);
  const reason = errors[0] ?? "The assistant replied without saving a review. Its answer is in the Assistant.";
  postFailure(
    {
      key: `weekly_failed:${week}`,
      kind: "review",
      title: "Couldn't run your weekly review",
      body: `${reason}${retryAt ? retryNote(isoDateTime(retryAt)) : ""}`,
      url: "/analytics",
      expires_at: until,
      meta: { ask: REVIEW_ASK },
    },
    now,
  );
}

/** Runs one job of a tick: one that throws is logged and never stops the jobs after it. */
async function job(name: string, fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.error(`[scheduler] ${name}`, e);
  }
}

/** How a scheduler run reaches the assistant: lib/ai/orchestrator's runTurn, or a stand-in in tests. */
export type RunTurn = (text: string, mode: string, emit: (e: ChatEvent) => void, opts: { automatic?: boolean }) => Promise<string>;

/** One scheduler pass: calendar sync, rolling prep, morning plan, weekly review, notification rules. */
export async function tick(now = new Date(), run: RunTurn = runTurn) {
  if (running) return;
  running = true;
  try {
    if (Date.now() - lastCalendarSync > CALENDAR_EVERY_MS) {
      lastCalendarSync = Date.now();
      await syncAllCalendars().catch((e) => console.error("[scheduler] calendar sync", e));
    }

    const auto = getAutomation();
    const profile = getProfile();
    const ai = hasApiKey();

    // Prep steps whose day came within two weeks become tasks: once a day, before the morning plan
    // reads the list. No API call. materializePrep is itself safe to run twice.
    await job("prep", () => {
      if (claim("prep_last", isoDate(now))) materializePrep(now);
    });

    // Morning plan: once a day, early in the workday, unless it is planned already, the app hasn't
    // been opened lately or there is nothing to plan. The day is the day model's, so a workday past
    // midnight never plans the next date at 00:05; a failed request gets one more try, at its time
    // or not at all.
    await job("morning plan", async () => {
      const w = workdayOf(now, profile);
      if (ai && auto.auto_plan && w.phase === "workday" && inPlanWindow(now, w) && !getPlan(w.day) && seenWithin(now, PLAN_SEEN_MS) && hasSomethingToPlan(w.day)) {
        const retry = getSetting("auto_plan_last") === w.day;
        if (retry ? takeRetry("auto_plan_retry", w.day, now) : claim("auto_plan_last", w.day)) await morningPlan(run, now, w, retry);
      }
      dropMissedRetry("auto_plan_retry", "plan_failed", now);
    });

    // Weekly review: once a week at the chosen day and time, or on the first tick within three days
    // after it when the computer was off then. A weekly review run by hand around then stands in for
    // it; it needs the app opened and something done that week.
    await job("weekly review", async () => {
      const slot = reviewSlot(now, auto);
      if (ai && auto.weekly_review && slot && now.getTime() - slot.getTime() <= REVIEW_CATCH_UP_MS) {
        const week = mondayOfDay(isoDate(slot));
        const first = getSetting("weekly_review_last") !== week;
        if (reviewedSince(new Date(slot.getTime() - REVIEW_COVERS_MS))) {
          if (first) claim("weekly_review_last", week);
        } else if (
          first
            ? seenWithin(now, REVIEW_SEEN_MS) && usedSince(new Date(slot.getTime() - 7 * DAY_MS)) && claim("weekly_review_last", week)
            : takeRetry("weekly_review_retry", week, now)
        )
          await weeklyReview(run, now, slot, week, !first);
      }
      dropMissedRetry("weekly_review_retry", "weekly_failed", now);
    });

    await job("nudges", () => runNotificationRules(now));
  } catch (e) {
    console.error("[scheduler]", e);
  } finally {
    running = false;
  }
}

export function startScheduler() {
  if (globalThis.__personalOsScheduler) clearInterval(globalThis.__personalOsScheduler);
  globalThis.__personalOsScheduler = setInterval(() => void tick(), TICK_MS);
  setTimeout(() => void tick(), 15_000); // first pass shortly after boot
}

