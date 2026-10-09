import assert from "node:assert/strict";
import { test } from "node:test";
import { areaBar, areaFill, areaOf, areaOfTask, areaText } from "../src/lib/area";
import {
  dayHeading,
  percentChange,
  daysAway,
  dueLabel,
  fmtDuration,
  fmtRange,
  fmtTime,
  fmtTimer,
  focusElapsed,
  formatDay,
  longDate,
  modelLabel,
  monthDay,
  monthYear,
  parseUtc,
  pluralize,
  reasonLabel,
  reasonSentence,
  relTime,
  shortDay,
  toolVerb,
  weekdayMonthDay,
  weekRange,
} from "../src/lib/format";
import { effectiveAvailableMin, freeWindow, freeWindows, isWorkingTime, planCommitments } from "../src/lib/freewindow";
import { fuzzyScore, fuzzySearch } from "../src/lib/fuzzy";
import { countsWorkouts, courseHealth, goalHealth, gradeCoverage, gradePicture, projectHealth, workoutInstant } from "../src/lib/health";

// Pure, isomorphic helpers: format, freewindow, health, fuzzy, area. Thursday Oct 8 2026, local time.
const now = new Date(2026, 9, 8, 12, 0);
const NB = " ";
const sqlite = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
const daysAgo = (n: number) => sqlite(new Date(now.getTime() - n * 86_400_000));

test("format: due labels follow §2.5", () => {
  const cases: [string, string, string][] = [
    ["2026-10-08", "Today", "bad"],
    ["2026-10-08T09:00", "Today", "bad"],
    ["2026-10-09", "Tomorrow", "warn"],
    ["2026-10-10", "Sat", "warn"],
    ["2026-10-11", "Sun", "muted"],
    ["2026-10-14", "Wed", "muted"],
    ["2026-10-15", "Oct 15", "muted"],
    ["2027-10-17", "Oct 17, 2027", "muted"],
    ["2026-10-07", "Yesterday", "bad"],
    ["2026-10-01", "Oct 1", "bad"],
  ];
  for (const [date, text, tone] of cases) assert.deepEqual(dueLabel(date, now), { text, tone }, date);
  assert.equal(dueLabel(null, now), null);
});

test("format: day labels in one module", () => {
  assert.equal(monthDay("2026-10-07"), "Oct 7");
  assert.equal(monthDay(new Date(2025, 9, 7), now), "Oct 7, 2025");
  assert.equal(monthDay("2025-10-07"), "Oct 7", "without now, no year");
  assert.equal(shortDay("2026-10-10"), "Sat 10");
  assert.equal(weekdayMonthDay("2026-10-02"), "Fri Oct 2");
  assert.deepEqual(
    ["2026-10-08", "2026-10-07", "2026-10-05", "2025-10-06"].map((d) => dayHeading(d, now)),
    ["Today", "Yesterday", "Mon Oct 5", "Mon Oct 6, 2025"],
  );
  assert.equal(longDate(now), "Thursday, October 8");
  assert.equal(weekRange("2026-10-05"), "Oct 5–11");
  assert.equal(weekRange("2026-09-28"), "Sep 28 – Oct 4");
  assert.equal(monthYear("2027-06-05"), "Jun 2027");
  assert.equal(modelLabel("claude-opus-5-5"), "Claude Opus 5.5");
  assert.equal(modelLabel("claude-sonnet-4-5-20250929"), "Claude Sonnet 4.5");
  assert.deepEqual([0.045, 0.04, 0.171, -0.333, 0.0951].map(percentChange), ["4.5%", "4%", "17%", "33%", "9.5%"]);
});

test("format: durations, times and ranges", () => {
  assert.deepEqual([10, 50, 60, 90, 120].map((m) => fmtDuration(m)), ["10m", "50m", "1h", `1h${NB}30m`, "2h"]);
  assert.deepEqual([50, 120, 90].map((m) => fmtDuration(m, "sentence")), [`50${NB}min`, `2${NB}h`, `1${NB}h${NB}30${NB}min`]);
  assert.equal(fmtDuration(null), "—");
  assert.equal(fmtDuration(-4, "sentence"), `−4${NB}min`);
  assert.equal(fmtTime(553), "09:13");
  assert.equal(fmtTime(new Date(2026, 9, 8, 9, 5)), "09:05");
  assert.equal(fmtTime("2026-10-08T10:00"), "10:00");
  assert.equal(fmtTime("9:00"), "09:00");
  assert.equal(fmtRange("10:00", "11:30"), "10:00–11:30");
});

test("format: feed times, plurals and UTC timestamps", () => {
  assert.equal(relTime(new Date(now.getTime() - 30_000), now), "now");
  assert.equal(relTime(sqlite(new Date(now.getTime() - 12 * 60_000)), now), "12m", "SQLite timestamps are UTC");
  assert.equal(relTime(new Date(now.getTime() - 3 * 3_600_000), now), "3h");
  assert.equal(relTime(new Date(2026, 9, 6, 9, 0), now), "Tue");
  assert.equal(relTime(new Date(2026, 8, 30, 9, 0), now), "Sep 30");
  assert.equal(parseUtc("2026-10-08 14:00:00").toISOString(), "2026-10-08T14:00:00.000Z");
  assert.equal(parseUtc("2026-10-08T14:00:00.000Z").toISOString(), "2026-10-08T14:00:00.000Z");
  assert.deepEqual([pluralize(1, "task"), pluralize(2, "task"), pluralize(0, "session"), pluralize(3, "activity", "activities")], [
    "1 task",
    "2 tasks",
    "0 sessions",
    "3 activities",
  ]);
});

test("format: reasons read as one sentence", () => {
  const spec = "Due Monday, 30% of your CSC 263 grade, and it moves “Graduate successfully”.";
  const opts = { deadline: "2026-10-12" };
  assert.equal(reasonSentence(["due in 4 days", "30% of CSC 263 grade", 'moves "Graduate successfully"'], opts), spec);
  assert.equal(reasonSentence(["due in 4 days", 'moves "Graduate successfully"', "30% of CSC 263 grade"], opts), spec, "engine order");
  assert.equal(reasonSentence(["due in 4 days"]), "Due in 4 days.");
  assert.equal(reasonSentence(["due tomorrow"]), "Due tomorrow.");
  assert.equal(reasonSentence(["due today", "30% of CSC 263 grade"]), "Due today and it’s 30% of your CSC 263 grade.");
  assert.equal(reasonSentence(["deferred 4×", "unblocks 1 task"]), "Deferred 4 times and it unblocks 1 task.");
  assert.equal(reasonSentence(["marked top priority", "scheduled for today", "already in progress"]), "Marked top priority and it’s scheduled for today.");
  assert.equal(reasonSentence([]), "");
  assert.equal(reasonLabel("deferred 4×"), "Deferred 4×");
  assert.equal(reasonLabel("30% of CSC 263 grade"), "30% of CSC 263 grade");
  assert.equal(reasonLabel('moves "Ship it"'), "Moves “Ship it”");
});

test("format: approval verbs never show tool names", () => {
  assert.equal(toolVerb("delete_task"), "Delete task");
  assert.equal(toolVerb("delete_calendar_event"), "Cancel event");
  assert.equal(toolVerb("update_project", { status: "archived" }), "Archive project");
  assert.equal(toolVerb("update_goal", { status: "dropped" }), "Archive goal");
  assert.equal(toolVerb("update_goal", { priority: 1 }), "Change priority");
  assert.equal(toolVerb("mystery_tool"), "Apply change");
});

test("freewindow: working hours, including past midnight", () => {
  const day = { workday_start: "09:00", workday_end: "22:00" };
  const night = { workday_start: "18:00", workday_end: "02:00" };
  assert.deepEqual(["08:59", "09:00", "21:59", "22:00", "23:30"].map((t) => isWorkingTime(t, day)), [false, true, true, false, false]);
  assert.deepEqual(["17:59", "18:00", "23:30", "01:59", "02:00", "10:00"].map((t) => isWorkingTime(t, night)), [false, true, true, true, false, false]);
});

test("freewindow: the gap until the next commitment", () => {
  const hours = { workday_start: "09:00", workday_end: "22:00" };
  const lecture = { id: 1, title: "CSC 263 lecture", start_at: "2026-10-08T10:00", end_at: "2026-10-08T11:30" };
  const meeting = { id: 2, title: "Standup", start_at: "2026-10-08T14:00", end_at: "2026-10-08T14:15" };
  const allDay = { id: 3, title: "Thanksgiving", start_at: "2026-10-08", end_at: null };
  const events = [meeting, allDay, lecture];

  assert.deepEqual(freeWindow(events, new Date(2026, 9, 8, 9, 13, 40), hours), {
    start: "2026-10-08T09:13",
    end: "2026-10-08T10:00",
    minutes: 47,
    nextEvent: lecture,
  });
  const during = freeWindow(events, new Date(2026, 9, 8, 10, 30), hours)!;
  assert.deepEqual([during.start, during.end, during.minutes, during.nextEvent?.id], ["2026-10-08T11:30", "2026-10-08T14:00", 150, 2], "starts when the event in progress ends");
  const evening = freeWindow(events, new Date(2026, 9, 8, 19, 0), hours)!;
  assert.deepEqual([evening.end, evening.minutes, evening.nextEvent], ["2026-10-08T22:00", 180, null], "free until the workday ends");
  assert.equal(freeWindow(events, new Date(2026, 9, 8, 22, 30), hours), null, "after the workday");
  assert.deepEqual(
    freeWindows(events, new Date(2026, 9, 8, 9, 0), hours).map((w) => w.minutes),
    [60, 150, 465],
  );
  const late = freeWindow([], new Date(2026, 9, 8, 23, 0), { workday_start: "18:00", workday_end: "02:00" })!;
  assert.deepEqual([late.end, late.minutes], ["2026-10-09T02:00", 180], "a workday past midnight");
});

test("freewindow: lunch, class and event plan blocks are commitments; task blocks stay flexible", () => {
  const blocks = [
    { start: "09:00", end: "09:50", title: "Study CSC", kind: "task", task_id: 2 },
    { start: "12:00", end: "12:30", title: "Lunch", kind: "break" },
    { start: "13:00", end: "14:00", title: "MAT 223 lecture", kind: "class" },
    { start: "15:00", end: "15:30", title: "Free", kind: "free" },
    { start: "17:30", end: "18:30", title: "Gym", kind: "gym", task_id: 10 },
  ];
  const commitments = planCommitments(blocks, "2026-10-08");
  assert.deepEqual(commitments.map((c) => c.title), ["Lunch", "MAT 223 lecture"]);
  const w = freeWindow(commitments, new Date(2026, 9, 8, 11, 42), { workday_start: "09:00", workday_end: "22:00" })!;
  assert.equal(w.minutes, 18);
  assert.equal(w.nextEvent?.title, "Lunch");
});

test("freewindow: with now, later task blocks hold their time as soft commitments", () => {
  const blocks = [
    { start: "17:00", end: "18:15", title: "Study CSC", kind: "task", task_id: 2 },
    { start: "19:00", end: "20:00", title: "Script first YouTube video", kind: "task", task_id: 7 },
    { start: "20:30", end: "21:00", title: "Done already", kind: "task", task_id: 8 },
    { start: "21:00", end: "21:30", title: "Free", kind: "free" },
  ];
  const now = new Date(2026, 9, 8, 18, 15);
  const hours = { workday_start: "09:00", workday_end: "22:00" };
  // Without now, as before: task blocks stay flexible.
  assert.deepEqual(planCommitments(blocks, "2026-10-08"), []);
  const held = planCommitments(blocks, "2026-10-08", now, (id) => id === 8);
  assert.deepEqual(
    held.map((c) => [c.title, c.soft, c.task_id]),
    [["Script first YouTube video", true, 7]],
    "a block already running or ended holds nothing; a skipped task holds nothing",
  );
  const w = freeWindow(held, now, hours)!;
  assert.deepEqual([w.end, w.minutes, w.nextEvent?.title], ["2026-10-08T19:00", 45, "Script first YouTube video"]);
  // A block starting this minute is the Now task's slot, not a commitment.
  assert.deepEqual(planCommitments(blocks, "2026-10-08", new Date(2026, 9, 8, 19, 0)).map((c) => c.title), ["Done already"]);
});

test("freewindow: manual free time wins until it expires, else the calendar", () => {
  const window = { start: "2026-10-08T09:13", end: "2026-10-08T10:00", minutes: 47, nextEvent: null };
  assert.equal(effectiveAvailableMin({ available_min: 60 }, window), 60);
  assert.equal(effectiveAvailableMin({ available_min: null }, window), 47);
  assert.equal(effectiveAvailableMin({ available_min: null }, null), null);
});

test("health: projects", () => {
  const created = daysAgo(30);
  const open = (reschedule_count = 0, deadline: string | null = null) => ({ reschedule_count, deadline });
  assert.deepEqual(projectHealth({ open: [open(3)], lastDoneAt: daysAgo(1), createdAt: created }, now), { tone: "warn", label: "Stuck" });
  assert.deepEqual(projectHealth({ open: [open(), open(0, "2026-10-07")], lastDoneAt: daysAgo(1), createdAt: created }, now), { tone: "bad", label: "Overdue" });
  assert.deepEqual(projectHealth({ open: [open()], lastDoneAt: daysAgo(9), createdAt: created }, now), { tone: "none", label: "Stalled, 9 days" });
  assert.deepEqual(projectHealth({ open: [], lastDoneAt: null, createdAt: created }, now), { tone: "warn", label: "No next step" });
  assert.deepEqual(projectHealth({ open: [open(0, "2026-10-08")], lastDoneAt: daysAgo(2), createdAt: created }, now), { tone: "good", label: "On track" });
});

test("health: goals", () => {
  const created = daysAgo(30);
  assert.equal(goalHealth({ open: 0, doneLast7: 2, lastDoneAt: daysAgo(1), createdAt: created }, now).label, "No next step");
  assert.deepEqual(goalHealth({ open: 4, doneLast7: 0, lastDoneAt: daysAgo(9), createdAt: created }, now), {
    tone: "none",
    label: "Stalled, 9 days",
    detail: "Last task done 9 days ago.",
  });
  assert.equal(goalHealth({ open: 1, doneLast7: 0, lastDoneAt: null, createdAt: created }, now).label, "Stalled");
  assert.deepEqual(goalHealth({ open: 2, doneLast7: 3, lastDoneAt: daysAgo(1), createdAt: created }, now), { tone: "good", label: "On track, 3 done" });
  assert.deepEqual(
    goalHealth({ open: 2, doneLast7: 0, lastDoneAt: null, createdAt: daysAgo(2) }, now),
    { tone: "none", label: "New, nothing done yet" },
    "too new to stall, and nothing done to call it on track",
  );
  assert.deepEqual(
    goalHealth({ open: 1, doneLast7: 0, lastDoneAt: daysAgo(30), createdAt: daysAgo(0) }, now),
    { tone: "none", label: "Stalled, 30 days", detail: "Last task done 30 days ago." },
    "the grace is for goals with nothing done: a new goal over old work stalls like the work",
  );
  // Every On track carries its count: no bare "On track" is reachable.
  for (const created of [daysAgo(0), daysAgo(3), daysAgo(30)])
    for (const last of [null, daysAgo(8), daysAgo(40)])
      assert.notEqual(goalHealth({ open: 1, doneLast7: 0, lastDoneAt: last, createdAt: created }, now).label, "On track");
});

test("health: workouts count for health goals at local noon, never in the future", () => {
  assert.equal(countsWorkouts({ area: "health" }), true);
  assert.equal(countsWorkouts({ area: "career" }), false);
  const evening = new Date(2026, 9, 8, 19, 38);
  assert.deepEqual(workoutInstant("2026-10-06", evening), new Date(2026, 9, 6, 12));
  assert.deepEqual(workoutInstant("2026-10-08", evening), new Date(2026, 9, 8, 12));
  const morning = new Date(2026, 9, 8, 8, 0);
  assert.deepEqual(workoutInstant("2026-10-08", morning), morning, "a morning workout logged today is now, not noon");
  assert.equal(workoutInstant("2026-10-09", evening), null, "a workout dated after today is a plan");
  assert.equal(workoutInstant("soon", evening), null);
});

test("health: courses and grade coverage", () => {
  // Earned 14 of 20 graded; 50 listed upcoming and 30 unlisted remain: need (80 − 14) / 80 = 82.5%.
  const g = gradePicture([{ weight: 20, grade: 70 }, { weight: 50, grade: null }], 80);
  assert.deepEqual([g.current, g.earned, g.remainingWeight, g.unlistedWeight, g.needed, g.maxPossible], [70, 14, 80, 30, 82.5, 94]);
  assert.deepEqual(courseHealth(g), { tone: "warn", label: "At risk" });
  assert.equal(gradeCoverage(g), "20% graded, 30% not listed yet");

  assert.deepEqual(courseHealth(gradePicture([{ weight: 30, grade: 90 }, { weight: 70, grade: null }], 80)), { tone: "good", label: "On track" });
  assert.deepEqual(courseHealth(gradePicture([{ weight: 50, grade: 20 }, { weight: 50, grade: null }], 80)), {
    tone: "bad",
    label: "Off track",
    detail: "Target out of reach. Max possible 60%.",
  });
  assert.deepEqual(courseHealth(gradePicture([{ weight: 40, grade: null }], 75)), { tone: "none", label: "No grades yet" });
  assert.equal(courseHealth(gradePicture([{ weight: 40, grade: 80 }], null)), null);
  assert.equal(gradeCoverage(gradePicture([{ weight: 100, grade: 80 }], 75)), "100% graded");
});

test("fuzzy: word starts, runs, synonyms, keywords and recency", () => {
  assert.ok(fuzzyScore("gt", "Go to Tasks") !== null);
  assert.equal(fuzzyScore("xyz", "Go to Tasks"), null);
  assert.ok(fuzzyScore("cale", "Calendar")! > fuzzyScore("cale", "Upscale photos")!, "a word start beats a match inside a word");
  assert.ok(fuzzyScore("complete", "Done") !== null, "synonyms");
  assert.ok(fuzzyScore("compl", "Done") !== null, "synonyms while typing");

  const actions = [{ label: "Done" }, { label: "Complete" }, { label: "Delete" }];
  assert.deepEqual(fuzzySearch(actions, "complete", { text: (a) => a.label }).map((r) => r.item.label), ["Complete", "Done"]);

  const tasks = [
    { title: "Start startup validation", project: "ZamonPrep" },
    { title: "Study CSC chapter 5", project: "University" },
  ];
  const hits = fuzzySearch(tasks, "zamon valid", { text: (t) => t.title, keywords: (t) => [t.project] });
  assert.deepEqual(hits.map((h) => h.item.title), ["Start startup validation"], "words may match the label or a keyword");

  const twins = [
    { label: "Log workout", usedAt: Date.now() - 30 * 86_400_000 },
    { label: "Log workout", usedAt: Date.now() - 60_000 },
  ];
  const ranked = fuzzySearch(twins, "log", { text: (t) => t.label, usedAt: (t) => t.usedAt });
  assert.equal(ranked[0].item, twins[1], "recent use breaks ties");
  assert.equal(fuzzySearch(twins, "", { text: (t) => t.label, usedAt: (t) => t.usedAt })[0].item, twins[1], "empty query keeps everything");
});

test("fuzzy: from three letters, no scattered matches", () => {
  // "cal" in the palette: Calendar, not the letters strewn through other labels.
  const labels = [
    "Calendar",
    "YouTube channel",
    "CSC 263 Data Structures & Analysis",
    "CSC A2 — implement hash table",
    "Set up vLLM locally",
    "Script first YouTube video",
  ];
  const hits = fuzzySearch(labels, "cal", { text: (l) => l, keywords: (l) => (l.startsWith("Script") ? ["YouTube channel"] : []) });
  assert.deepEqual(hits.map((h) => h.item), ["Calendar"]);
  assert.equal(fuzzyScore("cal", "Local time"), null, "three letters inside a word are noise");
  assert.equal(fuzzyScore("cal", "Check goal alignment"), null, "a lone first letter, then a run elsewhere");

  // Runs that each start a word still match, across spaces, digits and camelCase.
  assert.ok(fuzzyScore("csc263", "CSC 263") !== null);
  assert.ok(fuzzyScore("linalg", "Linear Algebra") !== null);
  assert.ok(fuzzyScore("logw", "Log workout") !== null);
  assert.ok(fuzzyScore("zamonp", "ZamonPrep") !== null);
  assert.ok(fuzzyScore("pmd", "Plan my day") !== null, "initials");
  assert.ok(fuzzyScore("cga", "Check goal alignment") !== null, "initials");
  assert.ok(fuzzyScore("bst", "Study CSC — Chapter 5 (BSTs)") !== null);
  assert.equal(fuzzyScore("chnl", "YouTube channel"), null);
  // From four letters, one unbroken run inside a word counts, below a word start.
  assert.ok(fuzzyScore("table", "Implement hashtable") !== null);
  assert.ok(fuzzyScore("table", "Table of contents")! > fuzzyScore("table", "Implement hashtable")!);
  // Short words stay loose; synonyms still stand in.
  assert.ok(fuzzyScore("gt", "Go to Tasks") !== null);
  assert.ok(fuzzyScore("finish", "Complete session") !== null);
});

test("area: mapping and literal class names", () => {
  assert.deepEqual(["university", "startup", "learning", "content", "personal", "health", "class", "gym"].map(areaOf), [
    "sea",
    "copper",
    "violet",
    "rose",
    "slate",
    "moss",
    "sea",
    "moss",
  ]);
  assert.deepEqual([areaOf("meeting"), areaOf(null), areaOf("constructor")], ["slate", "slate", "slate"]);
  const projects = [{ id: 1, kind: "startup" }];
  const goals = [{ id: 5, area: "health" }];
  assert.equal(areaOfTask({ project_id: 1, course_id: 7, goal_id: null }, { projects, goals }), "copper");
  assert.equal(areaOfTask({ project_id: null, course_id: 7, goal_id: null }, { projects, goals }), "sea");
  assert.equal(areaOfTask({ project_id: null, course_id: null, goal_id: 5 }, { projects, goals }), "moss");
  assert.deepEqual([areaBar("sea"), areaFill("rose"), areaText("moss")], ["bg-area-sea-bar", "bg-area-rose-fill", "text-area-moss-text"]);
});

test("format: days in fields and sentences", () => {
  assert.equal(formatDay("2026-10-12", now), "Mon, Oct 12");
  assert.equal(formatDay("2026-10-12T23:59", now), "Mon, Oct 12");
  assert.equal(formatDay("2027-10-12", now), "Tue, Oct 12, 2027");
  assert.equal(formatDay("2027-10-12", null), "Tue, Oct 12", "no year while prerendering");
  assert.equal(formatDay("not a date", now), "");
  assert.equal(daysAway("2026-10-08", now), "today");
  assert.equal(daysAway("2026-10-09", now), "tomorrow");
  assert.equal(daysAway("2026-10-07", now), "yesterday");
  assert.equal(daysAway("2026-10-12T23:59", now), "in 4 days");
  assert.equal(daysAway("2026-10-05", now), "3 days ago");
});

test("format: running timers", () => {
  assert.equal(fmtTimer(0), "0:00");
  assert.equal(fmtTimer(-5000), "0:00");
  assert.equal(fmtTimer(247_000), "4:07");
  assert.equal(fmtTimer((23 * 60 + 14) * 1000 + 999), "23:14");
  assert.equal(fmtTimer((65 * 60 + 9) * 1000), "1:05:09");

  // A session's elapsed time: from SQLite UTC or ISO, and never 0:00 right after Start (§3.7).
  const started = new Date(2026, 9, 8, 11, 36, 46);
  assert.equal(fmtTimer(focusElapsed(started.toISOString(), started)), "0:01");
  assert.equal(fmtTimer(focusElapsed(started.toISOString(), new Date(started.getTime() - 3000))), "0:01", "clock skew");
  assert.equal(fmtTimer(focusElapsed(sqlite(started), now)), "23:14");
  assert.equal(fmtTimer(focusElapsed(started.toISOString(), now)), "23:14");
});
