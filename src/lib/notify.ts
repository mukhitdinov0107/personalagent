import { assessmentOver, dayOfDate, itemDue } from "./assessmentDates";
import { db } from "./db";
import { dayKey, normalizeHm, workdayOf } from "./day";
import { activeSession } from "./focus";
import { fitnessSummary, workoutOnToday } from "./fitness";
import { fmtDuration, pluralize } from "./format";
import { isWorkingTime } from "./freewindow";
import { habitStatuses } from "./habits";
import { leadNow } from "./lead";
import { leadOutranks } from "./lead-rule";
import { detectPatterns } from "./patterns";
import { scoreTasks } from "./priority";
import { getAutomation, getProfile, rankingInputs } from "./profile";
import { eventsBetween, getPlan, list } from "./repo";
import { addDays, calendarDaysUntil, isoDate, isoDateTime } from "./time";
import type { AppNotification, Assessment, Course, NotificationMeta, Task } from "./types";

type Draft = {
  key: string;
  kind: string;
  title: string;
  body?: string;
  url?: string;
  task_id?: number;
  /** Local "YYYY-MM-DDTHH:MM" when the nudge stops being true (a free window's end). */
  expires_at?: string;
  meta?: NotificationMeta;
};

/** A nudge the rules drafted, with how much it matters (STAKE) so a run sends the important ones first. */
type Ranked = Draft & { score: number };

const MAX_PER_RUN = 3;
/** Nudges per day (the day model's day, from rollover to rollover). The plan and review are not nudges. */
const MAX_PER_DAY = 8;

/**
 * What a nudge of each kind is worth, on graded work's scale: an item's share of the grade over its
 * days to go plus one (itemStake), so a 20% project due in three days (5) comes before a free window
 * (3) and a 1% quiz the day before (0.5) after it.
 */
const STAKE: Record<string, number> = { deadline: 4, free_window: 3, habit: 2, avoidance: 2, fitness: 1.5, pattern: 1 };

/** Free-window nudges: at most this many a day, this far apart, and never the same task twice in a day. */
const FREE_PER_DAY = 2;
const FREE_GAP_MS = 3 * 3600_000;

/** Kinds sat at one time (an exam, a quiz, a talk): "is 2 days away". Anything else is handed in: "is due in 3 days". */
const SITTINGS = new Set(["exam", "quiz", "presentation"]);
/** Days before a sitting it is nudged on, and before work to hand in. */
const SITTING_DAYS = [7, 5, 3, 2, 1, 0];
const SUBMISSION_DAYS = [7, 3, 1, 0];
/** Under this share of the grade an item gets one reminder, the day before. */
const MINOR_WEIGHT = 5;

/** SQLite's UTC "YYYY-MM-DD HH:MM:SS", the form created_at is stored in. */
const sqlUtc = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
/** The instant a stored UTC timestamp names. */
const fromSqlUtc = (s: string) => new Date(`${s.trim().replace(" ", "T")}Z`);
const count = (sql: string, ...params: unknown[]) => (db().prepare(sql).get(...params) as { n: number }).n;

/** Whole days from `day` ("YYYY-MM-DD") to a stored date's day: 0 the same day, 1 the next. Null when it isn't a date. */
function daysFrom(day: string, due: string | null | undefined): number | null {
  const to = dayOfDate(due);
  if (!to) return null;
  const utc = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return Math.round((utc(to) - utc(day)) / 86_400_000);
}

/**
 * `text` on one line, cut to at most `max` characters at a word boundary with an ellipsis, so an
 * Inbox row or a system banner never ends mid-word.
 */
export function clipWords(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  const kept = (space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:–—-]+$/, "");
  const open = (kept.match(/“/g) ?? []).length > (kept.match(/”/g) ?? []).length;
  return `${kept}…${open ? "”" : ""}`;
}

type Row = Omit<AppNotification, "meta"> & { meta: string | null };

function readMeta(raw: string | null): NotificationMeta | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as NotificationMeta;
  } catch {
    return null;
  }
}

/** A stored row as the API sends it: meta parsed, and a pattern's signal read from its key for older rows. */
function fromRow(r: Row): AppNotification {
  const meta = readMeta(r.meta);
  const signal = r.kind === "pattern" ? (meta?.signal ?? /^pattern:([a-z_]+):/.exec(r.key)?.[1]) : undefined;
  return { ...r, meta: signal ? { ...meta, signal } : meta };
}

/**
 * Adds a nudge unless one with its key exists (then null). `at` stamps it with the rules' own
 * clock, so the day's cap and same-day expiry read the same time the rules did.
 */
export function addNotification(n: Draft, at?: Date): AppNotification | null {
  const info = db()
    .prepare(
      `INSERT OR IGNORE INTO notifications (key, kind, title, body, url, task_id, expires_at, meta, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
    )
    .run(n.key, n.kind, n.title, n.body ?? null, n.url ?? null, n.task_id ?? null, n.expires_at ?? null, n.meta ? JSON.stringify(n.meta) : null, at ? sqlUtc(at) : null);
  return info.changes ? fromRow(db().prepare(`SELECT * FROM notifications WHERE id = ?`).get(info.lastInsertRowid) as Row) : null;
}

/** Nudges not dismissed, newest first, with their task's status and estimate so a row's verb can match the task. */
export function listNotifications(limit = 30): AppNotification[] {
  const rows = db()
    .prepare(
      `SELECT n.*, t.status AS task_status, t.estimate_min AS task_estimate
         FROM notifications n LEFT JOIN tasks t ON t.id = n.task_id
        WHERE n.dismissed = 0 ORDER BY n.id DESC LIMIT ?`,
    )
    .all(limit) as Row[];
  return rows.map(fromRow);
}

const hm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
/** Monday of `now`'s week, the key pattern nudges are deduped by. */
const weekOf = (now: Date) => isoDate(addDays(now, -((now.getDay() + 6) % 7)));

/**
 * Kinds whose copy only holds on the day it was written ("is 2 days away", "due tomorrow", "Today
 * is light", "Your plan for today is ready"). The day is the day model's, so a nudge sent at 23:30
 * in a workday that runs to 01:00 still holds at 00:30.
 */
const SAME_DAY_KINDS = new Set(["exam", "deadline", "fitness", "habit", "free_window", "plan"]);
/** A weekly review's notification holds until the next one is due. */
const REVIEW_HOLDS_MS = 7 * 86_400_000;

// ---------- Graded work ----------

/** The task fields that tell whether work toward an item has started. */
type Work = Pick<Task, "id" | "title" | "status" | "course_id" | "assessment_id" | "scheduled_for" | "deadline">;

/** Open and finished tasks that may be work toward graded items: linked to one, or in a course. */
function courseWork(): Work[] {
  return db()
    .prepare(
      `SELECT id, title, status, course_id, assessment_id, scheduled_for, deadline FROM tasks
        WHERE status != 'cancelled' AND (assessment_id IS NOT NULL OR course_id IS NOT NULL)`,
    )
    .all() as Work[];
}

/** Every dated item, past ones included: the item before one of the same kind bounds its work. */
function datedItems(): Assessment[] {
  return list<Assessment>("assessments", "due_at IS NOT NULL", [], "due_at ASC");
}

/** Words a task title uses for an item of each kind ("Review eigenvalue problems for MAT quiz"). */
const KIND_WORDS: Record<string, string[]> = {
  exam: ["exam", "midterm", "mid term", "final", "test"],
  quiz: ["quiz"],
  presentation: ["presentation", "talk", "slides"],
  project: ["project"],
  assignment: ["assignment", "homework", "problem set"],
  essay: ["essay", "paper"],
  lab: ["lab"],
};

/** Lowercase words with spaces at both ends, so " quiz " matches the word and never "quizzes". */
const words = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/**
 * Work toward an item, the earliest first: tasks linked to it, and tasks in its course linked to no
 * item that name it, by its title ("Study for Quiz 3"), or by its kind with a date after the course's
 * previous item of that kind and on or before this one ("Review eigenvalue problems for MAT quiz",
 * due the quiz day). Prep made by hand or from the palette often has the course but no link.
 */
function workToward(a: Assessment, work: readonly Work[], items: readonly Assessment[], now: Date): Work[] {
  const due = dayOfDate(itemDue(a, now));
  const title = words(a.title);
  const kindWords = (KIND_WORDS[a.kind] ?? [a.kind]).map(words);
  const after = items
    .filter((x) => x.id !== a.id && x.course_id === a.course_id && x.kind === a.kind)
    .map((x) => dayOfDate(x.due_at))
    .filter((d): d is string => !!d && !!due && d < due)
    .sort()
    .at(-1);
  const names = (t: Work) => {
    const text = words(t.title);
    if (title.trim().length >= 3 && text.includes(title)) return true;
    const day = dayOfDate(t.deadline) ?? dayOfDate(t.scheduled_for);
    return !!due && !!day && day <= due && (!after || day > after) && kindWords.some((w) => text.includes(w));
  };
  const order = (t: Work) => dayOfDate(t.scheduled_for) ?? dayOfDate(t.deadline) ?? "9999";
  return work
    .filter((t) => t.assessment_id === a.id || (t.assessment_id == null && t.course_id === a.course_id && names(t)))
    .sort((x, y) => order(x).localeCompare(order(y)) || x.id - y.id);
}

const startedWork = (work: readonly Work[]) => work.some((t) => t.status === "done" || t.status === "in_progress");

/** Whether an item gets a reminder this many days before it: under 5% of the grade only the day before. */
function remindOn(a: Assessment, days: number): boolean {
  if (a.weight != null && a.weight < MINOR_WEIGHT) return days === 1;
  return (SITTINGS.has(a.kind) ? SITTING_DAYS : SUBMISSION_DAYS).includes(days);
}

/** The item's share of the grade (an exam of unknown weight counts as 20%, other work as 5%, as prep sizes it) over its days to go plus one. */
function itemStake(a: Assessment, days: number): number {
  return (a.weight ?? (a.kind === "exam" ? 20 : 5)) / (days + 1);
}

/**
 * The nudge for an item `days` away with nothing started. A sitting keeps "Your MAT 223 quiz is 2
 * days away"; work to hand in reads "“Project 1” is due in 3 days". The body gives its share of the
 * grade and the first open step, else that nothing has started. With no step its action opens the
 * course, where Plan prep is, instead of spending an assistant run from the Inbox.
 */
function itemNudge(a: Assessment, course: Course | undefined, days: number, next: Work | undefined): Ranked {
  const code = course ? (course.code ?? course.name) : null;
  const name = clipWords(a.title, 60);
  const label = `${code ?? ""} ${a.kind}`.trim();
  const title = SITTINGS.has(a.kind)
    ? days === 0
      ? `Your ${label} is today`
      : `Your ${label} is ${pluralize(days, "day")} away`
    : `“${name}” is due ${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${pluralize(days, "day")}`}`;
  const share = a.weight != null ? `${a.weight}% of ${code ?? "the grade"}. ` : "";
  const body = next
    ? `${share}You haven't started “${clipWords(next.title, 80)}” yet.`
    : SITTINGS.has(a.kind)
      ? `${share}No prep started for “${name}” yet.`
      : `${share}Nothing on it has been started yet.`;
  return {
    key: `exam:${a.id}:${days}`,
    kind: "exam",
    title,
    body,
    url: next ? "/university" : `/university?panel=course:${a.course_id}`,
    task_id: next?.id,
    score: itemStake(a, days),
  };
}

/** Whether work toward an item has started, for a nudge already sent. */
function itemStarted(a: Assessment, now: Date): boolean {
  return startedWork(workToward(a, courseWork(), datedItems(), now));
}
/** Days without a workout before the fitness nudge, and below which it no longer holds. */
const WORKOUT_GAP_DAYS = 5;
/** Before free windows stored their end, a window nudge expires this long after it was sent (windows are 60 min or more). */
const LEGACY_WINDOW_MIN = 60;

type StaleRow = Row & { task_status: string | null; task_reschedules: number | null; task_deadline: string | null };

/**
 * Dismisses nudges whose condition no longer holds, so the Inbox never offers a stale action: a
 * task that is done, cancelled or gone; a free window that has ended; a workout gap closed by a
 * workout logged since; a deferral count that has moved; copy tied to a day that has passed; a pattern from an
 * earlier week or one that no longer shows; a failed plan or review that has since been made. A
 * pattern that still holds takes this week's numbers, so the Inbox and Today agree. Returns how
 * many it dismissed.
 */
export function expireNotifications(now = new Date()): number {
  const rows = db()
    .prepare(
      `SELECT n.*, t.status AS task_status, t.reschedule_count AS task_reschedules, t.deadline AS task_deadline
         FROM notifications n LEFT JOIN tasks t ON t.id = n.task_id
        WHERE n.dismissed = 0`,
    )
    .all() as StaleRow[];
  if (!rows.length) return 0;

  const profile = getProfile();
  const today = dayKey(now, profile);
  const nowAt = isoDateTime(now);
  const week = weekOf(now);
  let lastWorkout: string | null | undefined;
  let signals: ReturnType<typeof detectPatterns> | null = null;
  let openHabits: number | null = null;
  const stale: number[] = [];
  const refresh: { id: number; title: string; body: string }[] = [];

  for (const n of rows) {
    const gone = (() => {
      if (n.task_id != null && (n.task_status === null || n.task_status === "done" || n.task_status === "cancelled")) return true;
      if (n.expires_at && n.expires_at <= nowAt) return true;
      if (SAME_DAY_KINDS.has(n.kind) && dayKey(fromSqlUtc(n.created_at), profile) !== today) return true;
      switch (n.kind) {
        case "free_window":
          return !n.expires_at && now.getTime() - new Date(`${n.created_at.replace(" ", "T")}Z`).getTime() > LEGACY_WINDOW_MIN * 60_000;
        case "avoidance": {
          const count = Number(/^avoid:\d+:(\d+)$/.exec(n.key)?.[1]);
          return Number.isFinite(count) && n.task_reschedules !== count;
        }
        case "deadline":
          return n.task_status !== "todo" || daysFrom(today, n.task_deadline) !== 1;
        case "exam": {
          // Handed in, graded or past, or work toward it started (linked, or in its course and naming it).
          const id = Number(/^exam:(\d+):/.exec(n.key)?.[1]);
          if (!Number.isFinite(id)) return false;
          const a = db().prepare(`SELECT * FROM assessments WHERE id = ?`).get(id) as Assessment | undefined;
          return !a || assessmentOver(a, now) || itemStarted(a, now);
        }
        case "plan": {
          // "Couldn't make today's plan" no longer holds once there is one.
          const day = /^plan_failed:(\d{4}-\d{2}-\d{2})$/.exec(n.key)?.[1];
          return !!day && !!getPlan(day);
        }
        case "review": {
          // A failed review is answered by any weekly review saved since; any review notice by the next week.
          if (now.getTime() - fromSqlUtc(n.created_at).getTime() > REVIEW_HOLDS_MS) return true;
          return (
            n.key.startsWith("weekly_failed:") &&
            count(`SELECT COUNT(*) n FROM activity WHERE kind = 'review_weekly' AND created_at >= ?`, n.created_at) > 0
          );
        }
        case "fitness": {
          // The gap the rule saw, measured again: a workout logged since (or backdated into the
          // gap) closes it. A backfill of older sessions leaves it open. A workout planned for
          // today since answers it too.
          lastWorkout ??= (db().prepare(`SELECT MAX(date) AS date FROM workouts`).get() as { date: string | null }).date;
          const gap = lastWorkout ? -(calendarDaysUntil(lastWorkout, now) ?? 0) : Infinity;
          return gap < WORKOUT_GAP_DAYS || workoutOnToday(now);
        }
        case "habit":
          openHabits ??= habitStatuses(now).filter((h) => h.cadence === "daily" && !h.doneToday).length;
          return openHabits === 0;
        case "pattern": {
          const [, kind, from] = /^pattern:([a-z_]+):(\d{4}-\d{2}-\d{2})$/.exec(n.key) ?? [];
          if (!kind || from !== week) return true;
          signals ??= detectPatterns();
          const s = signals.find((x) => x.kind === kind);
          if (!s) return true;
          if (s.title !== n.title || s.nudge !== n.body) refresh.push({ id: n.id, title: s.title, body: s.nudge });
          return false;
        }
        default:
          return false;
      }
    })();
    if (gone) stale.push(n.id);
  }

  const tx = db().transaction(() => {
    const dismiss = db().prepare(`UPDATE notifications SET dismissed = 1, read_at = COALESCE(read_at, datetime('now')) WHERE id = ?`);
    for (const id of stale) dismiss.run(id);
    const retitle = db().prepare(`UPDATE notifications SET title = ?, body = ? WHERE id = ?`);
    for (const r of refresh) retitle.run(r.title, r.body, r.id);
  });
  tx();
  return stale.length;
}

/** Whether a block of today's plan other than free time is running at `now`: the plan already says what this time is for. */
function planBlockAt(now: Date): boolean {
  const time = hm(now);
  return (getPlan(isoDate(now))?.blocks ?? []).some((b) => {
    const start = normalizeHm(b.start);
    const end = normalizeHm(b.end);
    return !!start && !!end && start <= time && time < end && (b.kind ?? "").trim().toLowerCase() !== "free";
  });
}

/**
 * Evaluate the nudge rules. Each rule has a dedupe key so the same nudge never repeats, and runs
 * are capped so notifications stay rare and useful: the most important first (STAKE), at most
 * MAX_PER_RUN a run and MAX_PER_DAY a day. Stale nudges are dismissed first, even in quiet hours
 * or with nudges off. "Today" is the day model's day, which a workday past midnight keeps until
 * the rollover.
 */
export function runNotificationRules(now = new Date()): AppNotification[] {
  expireNotifications(now);
  if (!getAutomation().notifications) return [];
  const profile = getProfile();
  const time = hm(now);
  if (!isWorkingTime(time, profile)) return []; // quiet hours
  const { day: today, dayStart } = workdayOf(now, profile);
  const since = sqlUtc(dayStart);

  const sentToday = count(`SELECT COUNT(*) n FROM notifications WHERE created_at >= ? AND kind NOT IN ('plan', 'review')`, since);
  if (sentToday >= MAX_PER_DAY) return [];

  const drafts: Ranked[] = [];
  const { freeWindow, availableMin, energy } = rankingInputs(now);
  const ranked = scoreTasks({ now, availableMin, energy });
  // The top task the Now block would show: never one of an archived or done project (shelved).
  const top = ranked.find((t) => !t.blocked && !t.shelved);

  // 1. Graded work coming up with nothing started: exams, quizzes and talks from a week out,
  //    work to hand in a week, three days, the day before and the day; under 5% only the day before.
  const courses = new Map(list<Course>("courses").map((c) => [c.id, c]));
  const items = datedItems();
  const work = courseWork();
  for (const a of items) {
    if (assessmentOver(a, now)) continue;
    const days = daysFrom(today, itemDue(a, now));
    if (days === null || days < 0 || !remindOn(a, days)) continue;
    const toward = workToward(a, work, items, now);
    if (startedWork(toward)) continue;
    const next = toward.find((t) => t.status === "todo");
    // Prep planned to start on a later day is on track: the plan says when, not a nudge.
    const nextDay = dayOfDate(next?.scheduled_for);
    if (nextDay && nextDay > today) continue;
    drafts.push(itemNudge(a, courses.get(a.course_id), days, next));
  }

  // 2. A free window right now (not inside an event or a planned block) → the single highest-value
  //    task: at most twice a day, three hours apart, and never the same task twice in a day. When
  //    Today's Now block leads with a graded item over that task (lib/lead-rule), the nudge names
  //    the item, so the Inbox and Today never say different things to do now.
  if (top && !activeSession() && freeWindow && freeWindow.start === isoDateTime(now) && freeWindow.minutes >= 60 && !planBlockAt(now)) {
    const next = freeWindow.nextEvent;
    const sent = db().prepare(`SELECT task_id, created_at FROM notifications WHERE kind = 'free_window' AND created_at >= ?`).all(since) as {
      task_id: number | null;
      created_at: string;
    }[];
    const recent = sent.some((r) => now.getTime() - fromSqlUtc(r.created_at).getTime() < FREE_GAP_MS);
    const lead = leadNow(now);
    const item = leadOutranks(lead, top) ? lead : null;
    if (!recent && sent.length < FREE_PER_DAY && (item || !sent.some((r) => r.task_id === top.id)))
      drafts.push({
        // A plan commitment (lunch) has no event id: its start time keys it instead.
        key: `free:${today}:${next ? ("id" in next ? next.id : next.start_at) : "eod"}:${now.getHours()}`,
        kind: "free_window",
        title: `You have ${fmtDuration(freeWindow.minutes, "sentence")} free${next ? ` before ${clipWords(next.title, 60)}` : ""}`,
        body: item
          ? `Highest-value work: “${clipWords(item.title, 80)}”${item.weight != null ? `, ${item.weight}% of ${item.course}` : ""}. Nothing on your list toward it yet.`
          : `Highest-value task: “${clipWords(top.title, 80)}”${top.estimate_min ? `, ${fmtDuration(top.estimate_min, "sentence")}` : ""}.`,
        url: "/",
        task_id: item ? undefined : top.id,
        expires_at: freeWindow.end,
        score: STAKE.free_window,
      });
  }

  // 3. Repeated deferral → offer a tiny session
  for (const t of ranked.filter((t) => t.reschedule_count >= 3).slice(0, 1))
    drafts.push({
      key: `avoid:${t.id}:${t.reschedule_count}`,
      kind: "avoidance",
      title: `You've deferred “${clipWords(t.title, 60)}” ${t.reschedule_count} times`,
      body: "Skip the planning and do 10 minutes.",
      url: "/",
      task_id: t.id,
      score: STAKE.avoidance,
    });

  // 4. Fitness gap on a light day, unless a workout is already on today's plan, calendar or list
  const fit = fitnessSummary(now);
  if (fit.daysSinceWorkout !== null && fit.daysSinceWorkout >= WORKOUT_GAP_DAYS && time >= "07:00" && time <= "19:00") {
    const eventsToday = eventsBetween(isoDate(now), isoDate(addDays(now, 1))).length;
    if (eventsToday <= 3 && !fit.workoutToday)
      drafts.push({
        key: `gym:${today}`,
        kind: "fitness",
        title: `No workout in ${pluralize(fit.daysSinceWorkout, "day")}`,
        body: "Today is light. A 45 min workout fits.",
        url: "/fitness",
        score: STAKE.fitness,
      });
  }

  // 5. Habits still open in the evening
  if (time >= "19:00") {
    const open = habitStatuses(now).filter((h) => h.cadence === "daily" && !h.doneToday);
    if (open.length)
      drafts.push({
        key: `habits:${today}`,
        kind: "habit",
        title: `${pluralize(open.length, "habit")} left today`,
        body: clipWords(open.map((h) => `${h.name}${h.streak ? ` (${h.streak}-day streak)` : ""}`).join(", "), 160),
        url: "/",
        score: STAKE.habit,
      });
  }

  // 6. Due tomorrow and not started
  for (const t of ranked.filter((t) => t.deadline && daysFrom(today, t.deadline) === 1 && t.status === "todo").slice(0, 1))
    drafts.push({
      key: `due:${t.id}:${today}`,
      kind: "deadline",
      title: `“${clipWords(t.title, 60)}” is due tomorrow`,
      body: "It hasn't been started yet.",
      url: "/",
      task_id: t.id,
      score: STAKE.deadline,
    });

  // 7. Behaviour patterns (weekly)
  const week = weekOf(now);
  for (const s of detectPatterns().filter((s) => s.kind !== "rescheduling").slice(0, 1))
    drafts.push({ key: `pattern:${s.kind}:${week}`, kind: "pattern", title: s.title, body: s.nudge, url: "/analytics", meta: { signal: s.kind }, score: STAKE.pattern });

  // The most important first, so the run's and the day's caps keep those (a stable sort keeps rule order on ties).
  drafts.sort((a, b) => b.score - a.score);
  const created: AppNotification[] = [];
  for (const d of drafts) {
    if (created.length >= MAX_PER_RUN || sentToday + created.length >= MAX_PER_DAY) break;
    const n = addNotification(d, now);
    if (n) created.push(n);
  }
  return created;
}

