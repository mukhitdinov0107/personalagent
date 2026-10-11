import "./setup";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { habitClock, habitToday } from "../src/app/goals/_components/actions";
import { DaySpine } from "../src/components/today/DaySpine";
import { NowBlock, type NowSnapshot } from "../src/components/today/NowBlock";
import { plannedMinutes, slotFor } from "../src/app/_components/days";
import { computeFit, isAfterWorkday, isBeforeWorkday, rankedFor, rankingFree, slotHours } from "../src/components/today/fit";
import { TOOLS } from "../src/lib/ai/tools";
import { coverSlot, dayKey, dayPhase, describeDay, hoursOf, rolloverTime, workdayOf } from "../src/lib/day";
import { db } from "../src/lib/db";
import { freeWindow, freeWindows, holdsTime, isWorkingTime, planCommitments } from "../src/lib/freewindow";
import { habitDay, habitStatuses, setHabitDone } from "../src/lib/habits";
import { currentFreeWindow, getDayState, rankingInputs, saveDayState, saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { isoDate, isoDateTime } from "../src/lib/time";

// Oct 2026: Fri 9, Sat 10, Sun 11, Mon 12, Tue 13, Wed 14.
const at = (d: number, h: number, m = 0) => new Date(2026, 9, d, h, m);
const DAY = { workday_start: "09:00", workday_end: "22:00" };
const LATE = { workday_start: "10:00", workday_end: "01:00" };
const ev = (id: number, title: string, start: string, end: string) => ({ id, title, kind: "class", start_at: start, end_at: end });
const lecture = ev(1, "CSC 263 lecture", "2026-10-10T10:00", "2026-10-10T12:00");
const span = (w: { start: string; end: string; minutes: number } | null) => (w ? `${w.start.slice(11)}-${w.end.slice(11)} ${w.minutes}` : null);

// ---------- One day model ----------

test("day model: the night after the workday belongs to the day before until the rollover; then the morning is before the workday", () => {
  assert.equal(rolloverTime(DAY), "04:00");
  const cases: [Date, string, string][] = [
    [at(9, 23, 30), "after", "2026-10-09"],
    [at(10, 0, 30), "after", "2026-10-09"],
    [at(10, 3, 0), "after", "2026-10-09"],
    [at(10, 4, 0), "before", "2026-10-10"],
    [at(10, 8, 59), "before", "2026-10-10"],
    [at(10, 9, 0), "workday", "2026-10-10"],
    [at(10, 21, 59), "workday", "2026-10-10"],
    [at(10, 22, 0), "after", "2026-10-10"],
  ];
  for (const [now, phase, day] of cases) {
    assert.equal(dayPhase(now, DAY), phase, isoDateTime(now));
    assert.equal(dayKey(now, DAY), day, isoDateTime(now));
    // The phase and the quiet-hours check (the Inbox, nudges) agree.
    assert.equal(isWorkingTime(isoDateTime(now).slice(11), DAY), phase === "workday", isoDateTime(now));
  }
  assert.equal(isAfterWorkday(at(10, 3), DAY), true, "03:00 reads as after the workday, like 23:30");
  assert.equal(isBeforeWorkday(at(10, 7, 30), DAY), true);
});

test("day model: a workday past midnight (10:00 to 01:00) ends on the next date, and its morning is before it, not after", () => {
  const tue = workdayOf(at(13, 11), LATE);
  assert.deepEqual([tue.phase, isoDateTime(tue.start), isoDateTime(tue.end)], ["workday", "2026-10-13T10:00", "2026-10-14T01:00"]);
  const late = workdayOf(at(14, 0, 30), LATE);
  assert.deepEqual([late.phase, late.day, isoDateTime(late.end)], ["workday", "2026-10-13", "2026-10-14T01:00"], "00:30 is still Tuesday's workday");
  assert.equal(dayPhase(at(14, 2, 50), LATE), "after");
  assert.equal(dayPhase(at(14, 9, 30), LATE), "before", "09:30 is before the 10:00 start, not 'your workday ended at 01:00'");
});

test("day model: the rollover moves to the nearer edge of a workday that runs through 04:00, and can be set", () => {
  assert.equal(rolloverTime({ workday_start: "18:00", workday_end: "05:00" }), "05:00");
  assert.equal(rolloverTime({ workday_start: "22:00", workday_end: "06:00" }), "06:00");
  assert.equal(rolloverTime({ workday_start: "03:00", workday_end: "12:00" }), "03:00");
  assert.equal(rolloverTime({ ...DAY, day_rollover: "05:30" }), "05:30");
  assert.equal(rolloverTime({ ...DAY, day_rollover: "13:00" }), "09:00", "a rollover inside the workday moves to its nearer edge");
  assert.equal(dayKey(at(10, 5), { ...DAY, day_rollover: "05:30" }), "2026-10-09");
  // An evening rollover names the day for the date that holds most of it.
  assert.equal(rolloverTime({ ...DAY, day_rollover: "23:00" }), "23:00");
  assert.equal(dayKey(at(10, 10), { ...DAY, day_rollover: "23:00" }), "2026-10-10");
  assert.equal(dayKey(at(10, 23, 30), { ...DAY, day_rollover: "23:00" }), "2026-10-11");
  assert.equal(dayPhase(at(10, 23, 30), { ...DAY, day_rollover: "23:00" }), "before");
  // A night shift: 15:00 on Saturday is before Saturday's 18:00 shift, which ends Sunday 05:00.
  const shift = workdayOf(at(10, 15), { workday_start: "18:00", workday_end: "05:00" });
  assert.deepEqual([shift.phase, isoDateTime(shift.start), isoDateTime(shift.end)], ["before", "2026-10-10T18:00", "2026-10-11T05:00"]);
  // Round the clock: always inside the workday.
  assert.equal(dayPhase(at(10, 3), { workday_start: "09:00", workday_end: "09:00" }), "workday");
  // Hours that are not times fall back to 09:00–22:00 instead of throwing.
  assert.equal(dayPhase(at(10, 3), { workday_start: "", workday_end: "late" }), "after");
});

test("day model: the assistant's line says where now sits", () => {
  assert.equal(describeDay(at(10, 3), DAY), "After working hours (09:00–22:00); the next workday starts Saturday at 09:00.");
  assert.equal(describeDay(at(10, 7), DAY), "Before working hours (09:00–22:00); the workday starts at 09:00.");
  assert.equal(describeDay(at(10, 13), DAY), "Inside working hours (09:00–22:00); the workday ends at 22:00.");
});

// ---------- Free time starts at the workday's start; the night is never free ----------

test("free window: before the workday it starts at workday start, at night there is none (value_real-5, assistant-6, performance-5)", () => {
  const events = [lecture];
  // 03:00 Saturday is Friday night: no free time (was 03:00–10:00, 420 min).
  assert.equal(freeWindow(events, at(10, 3), DAY), null);
  assert.deepEqual(freeWindows(events, at(10, 0, 30), DAY), [], "just after midnight too (was 570 min)");
  // Before the start the window runs from 09:00, whatever the clock says (was 270 min at 05:30, 120 at 08:00).
  for (const [h, m] of [[4, 0], [5, 30], [8, 0], [8, 59], [9, 0]])
    assert.equal(span(freeWindow(events, at(10, h, m), DAY)), "09:00-10:00 60", `${h}:${m}`);
  assert.equal(freeWindow(events, at(10, 5), DAY)?.nextEvent?.title, "CSC 263 lecture");
  // The start setting matters: Day starts 10:30 leaves nothing before the lecture's end.
  assert.equal(span(freeWindow(events, at(10, 8), { workday_start: "10:30", workday_end: "22:00" })), "12:00-22:00 600");
  // An empty calendar (was 'Ranked for 18 h 52 min free' at 03:08, and 1140 min at 03:00).
  assert.equal(freeWindow([], at(10, 3, 8), DAY), null);
  assert.equal(span(freeWindow([], at(10, 7), DAY)), "09:00-22:00 780");
  // Inside the workday nothing changes: from now.
  assert.equal(span(freeWindow(events, at(10, 13, 15), DAY)), "13:15-22:00 525");
});

test("free window: overnight hours count only the workday (was 1380 min at 03:00 and 840 min at noon)", () => {
  const night = { workday_start: "22:00", workday_end: "02:00" };
  assert.equal(span(freeWindow([], at(10, 12), night)), "22:00-02:00 240", "noon is before the 22:00 start");
  assert.equal(span(freeWindow([], at(10, 23), night)), "23:00-02:00 180");
  assert.equal(freeWindow([], at(10, 3), night), null, "03:00 is after the workday");
  const late = { workday_start: "10:00", workday_end: "02:00" };
  assert.equal(freeWindow([], at(10, 3), late), null);
  assert.equal(span(freeWindow([], at(10, 9, 30), late)), "10:00-02:00 960");
  // 10:00–01:00 at 02:50 (was 'Ranked for 22 h 11 min free').
  assert.equal(freeWindow([], at(10, 2, 50), LATE), null);
});

test("free window: Tasks' ranking line and Today's eyebrow count the same live minutes from the same window", () => {
  const w = freeWindow([lecture], at(10, 5), DAY)!;
  // The shell carries start, end and minutes; the snapshot the whole window. Same answer from both.
  const shell = { start: w.start, end: w.end, minutes: w.minutes };
  assert.deepEqual(rankingFree(shell, at(10, 5), DAY), { minutes: 60, from: "09:00" });
  assert.deepEqual(rankingFree(w, at(10, 5), DAY), rankingFree(shell, at(10, 5), DAY));
  assert.equal(rankedFor({ available_min: null }, 60, "09:00").replace(/\s/g, " "), "Ranked for 1 h free from 09:00");
  // Inside the window: live from the current minute, no "from".
  const day = freeWindow([lecture], at(10, 9, 13), DAY)!;
  assert.deepEqual(rankingFree(day, at(10, 9, 30), DAY), { minutes: 30, from: null });
  // An older shell without start keeps its minutes; a window that has ended counts nothing.
  assert.deepEqual(rankingFree({ end: day.end, minutes: 47 }, at(10, 9, 13), DAY), { minutes: 47, from: null });
  assert.equal(rankingFree(day, at(10, 10, 5), DAY), null);
  assert.equal(rankingFree(null, at(10, 3), DAY), null);
  assert.equal(rankedFor({ available_min: null }, null), "Ranked by priority");
});

// ---------- Every non-free plan block holds time ----------

test("plan: meals, the gym and any other non-work block hold time; work blocks are soft (value_real-6, code_correctness-9)", () => {
  assert.deepEqual(
    ["meal", "gym", "break", "class", "event", "commute", "Meal", "task", "focus", "free", "", null].map(holdsTime),
    [true, true, true, true, true, true, true, false, false, false, false, false],
  );
  const blocks = [
    { start: "10:00", end: "10:30", title: "Breakfast", kind: "meal" },
    { start: "11:15", end: "11:25", title: "Quercus check", kind: "task" },
    { start: "12:00", end: "13:00", title: "Lunch", kind: "meal" },
    { start: "15:00", end: "16:30", title: "Gym", kind: "gym" },
    { start: "18:00", end: "18:45", title: "Dinner", kind: "break" },
    { start: "9:30", end: "9:45", title: "Walk to campus", kind: "commute" },
  ];
  const held = planCommitments(blocks, "2026-10-10");
  assert.deepEqual(
    held.map((c) => [c.title, c.start_at.slice(11)]),
    [["Breakfast", "10:00"], ["Lunch", "12:00"], ["Gym", "15:00"], ["Dinner", "18:00"], ["Walk to campus", "09:30"]],
    "an unpadded 9:30 reads as 09:30 instead of being dropped",
  );
  // At 11:00 the window stops at Lunch, not at Dinner (was 11:00–18:00, 420 min).
  const now = at(10, 11);
  const withSoft = planCommitments(blocks, "2026-10-10", now);
  assert.ok(withSoft.some((c) => c.title === "Quercus check" && c.soft && c.task_id === undefined), "an untasked work block still to come is soft");
  assert.equal(span(freeWindow(withSoft, now, DAY)), "11:00-11:15 15");
  assert.equal(span(freeWindow(held, now, DAY)), "11:00-12:00 60");
  assert.equal(freeWindow(held, at(10, 12, 30), DAY)?.start, "2026-10-10T13:00", "in the middle of lunch the gap starts after it");
  assert.equal(span(freeWindow(held, at(10, 18, 50), DAY)), "18:50-22:00 190", "after dinner");
  assert.equal(span(freeWindow(held, at(10, 7), DAY)), "09:00-09:30 30", "before the workday, from its start to the walk");
});

test("plan: currentFreeWindow holds the plan's meals and gym, and the night is not free on the server either", () => {
  db().prepare(`DELETE FROM events`).run();
  db().prepare(`DELETE FROM plans`).run();
  saveProfile({ workday_start: "09:00", workday_end: "22:00" });
  repo.insert("events", { title: "CSC 263 lecture", start_at: "2026-10-10T14:00", end_at: "2026-10-10T15:00", kind: "class" });
  repo.savePlan("2026-10-10", [
    { start: "10:00", end: "10:30", title: "Breakfast", kind: "meal" },
    { start: "12:30", end: "13:30", title: "Lunch", kind: "meal" },
  ]);
  assert.equal(currentFreeWindow(at(10, 3)), null, "03:00");
  assert.equal(rankingInputs(at(10, 3)).availableMin, null, "ranking at 03:00 is by priority");
  assert.equal(span(currentFreeWindow(at(10, 5))), "09:00-10:00 60");
  assert.equal(span(currentFreeWindow(at(10, 10, 45))), "10:45-12:30 105", "Lunch ends the gap, not the lecture");
  assert.equal(rankingInputs(at(10, 5)).availableMin, 60);
});

// ---------- The header verb follows the day, overnight too ----------

test("header verb: a 10:00–01:00 workday plans in the morning and reviews at night (firstrun-5)", () => {
  assert.equal(slotFor(at(13, 11), false, LATE), "plan", "Tue 11:00 (was Review today)");
  assert.equal(slotFor(at(10, 12), false, LATE), "plan", "Sat 12:00 (was Weekly review)");
  assert.equal(slotFor(at(13, 11), true, LATE), "replan");
  assert.equal(slotFor(at(13, 23), true, LATE), "review", "from three hours before 01:00");
  assert.equal(slotFor(at(14, 0, 30), true, LATE), "review");
  assert.equal(slotFor(at(14, 2), true, LATE), "review", "after Tuesday's workday");
  assert.equal(slotFor(at(10, 2), true, LATE), "weekly", "after Friday's workday, at 02:00 Saturday");
  assert.equal(slotFor(at(13, 9, 30), false, LATE), "plan", "before the start");
  // Default hours: Monday 02:00 is still Sunday night; Monday 05:00 is Monday morning.
  assert.equal(slotFor(at(12, 2), false, DAY), "weekly");
  assert.equal(slotFor(at(12, 5), false, DAY), "plan");
  assert.equal(slotFor(at(13, 19, 30), true, DAY), "review");
  assert.equal(slotFor(at(13, 23), true, DAY), "review");
});

test("fit: a session started before the workday runs until the workday ends; an overnight one until 01:00", () => {
  const focus = { task_id: 1, started_at: at(10, 7).toISOString(), planned_min: 30 };
  const fit = computeFit({ now: at(10, 7, 10), title: "Read", estimate: 30, window: null, hours: DAY, focus })!;
  assert.equal(isoDateTime(fit.until.at), "2026-10-10T22:00");
  const late = computeFit({ now: at(14, 0, 10), title: "Read", estimate: 30, window: null, hours: LATE, focus: { ...focus, started_at: at(14, 0).toISOString() } })!;
  assert.equal(isoDateTime(late.until.at), "2026-10-14T01:00");
});

// ---------- Habits: the night counts for the day before; streaks are not capped ----------

test("habits: a check-in before the rollover counts for the evening before (areas-17)", () => {
  db().prepare(`DELETE FROM habit_logs`).run();
  db().prepare(`DELETE FROM habits`).run();
  saveProfile({ workday_start: "09:00", workday_end: "22:00" });
  const h = repo.insert<{ id: number }>("habits", { name: "Plan tomorrow before bed", cadence: "daily", target_per_week: 7 });
  const night = at(10, 1, 30);
  assert.equal(habitDay(night), "2026-10-09");
  setHabitDone(h.id, habitDay(night), true);
  let [s] = habitStatuses(night);
  assert.deepEqual([s.day, s.doneToday, s.streak], ["2026-10-09", true, 1]);
  // Saturday morning: Saturday's check-in is still open, Friday's is kept.
  [s] = habitStatuses(at(10, 9));
  assert.deepEqual([s.day, s.doneToday, s.streak, s.last7[5]], ["2026-10-10", false, 1, true]);
  // The client marks the list's day, not the calendar's.
  assert.equal(habitToday({ day: "2026-10-09" }, night), "2026-10-09");
  assert.equal(habitToday({}, night), "2026-10-10");
  assert.equal(isoDate(habitClock(night, "2026-10-09")), "2026-10-09");
});

test("habits: streaks walk back past 120 days and 16 weeks (areas-10, code_correctness-18)", () => {
  db().prepare(`DELETE FROM habit_logs`).run();
  db().prepare(`DELETE FROM habits`).run();
  const daily = repo.insert<{ id: number }>("habits", { name: "Read 20 minutes", cadence: "daily", target_per_week: 7 });
  const weekly = repo.insert<{ id: number }>("habits", { name: "Gym", cadence: "weekly", target_per_week: 3 });
  const now = at(10, 12);
  const add = db().prepare(`INSERT INTO habit_logs (habit_id, date) VALUES (?, ?)`);
  for (let i = 1; i <= 200; i++) add.run(daily.id, isoDate(new Date(2026, 9, 10 - i)));
  // 30 full weeks before this one (Mon Oct 5 is this week's Monday), three sessions each.
  for (let w = 1; w <= 30; w++) for (const d of [0, 2, 4]) add.run(weekly.id, isoDate(new Date(2026, 9, 5 - 7 * w + d)));
  const [d, wk] = habitStatuses(now, DAY);
  assert.equal(d.streak, 200, "was 120");
  assert.equal(wk.streak, 30, "this week is under way and doesn't break it (was 15 or 16)");
  // A gap ends the walk.
  db().prepare(`DELETE FROM habit_logs WHERE habit_id = ? AND date = ?`).run(daily.id, isoDate(new Date(2026, 9, 10 - 50)));
  assert.equal(habitStatuses(now, DAY)[0].streak, 49);
  // A weekly habit with no target still ends.
  db().prepare(`UPDATE habits SET target_per_week = 0 WHERE id = ?`).run(weekly.id);
  assert.equal(habitStatuses(now, DAY)[1].streak, 30);
});

// ---------- The Now block at night ----------

test("Now block: at 03:00 and 07:00 it is calm (no fit, Start secondary); at 09:00 it proposes the session (today_tasks-6, design_ux-2, firstrun-15)", () => {
  const task = {
    id: 1, title: "Study CSC", description: null, project_id: null, goal_id: null, course_id: null, assessment_id: null, category: null,
    priority: 2, deadline: null, scheduled_for: null, estimate_min: 50, difficulty: null, energy: null, status: "todo" as const,
    depends_on: null, recurrence: null, ai_notes: null, reschedule_count: 0, started_at: null, completed_at: null, created_at: "",
    updated_at: "", score: 10, reasons: [],
  };
  const lec = { ...lecture, location: null, notes: null, source_id: null };
  const morning = { start: "2026-10-10T09:00", end: "2026-10-10T10:00", minutes: 60, nextEvent: lec };
  const snapshot = (freeWindow: typeof morning | null) =>
    ({
      next: task, topTasks: [task], plan: null, events: [lec], freeWindow, availableMin: freeWindow?.minutes ?? null,
      day: { date: "2026-10-10", energy: null, available_min: null, available_until: null },
      profile: { name: "", about: "", ...DAY, deep_work: "morning", session_min: 60 },
      deadlines: [], goals: [], openTaskCount: 1, focus: null,
    }) as unknown as NowSnapshot;
  const render = (now: Date, w: typeof morning | null) => {
    const html = renderToStaticMarkup(createElement(NowBlock, { snapshot: snapshot(w), shell: null, now, shortcuts: false }));
    const start = /<button[^>]*data-now-primary[^>]*>/.exec(html)?.[0] ?? "";
    return { text: html.replace(/<[^>]+>/g, "").replace(/\s/g, " "), start: /data-variant="(\w+)"/.exec(start)?.[1] };
  };
  const night = render(at(10, 3), null);
  assert.match(night.text, /Ranked by priority/);
  assert.match(night.text, /After your workday\. Next: CSC 263 lecture today at 10:00\./);
  assert.doesNotMatch(night.text, /until CSC 263/, "no fit at night");
  assert.equal(night.start, "secondary");
  const early = render(at(10, 7), morning);
  assert.match(early.text, /Ranked for 1 h free from 09:00/);
  assert.match(early.text, /Before your workday\. It starts at 09:00\. Next: CSC 263 lecture today at 10:00\./);
  assert.equal(early.start, "secondary");
  const day = render(at(10, 9), morning);
  assert.match(day.text, /1 h until CSC 263 lecture at 10:00/);
  assert.equal(day.start, "primary");
});

test("profile: hoursOf carries the rollover with the working hours", () => {
  assert.deepEqual(hoursOf({ workday_start: "10:00", workday_end: "01:00", day_rollover: "05:00" }), {
    workday_start: "10:00",
    workday_end: "01:00",
    day_rollover: "05:00",
  });
});

// ---------- Round 2: one free-time figure per card, plan slots outside hours, night expiry ----------

const scored = (id: number, title: string, estimate: number) => ({
  id, title, description: null, project_id: null, goal_id: null, course_id: null, assessment_id: null, category: null,
  priority: 2, deadline: null, scheduled_for: null, estimate_min: estimate, difficulty: null, energy: null, status: "todo" as const,
  depends_on: null, recurrence: null, ai_notes: null, reschedule_count: 0, started_at: null, completed_at: null, created_at: "",
  updated_at: "", score: 10, reasons: [],
});
const deck = scored(1, "Deck slides", 60);
const other = scored(2, "Other thing", 30);
const review = { ...ev(7, "CCT224 review", "2026-10-10T14:00", "2026-10-10T14:30"), kind: "event", location: null, notes: null, source_id: null };
type Block = { start: string; end: string; title: string; kind: string; task_id?: number };
const deckAt = (start: string, end: string): Block => ({ start, end, title: "Deck slides", kind: "task", task_id: 1 });

/** Renders the Now block as Today would: the server's window (currentFreeWindow's inputs) in the snapshot and the shell. */
function renderNow(now: Date, blocks: Block[], { events = [review] as (typeof review)[], lead = deck } = {}) {
  const serverWindow = freeWindow([...events, ...planCommitments(blocks, "2026-10-10", now)], now, DAY);
  const tasks = lead === deck ? [deck, other] : [other, deck];
  const snapshot = {
    next: tasks[0], topTasks: tasks, plan: { date: "2026-10-10", blocks, summary: null }, events, freeWindow: serverWindow,
    availableMin: serverWindow?.minutes ?? null, day: { date: "2026-10-10", energy: null, available_min: null, available_until: null },
    profile: { name: "", about: "", ...DAY, deep_work: "morning", session_min: 60 }, deadlines: [], goals: [], openTaskCount: 2, focus: null,
  } as unknown as NowSnapshot;
  const shell = { focus: null, doneToday: 0, hasApiKey: false, freeWindow: serverWindow && { start: serverWindow.start, end: serverWindow.end, minutes: serverWindow.minutes } };
  const html = renderToStaticMarkup(createElement(NowBlock, { snapshot, shell, now, shortcuts: false }));
  const start = /<button[^>]*data-now-primary[^>]*>/.exec(html)?.[0] ?? "";
  return { text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "), start: /data-variant="(\w+)"/.exec(start)?.[1], serverWindow };
}

test("Now block: when its own later slot shapes the ranking's window, the eyebrow names the slot, so the card shows one free time (value_real-6)", () => {
  // 09:15, Deck slides planned 10:30–11:30: the ranking's window stops at that slot (75 min, Tasks
  // says so), while starting it now frees the slot. Was "Ranked for 1 h 15 min free" over "4 h 45 min until …".
  const a = renderNow(at(10, 9, 15), [deckAt("10:30", "11:30")]);
  assert.equal(span(a.serverWindow), "09:15-10:30 75");
  assert.match(a.text, /Planned for 10:30–11:30/);
  assert.match(a.text, /4 h 45 min until CCT224 review at 14:00/);
  assert.doesNotMatch(a.text, /Ranked for/);
  assert.equal(a.start, "primary");
  // Another task leading: its fit stops at Deck slides' slot, the same 75 min the eyebrow ranks for.
  const b = renderNow(at(10, 9, 15), [deckAt("10:30", "11:30")], { lead: other });
  assert.match(b.text, /Ranked for 1 h 15 min free/);
  assert.match(b.text, /1 h 15 min until Deck slides at 10:30/);
  // A seminar until 10:30 and then its own slot: the server's window starts at 11:30, the fit at 10:30.
  const seminar = { ...review, id: 8, title: "Seminar", start_at: "2026-10-10T09:00", end_at: "2026-10-10T10:30" };
  const c = renderNow(at(10, 9, 15), [deckAt("10:30", "11:30")], { events: [seminar, review] });
  assert.equal(span(c.serverWindow), "11:30-14:00 150");
  assert.match(c.text, /Planned for 10:30–11:30/);
  assert.match(c.text, /3 h 30 min free from 10:30, until CCT224 review at 14:00/);
  assert.doesNotMatch(c.text, /Ranked for/);
  // No own slot in the way: the ranking's figure, as before.
  const d = renderNow(at(10, 9, 15), []);
  assert.match(d.text, /Ranked for 4 h 45 min free/);
  assert.match(d.text, /4 h 45 min until CCT224 review at 14:00/);
});

test("Now block: before the workday its own first slot is named, and a slot running before the start is working time", () => {
  // 07:00, Deck slides planned 09:00–10:00: was "Ranked for 4 h free from 10:00" over "It starts at 09:00".
  const early = renderNow(at(10, 7), [deckAt("09:00", "10:00")]);
  assert.equal(span(early.serverWindow), "10:00-14:00 240");
  assert.match(early.text, /Planned for 09:00–10:00/);
  assert.match(early.text, /Before your workday\. It starts at 09:00 \./);
  assert.doesNotMatch(early.text, /Ranked for/);
  assert.equal(early.start, "secondary");
  // 08:10 inside an 08:00–08:45 slot, before a 09:00 start: the planned state with its fit and a
  // primary Start (was "Before your workday" with no fit and a secondary Start).
  const slot = renderNow(at(10, 8, 10), [deckAt("08:00", "08:45")]);
  assert.match(slot.text, /Planned for 08:00–08:45/);
  assert.match(slot.text, /5 h 50 min until CCT224 review at 14:00/);
  assert.match(slot.text, /Start 35 min/);
  assert.doesNotMatch(slot.text, /Before your workday/);
  assert.equal(slot.start, "primary");
  // In its last minutes it no longer leads (MIN_SLOT), and the morning is off hours again.
  const ending = renderNow(at(10, 8, 35), [deckAt("08:00", "08:45")]);
  assert.match(ending.text, /Before your workday/);
  // A slot after a 22:00 end works the same way, and its end is the slot's, not the workday's.
  const late = renderNow(at(10, 22, 40), [deckAt("22:30", "23:15")]);
  assert.match(late.text, /Planned for 22:30–23:15/);
  assert.match(late.text, /Free until 23:15, when this slot ends/);
  assert.doesNotMatch(late.text, /After your workday|when your workday ends/);
  assert.equal(late.start, "primary");
  assert.match(renderNow(at(10, 23, 20), [deckAt("22:30", "23:15")]).text, /After your workday/, "once it ends, the night is off hours");
});

test("spine: before the workday the Now task's slot holds its time; inside it, or while it runs, the Now block carries it", () => {
  const spine = (now: Date, blocks: Block[]) =>
    renderToStaticMarkup(
      createElement(DaySpine, { events: [review], plan: { blocks }, tasks: [deck, other], hours: DAY, now, nowTaskId: 1 }),
    )
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  const early = spine(at(10, 7), [deckAt("09:00", "10:00")]);
  assert.match(early, /10:00 Free, 4h/, "the next free row starts after the slot, as the ranking's window does");
  assert.doesNotMatch(early, /Free, 5h/, "was '09:00 Free, 5h'");
  assert.doesNotMatch(early, /Deck slides/, "the slot is the Now block's, never a row");
  // While an 08:00–08:45 slot runs before the start, the current gap is the Now block's (was '09:00 Free, 5h').
  assert.doesNotMatch(spine(at(10, 8, 10), [deckAt("08:00", "08:45")]), /Free, 5h/);
  // Inside the workday the slot reads as free: one free row, after the review.
  const day = spine(at(10, 9, 15), [deckAt("10:30", "11:30")]);
  assert.deepEqual(day.match(/Free, [^ ]+( \d+m)?/g), ["Free, 7h 30m"]);
});

test("day model: coverSlot and slotHours stretch the hours over a plan slot running outside them", () => {
  assert.deepEqual(coverSlot(DAY, { start: "8:00", end: "08:45" }, at(10, 8, 10)), { ...DAY, workday_start: "08:00" });
  const late = coverSlot(DAY, { start: "22:30", end: "23:15" }, at(10, 22, 40));
  assert.deepEqual(late, { ...DAY, workday_end: "23:15" });
  assert.equal(dayPhase(at(10, 22, 40), late), "workday");
  assert.equal(coverSlot(DAY, { start: "10:00", end: "11:00" }, at(10, 10, 10)), DAY, "inside working hours nothing changes");
  assert.equal(coverSlot(DAY, { start: "later", end: "08:45" }, at(10, 8, 10)), DAY);
  const blocks = [{ start: "08:00", end: "08:45", task_id: 1 }];
  assert.equal(slotHours(DAY, blocks, 1, at(10, 8, 10)).workday_start, "08:00");
  assert.equal(slotHours(DAY, blocks, 1, at(10, 8, 35)), DAY, "10 min left: the slot no longer leads");
  assert.equal(slotHours(DAY, blocks, 2, at(10, 8, 10)), DAY, "another task's slot");
  assert.equal(slotHours(DAY, blocks, null, at(10, 8, 10)), DAY);
});

test("profile: a manual free time set at night expires when the day rolls over, not at the end of the next day", () => {
  db().prepare(`DELETE FROM events`).run();
  db().prepare(`DELETE FROM plans`).run();
  saveProfile({ workday_start: "09:00", workday_end: "22:00" });
  repo.insert("events", { title: "CSC 263 lecture", start_at: "2026-10-10T10:00", end_at: "2026-10-10T12:00", kind: "class" });
  repo.insert("events", { title: "Evening seminar", start_at: "2026-10-10T20:00", end_at: "2026-10-10T22:00", kind: "class" });
  const set = (min: number | null, now: Date) => saveDayState({ date: "2026-10-10", energy: null, available_min: min }, now);
  // 01:00 Saturday is Friday night: was available_until null, so "60 min, set by you" ranked all Saturday.
  set(60, at(10, 1));
  assert.equal(getDayState("2026-10-10", at(10, 1)).available_until, "2026-10-10T04:00");
  assert.equal(rankingInputs(at(10, 3)).availableMin, 60, "it holds for the night");
  for (const h of [11, 15, 20]) assert.equal(rankingInputs(at(10, h)).day.available_min, null, `${h}:00 ranks by the calendar again`);
  assert.equal(rankingInputs(at(10, 15)).availableMin, 300);
  // Before the workday it lasts for the day's first window; with no window left, until the workday ends.
  set(null, at(10, 5));
  set(45, at(10, 5));
  assert.equal(getDayState("2026-10-10", at(10, 5)).available_until, "2026-10-10T10:00");
  set(null, at(10, 20, 30));
  set(30, at(10, 20, 30));
  assert.equal(getDayState("2026-10-10", at(10, 20, 30)).available_until, "2026-10-10T22:00");
  set(null, at(10, 20, 30));
});

test("header: the planned readout counts work blocks only; meals, the gym and a commute hold time and are not work (value_real-6)", () => {
  assert.equal(
    plannedMinutes([
      { start: "09:00", end: "10:00", kind: "task" },
      { start: "10:00", end: "10:30", kind: "focus" },
      { start: "10:30", end: "11:00", kind: null },
      { start: "12:00", end: "13:00", kind: "meal" },
      { start: "15:00", end: "16:30", kind: "gym" },
      { start: "8:30", end: "8:45", kind: "commute" },
      { start: "17:00", end: "18:00", kind: "free" },
      { start: "18:00", end: "18:30", kind: "break" },
      { start: "7:15", end: "8:00", kind: "task" },
      { start: "soon", end: "20:00", kind: "task" },
    ]),
    60 + 30 + 30 + 45,
  );
});

test("assistant: log_habit's default day is the habit day, as on Goals (a 01:30 check-in counts for the evening before)", () => {
  db().prepare(`DELETE FROM habit_logs`).run();
  db().prepare(`DELETE FROM habits`).run();
  saveProfile({ workday_start: "09:00", workday_end: "22:00" });
  const h = repo.insert<{ id: number }>("habits", { name: "Journal", cadence: "daily", target_per_week: 7 });
  mock.timers.enable({ apis: ["Date"], now: at(10, 1, 30).getTime() });
  try {
    const out = TOOLS.log_habit.run({ habit_id: h.id }) as { date: string };
    assert.equal(out.date, "2026-10-09");
  } finally {
    mock.timers.reset();
  }
  const rows = db().prepare(`SELECT date FROM habit_logs WHERE habit_id = ?`).all(h.id) as { date: string }[];
  assert.deepEqual(rows.map((r) => r.date), ["2026-10-09"]);
});
