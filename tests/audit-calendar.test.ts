import "./setup";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { POST as importRoute } from "../src/app/api/calendar/import/route";
import { addCalendar } from "../src/app/calendar/_components/actions";
import { bodyFromForm, formFromEvent, formFromValues, type EventValues } from "../src/app/calendar/_components/EventForm";
import {
  ALL_ON,
  HIDDEN_PLAN_KINDS,
  buildModel,
  layoutDay,
  newEventStart,
  nextFreeSlot,
  wallSpan,
  type CalData,
  type GridItem,
} from "../src/app/calendar/_components/model";
import { dueSoon } from "../src/app/calendar/_components/CalendarRail";
import { executeTool } from "../src/lib/ai/tools";
import {
  courseCodesOf,
  eventCourse,
  eventKind,
  exportFeed,
  importFile,
  syncSource,
  syncedEventRefusal,
  UNEXPORTED_PLAN_KINDS,
} from "../src/lib/calendar";
import { db } from "../src/lib/db";
import { expandSeries, foldLine, parseDuration, parseIcs, parseIcsDate } from "../src/lib/ics";
import * as repo from "../src/lib/repo";
import { isoDate } from "../src/lib/time";
import type { Assessment, CalendarEvent, Task } from "../src/lib/types";

// The Oct 10 2026 audit's calendar cluster: DST days on the grid, recurrence in a series' own zone,
// BYDAY/BYMONTHDAY, DURATION, the export feed, sync identity, .ics file import and the Due lane.
// Every wall clock here is Toronto's, as on the user's Mac; Node reads TZ again when it changes.
process.env.TZ = "America/Toronto";

const ics = (...events: string[][]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const starts = (props: string[], from = new Date(2026, 8, 1), to = new Date(2027, 3, 30)) =>
  parseIcs(ics(["UID:x", "SUMMARY:t", ...props]), from, to).map((e) => e.start);
const at = (s: string) => new Date(`${s}:00`);
const item = (key: string, start: string, end: string): GridItem => ({
  type: "event",
  key,
  start: at(start),
  end: at(end),
  title: key,
  area: "slate",
  event: { id: 0, title: key, start_at: start, end_at: end, location: null, kind: "event", notes: null, source_id: null, uid: null, created_at: "" },
});

// ---------- calendar_university-3: the grid on DST days ----------

test("DST: blocks sit at their wall-clock time on the days the clocks change", () => {
  const fall = "2026-11-01"; // 25 hours long in Toronto
  const placed = layoutDay(
    [
      item("gym", `${fall}T07:00`, `${fall}T08:00`),
      item("late", `${fall}T23:15`, `${fall}T23:45`),
      item("evening", `${fall}T22:00`, `${fall}T23:30`),
      item("overnight", "2026-10-31T23:00", `${fall}T07:00`),
    ],
    fall,
  );
  const span = Object.fromEntries(placed.map((p) => [p.item.key, [p.top, p.bottom, p.before, p.after]]));
  assert.deepEqual(span.gym, [420, 480, false, false], "07:00 is on the 07 row, as its label says");
  assert.deepEqual(span.late, [1395, 1425, false, false], "a late event no longer falls off the 25-hour day");
  assert.deepEqual(span.evening, [1320, 1410, false, false]);
  assert.deepEqual(span.overnight, [0, 420, true, false]);

  const spring = "2027-03-14"; // 23 hours long
  const [gym] = layoutDay([item("gym", `${spring}T07:00`, `${spring}T08:00`)], spring);
  assert.deepEqual([gym.top, gym.bottom], [420, 480]);
  // New event's free slot reads the same clock: 07:00 is taken on the spring-forward day.
  assert.equal(nextFreeSlot([item("gym", `${spring}T07:00`, `${spring}T08:00`)], spring, 7 * 60, 60), 8 * 60);
  assert.equal(nextFreeSlot([item("gym", `${fall}T07:00`, `${fall}T08:00`)], fall, 7 * 60, 60), 8 * 60);
});

test("DST: the hour that repeats keeps its real length, and spans stay inside the day", () => {
  // 01:30 EDT to 01:30 EST is an hour that reads as no time on the clock.
  const start = new Date(Date.UTC(2026, 10, 1, 5, 30));
  const end = new Date(Date.UTC(2026, 10, 1, 6, 30));
  assert.deepEqual(wallSpan(start, end, "2026-11-01"), { top: 90, bottom: 150, before: false, after: false });
  assert.equal(wallSpan(at("2026-10-31T10:00"), at("2026-10-31T11:00"), "2026-11-01"), null);
  assert.deepEqual(wallSpan(at("2026-11-01T22:00"), at("2026-11-02T01:00"), "2026-11-01"), { top: 1320, bottom: 1440, before: false, after: true });
  assert.deepEqual(wallSpan(at("2026-11-01T22:00"), at("2026-11-02T00:00"), "2026-11-01"), { top: 1320, bottom: 1440, before: false, after: false });
});

// ---------- calendar_university-4, code_correctness-17: a series repeats in its own zone ----------

test("ICS: a series in another zone or in UTC keeps its time there across DST", () => {
  assert.deepEqual(starts(["DTSTART;TZID=Asia/Tashkent:20261022T200000", "RRULE:FREQ=WEEKLY;COUNT=4"]), [
    "2026-10-22T11:00",
    "2026-10-29T11:00",
    "2026-11-05T10:00", // Toronto is on EST from Nov 1; Tashkent's 20:00 is still 15:00Z
    "2026-11-12T10:00",
  ]);
  assert.deepEqual(starts(["DTSTART:20261014T130000Z", "RRULE:FREQ=WEEKLY;COUNT=5"]).slice(2), ["2026-10-28T09:00", "2026-11-04T08:00", "2026-11-11T08:00"]);
  // London leaves DST a week before Toronto: 15:00 London is 11:00 Toronto on Oct 28.
  assert.deepEqual(starts(["DTSTART;TZID=Europe/London:20261021T150000", "RRULE:FREQ=WEEKLY;COUNT=3"]), ["2026-10-21T10:00", "2026-10-28T11:00", "2026-11-04T10:00"]);
  // Control: a Toronto series stays at 19:00.
  assert.deepEqual(starts(["DTSTART;TZID=America/Toronto:20261029T190000", "RRULE:FREQ=WEEKLY;COUNT=2"]), ["2026-10-29T19:00", "2026-11-05T19:00"]);
  // Outlook's Windows zone names map to IANA ones.
  assert.deepEqual(starts(['DTSTART;TZID="West Asia Standard Time":20261105T200000']), ["2026-11-05T10:00"]);
});

test("ICS: a wall time the clocks skip reads with the offset before the gap, and a repeated one as its first pass, east or west of UTC", () => {
  const utc = (value: string, zone: string) => parseIcsDate(value, zone)!.date.toISOString();
  // Spring forward (RFC 5545 3.3.5): London's 01:30 and Paris's 02:30 don't exist on Mar 28 2027.
  assert.equal(utc("20270328T013000", "Europe/London"), "2027-03-28T01:30:00.000Z");
  assert.equal(utc("20270328T023000", "Europe/Paris"), "2027-03-28T01:30:00.000Z");
  assert.equal(utc("20270314T023000", "America/Toronto"), "2027-03-14T07:30:00.000Z");
  assert.equal(utc("20261004T023000", "Australia/Sydney"), "2026-10-03T16:30:00.000Z");
  // Fall back: the first 01:30 (still on summer time).
  assert.equal(utc("20271031T013000", "Europe/London"), "2027-10-31T00:30:00.000Z");
  assert.equal(utc("20261101T013000", "America/New_York"), "2026-11-01T05:30:00.000Z");
  assert.equal(utc("20270404T023000", "Australia/Sydney"), "2027-04-03T15:30:00.000Z");
  // Either side of a change, and far from one.
  assert.equal(utc("20270328T005959", "Europe/London"), "2027-03-28T00:59:59.000Z");
  assert.equal(utc("20270328T030000", "Europe/London"), "2027-03-28T02:00:00.000Z");
  assert.equal(utc("20261010T120000", "Pacific/Kiritimati"), "2026-10-09T22:00:00.000Z");
  // A daily 01:30 London series: on the change day the skipped 01:30 is 02:30 BST, the same instant
  // as the days before (21:30 Toronto), not an hour early; from the next day it is 01:30 BST.
  assert.deepEqual(
    starts(["DTSTART;TZID=Europe/London:20270326T013000", "RRULE:FREQ=DAILY;COUNT=4"], new Date(2027, 2, 20), new Date(2027, 3, 5)),
    ["2027-03-25T21:30", "2027-03-26T21:30", "2027-03-27T21:30", "2027-03-28T20:30"],
  );
});

test("ICS: EXDATE and RECURRENCE-ID in another zone match their occurrence (no ghost, no duplicate)", () => {
  const evs = parseIcs(
    ics(
      ["UID:standup", "SUMMARY:Standup", "DTSTART;TZID=Asia/Tashkent:20261022T200000", "RRULE:FREQ=WEEKLY;COUNT=5", "EXDATE;TZID=Asia/Tashkent:20261105T200000"],
      ["UID:standup", "SUMMARY:Standup (moved)", "RECURRENCE-ID;TZID=Asia/Tashkent:20261112T200000", "DTSTART;TZID=Asia/Tashkent:20261112T210000"],
      ["UID:standup", "SUMMARY:Standup", "RECURRENCE-ID;TZID=Asia/Tashkent:20261119T200000", "STATUS:CANCELLED", "DTSTART;TZID=Asia/Tashkent:20261119T200000"],
    ),
    new Date(2026, 9, 1),
    new Date(2026, 11, 31),
  );
  assert.deepEqual(
    evs.map((e) => `${e.start} ${e.title}`),
    ["2026-10-22T11:00 Standup", "2026-10-29T11:00 Standup", "2026-11-12T11:00 Standup (moved)"],
  );
  // The moved instance keeps the id of the slot it replaced, so a sync updates that one row.
  assert.equal(evs[2].uid, "standup#20261112T150000Z");
});

test("ICS: MONTHLY and YEARLY rules with BYDAY ordinals, BYMONTHDAY and BYSETPOS; no day-31 overflow", () => {
  const tz = "DTSTART;TZID=America/Toronto:";
  assert.deepEqual(starts([`${tz}20261013T190000`, "RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=5"]), [
    "2026-10-13T19:00",
    "2026-11-10T19:00",
    "2026-12-08T19:00",
    "2027-01-12T19:00",
    "2027-02-09T19:00",
  ]);
  // Months without a 31st are skipped (RFC 5545), never rolled into the next month.
  assert.deepEqual(starts([`${tz}20261031T100000`, "RRULE:FREQ=MONTHLY;COUNT=4"]), ["2026-10-31T10:00", "2026-12-31T10:00", "2027-01-31T10:00", "2027-03-31T10:00"]);
  assert.deepEqual(starts([`${tz}20261031T100000`, "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=5"]), [
    "2026-10-31T10:00",
    "2026-11-30T10:00",
    "2026-12-31T10:00",
    "2027-01-31T10:00",
    "2027-02-28T10:00",
  ]);
  assert.deepEqual(starts([`${tz}20261030T100000`, "RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3"]), ["2026-10-30T10:00", "2026-11-27T10:00", "2026-12-25T10:00"]);
  assert.deepEqual(starts([`${tz}20261030T170000`, "RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3"]), [
    "2026-10-30T17:00",
    "2026-11-30T17:00",
    "2026-12-31T17:00",
  ]);
  // BYSETPOS counts in the whole month's set, the days before DTSTART included (RFC 5545's "3rd
  // instance of Tue, Wed or Thu": Sep 4, Oct 7, Nov 6, not a second September date).
  assert.deepEqual(
    starts([`${tz}19970904T090000`, "RRULE:FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3"], new Date(1997, 8, 1), new Date(1998, 0, 1)),
    ["1997-09-04T09:00", "1997-10-07T09:00", "1997-11-06T09:00"],
  );
  // The second weekday from Mon Oct 5: October's (Fri Oct 2) is before the start.
  assert.deepEqual(starts([`${tz}20261005T090000`, "RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=2;COUNT=3"]), [
    "2026-10-05T09:00",
    "2026-11-03T09:00",
    "2026-12-02T09:00",
  ]);
  // DAILY filtered by BYDAY skips the weekend.
  assert.deepEqual(starts([`${tz}20261016T090000`, "RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=4"]), [
    "2026-10-16T09:00",
    "2026-10-19T09:00",
    "2026-10-20T09:00",
    "2026-10-21T09:00",
  ]);
  // Feb 29 comes back only in leap years; Thanksgiving is the second Monday of October.
  assert.deepEqual(starts(["DTSTART;VALUE=DATE:20240229", "RRULE:FREQ=YEARLY;COUNT=3"], new Date(2024, 0, 1), new Date(2033, 0, 1)), ["2024-02-29", "2028-02-29", "2032-02-29"]);
  assert.deepEqual(
    starts(["DTSTART;VALUE=DATE:20261012", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=2MO;COUNT=3"], new Date(2026, 0, 1), new Date(2029, 0, 1)),
    ["2026-10-12", "2027-10-11", "2028-10-09"],
  );
});

test("ICS: a date UNTIL keeps its last day, an old open series still reaches today, WKST groups the weeks", () => {
  const tz = "DTSTART;TZID=America/Toronto:";
  assert.equal(starts([`${tz}20261103T100000`, "RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20261201"]).at(-1), "2026-12-01T10:00");
  assert.equal(starts([`${tz}20261103T100000`, "RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20261201T145959Z"]).at(-1), "2026-11-24T10:00");
  assert.deepEqual(starts([`${tz}20100101T080000`, "RRULE:FREQ=DAILY"], new Date(2026, 9, 10), new Date(2026, 9, 12, 23)), [
    "2026-10-10T08:00",
    "2026-10-11T08:00",
    "2026-10-12T08:00",
  ]);
  assert.deepEqual(starts([`${tz}20261005T100000`, "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=MO;COUNT=4"]), [
    "2026-10-05T10:00",
    "2026-10-11T10:00",
    "2026-10-19T10:00",
    "2026-10-25T10:00",
  ]);
});

// ---------- calendar_university-6: DURATION ----------

test("ICS: DURATION sets the end when there is no DTEND", () => {
  const one = (props: string[]) => parseIcs(ics(["UID:d", "SUMMARY:Office hours", ...props]), new Date(2026, 9, 1), new Date(2026, 10, 30))[0];
  assert.equal(one(["DTSTART;TZID=America/Toronto:20261014T140000", "DURATION:PT2H"]).end, "2026-10-14T16:00");
  assert.equal(one(["DTSTART;TZID=America/Toronto:20261014T140000", "DURATION:P1DT2H30M"]).end, "2026-10-15T16:30");
  assert.equal(one(["DTSTART;VALUE=DATE:20261014", "DURATION:P3D"]).end, "2026-10-17");
  // A series takes the duration for every occurrence.
  const series = parseIcs(ics(["UID:s", "SUMMARY:Lab", "DTSTART;TZID=America/Toronto:20261028T140000", "DURATION:PT3H", "RRULE:FREQ=WEEKLY;COUNT=2"]), new Date(2026, 9, 1), new Date(2026, 10, 30));
  assert.deepEqual(series.map((e) => [e.start, e.end]), [["2026-10-28T14:00", "2026-10-28T17:00"], ["2026-11-04T14:00", "2026-11-04T17:00"]]);
  assert.deepEqual(parseDuration("P2W"), { days: 14, ms: 0 });
  assert.equal(parseDuration("-PT1H"), null);
  assert.equal(parseDuration("PT"), null);
});

// ---------- calendar_university-10: what reads as a class ----------

test("kind: UofT section and course codes are classes; flights, buses and yoga are not", () => {
  for (const title of ["CCT260H5 PRA0103", "CCT219H5 LEC0101", "CCT211H5 TUT0102", "CCT260H5 F PRA0103 CC 2130", "CSC263H1 LEC0101", "CSC 263 lecture", "MAT223 tutorial", "Guest lecture"])
    assert.equal(eventKind(title), "class", title);
  for (const title of ["Flight AC 845 to Tashkent", "Team 360 review", "Bus 109 to campus", "Room 204 booking", "Pick up lab results", "Yoga class", "Dinner"])
    assert.equal(eventKind(title), "event", title);
  // The courses table's codes link a class to its course, with or without the space.
  const courses = courseCodesOf([{ id: 4, code: "CCT260H5 F" }, { id: 2, code: "CCT219H5 F" }]);
  assert.equal(eventCourse("CCT260H5 PRA0103", courses), 4);
  assert.equal(eventCourse("cct 219 midterm review", courses), 2);
  assert.equal(eventCourse("CCT2600 something", courses), null);
});

// ---------- calendar_university-11: the export feed ----------

test("export feed: folded lines, UTC times, overnight blocks end the next day, the grid's kinds, LOCATION", () => {
  const today = isoDate(new Date());
  const long = "Deep work on the ZamonPrep onboarding flow, then the investor update draft and the Pygame project";
  repo.savePlan(
    today,
    [
      { start: "23:00", end: "00:30", title: "Late build session", kind: "task" },
      { start: "12:00", end: "12:30", title: "Lunch", kind: "break" },
      { start: "10:00", end: "11:00", title: "Lecture", kind: "class" },
      { start: "14:00", end: "16:00", title: long, kind: "task" },
    ],
    "A plan",
  );
  repo.insert("events", { title: "Study group", start_at: `${today}T18:00`, end_at: `${today}T19:00`, location: "Library 3rd floor", kind: "event" });
  const feed = exportFeed();
  const lines = feed.split("\r\n");
  assert.ok(lines.every((l) => Buffer.byteLength(l, "utf8") <= 75), "every line fits in 75 octets");
  assert.ok(!feed.includes("Lunch") && !feed.includes("SUMMARY:Lecture"), "break and class blocks stay out, as on the grid");
  assert.deepEqual([...UNEXPORTED_PLAN_KINDS].sort(), [...HIDDEN_PLAN_KINDS].sort());
  assert.ok(feed.includes("LOCATION:Library 3rd floor"));
  const stamps = lines.filter((l) => /^DT(START|END):/.test(l));
  assert.ok(stamps.length > 0 && stamps.every((l) => /\d{8}T\d{6}Z$/.test(l)), "timed values are UTC");
  // Read back, every time is where it was planned, and the late block ends after midnight.
  const back = parseIcs(feed, new Date(Date.now() - 86_400_000 * 2), new Date(Date.now() + 86_400_000 * 2));
  const late = back.find((e) => e.title === "Late build session")!;
  const tomorrow = isoDate(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 1));
  assert.deepEqual([late.start, late.end], [`${today}T23:00`, `${tomorrow}T00:30`]);
  assert.equal(back.find((e) => e.title === long)?.start, `${today}T14:00`, "a folded title reads back whole");
  assert.equal(back.find((e) => e.title === "Study group")?.location, "Library 3rd floor");
  // Folding never splits a character.
  const folded = foldLine(`SUMMARY:${"Ташкент ".repeat(20)}`);
  assert.ok(folded.split("\r\n").every((l) => Buffer.byteLength(l, "utf8") <= 75));
  assert.equal(folded.replace(/\r\n /g, ""), `SUMMARY:${"Ташкент ".repeat(20)}`);
});

test("grid: a plan block that runs past midnight is drawn on both days", () => {
  const data: CalData = { events: [], plans: [{ date: "2026-10-10", blocks: [{ start: "23:00", end: "00:30", title: "Late build", kind: "task" }] }], tasks: [], assessments: [], sources: [] };
  const m = buildModel(data, [], {}, ALL_ON, ["2026-10-10", "2026-10-11"], "2026-10-10");
  const [sat] = layoutDay(m.grid.get("2026-10-10")!, "2026-10-10");
  const [sun] = layoutDay(m.grid.get("2026-10-11")!, "2026-10-11");
  assert.deepEqual([sat.top, sat.bottom, sat.after], [1380, 1440, true]);
  assert.deepEqual([sun.top, sun.bottom, sun.before], [0, 30, true]);
});

// ---------- calendar_university-12: All day, then More options ----------

test("More options keeps an all-day event all day, and the full form saves it back the same way", () => {
  const v: EventValues = { title: "Club social", day: "2026-10-14", start: 540, end: 600, allDay: true, kind: "event", location: "", notes: "" };
  const form = formFromValues(v);
  assert.equal(form.start_at, "2026-10-14", "a day with no time");
  assert.equal(form.end_at, null, "one day: no end shown");
  assert.deepEqual(bodyFromForm(form), { ...form, start_at: "2026-10-14", end_at: "2026-10-15" });
  // A multi-day all-day event shows its last day and stores the day after it.
  const trip = formFromEvent({ id: 3, title: "Reading week", start_at: "2026-10-12", end_at: "2026-10-17" });
  assert.equal(trip.end_at, "2026-10-16");
  assert.equal(bodyFromForm(trip).end_at, "2026-10-17");
  // Timed events pass through untouched.
  const timed = formFromValues({ ...v, allDay: false });
  assert.deepEqual([timed.start_at, timed.end_at], ["2026-10-14T09:00", "2026-10-14T10:00"]);
  assert.deepEqual(bodyFromForm(timed), timed);
});

// ---------- calendar_university-18: New event in the night ----------

test("New event at 03:00 starts at the workday's start, not at 04:00", () => {
  const hours = { workday_start: "09:00", workday_end: "22:00" };
  assert.deepEqual(newEventStart(new Date(2026, 9, 10, 3, 3), hours), { day: "2026-10-10", minute: 540 });
  assert.deepEqual(newEventStart(new Date(2026, 9, 10, 7, 40), hours), { day: "2026-10-10", minute: 540 });
  assert.deepEqual(newEventStart(new Date(2026, 9, 10, 14, 10), hours), { day: "2026-10-10", minute: 900 });
  assert.deepEqual(newEventStart(new Date(2026, 9, 10, 22, 30), hours), { day: "2026-10-11", minute: 540 }, "after the workday: tomorrow");
  assert.deepEqual(newEventStart(new Date(2026, 9, 10, 3, 3), null), { day: "2026-10-10", minute: 240 }, "without the hours: the next hour");
});

// ---------- calendar_university-19, gapfill-4: sync identity, one fetch, file import ----------

const ymd = (d: Date) => isoDate(d).replace(/-/g, "");
const soon = (days: number) => new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + days);
const timetable = (extra: string[][] = []) =>
  ics(
    ["UID:lec", "SUMMARY:CCT260H5 LEC0101", `DTSTART;TZID=America/Toronto:${ymd(soon(1))}T100000`, `DTEND;TZID=America/Toronto:${ymd(soon(1))}T120000`, "RRULE:FREQ=WEEKLY;COUNT=4", "LOCATION:CC 2130"],
    ["UID:pra", "SUMMARY:CCT260H5 PRA0103", `DTSTART;TZID=America/Toronto:${ymd(soon(2))}T150000`, `DTEND;TZID=America/Toronto:${ymd(soon(2))}T170000`],
    ...extra,
  );
const rows = (sourceId: number) =>
  db().prepare(`SELECT id, uid, title, start_at, kind, course_id FROM events WHERE source_id = ? ORDER BY start_at, uid`).all(sourceId) as {
    id: number;
    uid: string;
    title: string;
    start_at: string;
    kind: string;
    course_id: number | null;
  }[];

test("sync keeps event ids: changed events update in place, gone ones leave; Add calendar fetches once", async () => {
  let body = timetable([["UID:gym", "SUMMARY:Gym", `DTSTART;TZID=America/Toronto:${ymd(soon(3))}T070000`, "DURATION:PT1H"]]);
  let calls = 0;
  const server = http.createServer((_req, res) => {
    calls++;
    res.writeHead(200, { "Content-Type": "text/calendar" }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.PERSONAL_OS_ALLOW_PRIVATE_FEEDS = "1";
  try {
    const added = await addCalendar({ name: "Timetable", url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/feed.ics` });
    assert.ok(added.ok);
    if (!added.ok) return;
    assert.equal(calls, 1, "Add calendar fetches the feed once");
    const first = rows(added.id);
    assert.equal(first.length, 6);

    // The practical moves an hour and the gym goes; everything else is untouched.
    body = timetable().replace(`${ymd(soon(2))}T150000`, `${ymd(soon(2))}T160000`);
    const synced = await syncSource(added.id);
    assert.equal(synced.events, 5);
    const second = rows(added.id);
    const idOf = (list: typeof first, uid: string) => list.find((r) => r.uid === uid)?.id;
    for (const r of second.filter((r) => r.uid.startsWith("lec#"))) assert.equal(r.id, idOf(first, r.uid), "a lecture keeps its id");
    assert.equal(idOf(second, "pra"), idOf(first, "pra"), "the moved practical keeps its id");
    assert.equal(second.find((r) => r.uid === "pra")?.start_at, `${isoDate(soon(2))}T16:00`);
    assert.equal(idOf(second, "gym"), undefined, "an event the feed dropped is gone");
  } finally {
    delete process.env.PERSONAL_OS_ALLOW_PRIVATE_FEEDS;
    server.close();
  }
});

test("the assistant can't delete a synced event (it would come back); local ones still go through approval", () => {
  const src = importFile({ name: "ACORN", fileName: "timetable.ics", text: timetable() });
  assert.ok(src.ok);
  if (!src.ok) return;
  const synced = rows(src.id)[0];
  assert.match(syncedEventRefusal(synced.id) ?? "", /comes from the imported calendar ACORN/);
  const refused = executeTool("delete_calendar_event", { id: synced.id });
  assert.equal(refused.ok, false);
  assert.match(String((refused.result as { error?: string }).error), /can't be deleted here/);
  assert.ok(rows(src.id).some((r) => r.id === synced.id), "the event is still there");
  const local = repo.insert<CalendarEvent>("events", { title: "Coffee", start_at: `${isoDate(soon(1))}T09:00` });
  assert.equal(syncedEventRefusal(local.id), null);
  const pending = executeTool("delete_calendar_event", { id: local.id });
  assert.ok(pending.pending_id, "a local event still asks for approval");
});

test(".ics file import: stored as a calendar, classes linked to courses, synced from the file, replaced by a newer file", async () => {
  const course = repo.insert<{ id: number }>("courses", { code: "CCT260H5 F", name: "Web Development and Design I" });
  const req = (body: unknown) => new Request("http://127.0.0.1/api/calendar/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const res = await importRoute(req({ file_name: "ACORN timetable.ics", text: timetable() }));
  assert.equal(res.status, 200);
  const added = (await res.json()) as { id: number; name: string; events: number };
  assert.equal(added.name, "ACORN timetable", "the file name when nothing else names it");
  assert.equal(added.events, 5);
  const source = repo.get<{ url: string; last_synced: string | null }>("calendar_sources", added.id)!;
  assert.equal(source.url, "file:ACORN timetable.ics");
  const first = rows(added.id);
  assert.ok(first.every((r) => r.kind === "class" && r.course_id === course.id), "UofT codes read as classes of that course");

  // A sync reads the stored file again (nothing to fetch) and keeps the ids.
  const synced = await syncSource(added.id);
  assert.equal(synced.error, undefined);
  assert.deepEqual(rows(added.id).map((r) => r.id), first.map((r) => r.id));

  // A newer file replaces it: the practical is gone, the lectures keep their ids.
  const newer = await importRoute(req({ file_name: "ACORN timetable (1).ics", text: timetable().replace(/BEGIN:VEVENT\r\nUID:pra[\s\S]*?END:VEVENT\r\n/, ""), source_id: added.id }));
  assert.equal(newer.status, 200);
  const after = rows(added.id);
  assert.equal(after.length, 4);
  assert.ok(after.every((r) => first.find((f) => f.uid === r.uid)?.id === r.id));
  assert.equal(repo.get<{ url: string }>("calendar_sources", added.id)!.url, "file:ACORN timetable (1).ics");

  // What isn't a calendar file says so, and stores nothing.
  const count = () => (db().prepare(`SELECT COUNT(*) n FROM calendar_sources`).get() as { n: number }).n;
  const before = count();
  const bad = await importRoute(req({ file_name: "notes.txt", text: "hello" }));
  assert.equal(bad.status, 400);
  assert.match(((await bad.json()) as { error: string }).error, /isn't a calendar/);
  assert.equal(count(), before);
});

test("expandSeries: a local weekly series with its ids, for classes made from a syllabus", () => {
  const out = expandSeries(
    { start: "2026-10-06T10:00", end: "2026-10-06T12:00", rrule: "FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261015", except: ["2026-10-08T10:00"] },
    new Date(2026, 9, 1),
    new Date(2026, 11, 1),
  );
  assert.deepEqual(out.map((o) => o.start), ["2026-10-06T10:00", "2026-10-13T10:00", "2026-10-15T10:00"]);
  assert.equal(out[1].end, "2026-10-13T12:00");
  assert.match(out[0].id, /^20261006T140000Z$/);
});

// ---------- value_real-16: the Due lane ----------

const task = (id: number, patch: Partial<Task> = {}): Task => ({
  id,
  title: `t${id}`,
  description: null,
  project_id: null,
  goal_id: null,
  course_id: null,
  assessment_id: null,
  category: null,
  priority: 3,
  deadline: null,
  scheduled_for: null,
  estimate_min: null,
  difficulty: null,
  energy: null,
  status: "todo",
  depends_on: null,
  recurrence: null,
  ai_notes: null,
  reschedule_count: 0,
  started_at: null,
  completed_at: null,
  created_at: "",
  updated_at: "",
  ...patch,
});
const assessment = (id: number, patch: Partial<Assessment>): Assessment & { course: string | null } => ({
  id,
  course_id: 4,
  kind: "assignment",
  title: `a${id}`,
  due_at: null,
  weight: null,
  grade: null,
  topics: null,
  status: "upcoming",
  notes: null,
  created_at: "",
  course: "CCT260",
  ...patch,
});

test("Due lane: graded work first by weight; planned tasks and prep steps go in the Do on lane on their planned day", () => {
  const WEEK = ["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16", "2026-10-17", "2026-10-18"];
  const prep = [1, 2, 3, 4, 5, 6].map((i) => task(100 + i, { title: `Pygame step ${i}`, assessment_id: 7, deadline: "2026-10-13", scheduled_for: i < 4 ? "2026-10-12" : "2026-10-13" }));
  // The audit's Wednesday: a task to do that day (its Do on day), with no deadline.
  const practice = task(150, { title: "Do timed practice test", scheduled_for: "2026-10-14" });
  const own = task(200, { title: "Email Prof. Lee", deadline: "2026-10-13", scheduled_for: "2026-10-13" });
  // Linked to the project, but due on its own day: still a hard date.
  const draft = task(300, { title: "Draft to TA", assessment_id: 7, deadline: "2026-10-15" });
  const data: CalData = {
    events: [{ id: 1, title: "Reading week", start_at: "2026-10-13", end_at: "2026-10-14", location: null, kind: "event", notes: null, source_id: null, uid: null, created_at: "" }],
    plans: [],
    tasks: [...prep, own, draft],
    assessments: [
      assessment(6, { title: "Kahoot quiz", due_at: "2026-10-13T10:00", weight: 1.36, kind: "quiz" }),
      assessment(7, { title: "Project 1", due_at: "2026-10-13T23:59", weight: 20 }),
      assessment(8, { title: "Lab 2", due_at: "2026-10-13T12:00", weight: 5, status: "graded", grade: 90 }),
    ],
    sources: [],
  };
  const m = buildModel(data, [...prep, practice, own], {}, ALL_ON, WEEK, "2026-10-12");
  const row = (lane: Map<string, { type: string; title: string }[]>, day: string) => lane.get(day)!.map((i) => `${i.type} ${i.title}`);
  assert.deepEqual(
    row(m.lane, "2026-10-13"),
    ["assessment Project 1", "assessment Kahoot quiz", "assessment Lab 2", "deadline Email Prof. Lee", "allday Reading week"],
    "the 20% project leads; the task due the day it is planned shows once; nothing planned crowds the Due row",
  );
  // The Due row holds only assessments, hard deadlines and all-day events, every day of the week.
  for (const day of WEEK) assert.ok(m.lane.get(day)!.every((i) => i.type !== "scheduled"), `no planned task in ${day}'s Due row`);
  assert.deepEqual(row(m.lane, "2026-10-12"), [], "Monday's prep steps are not due on Monday");
  assert.deepEqual(row(m.lane, "2026-10-14"), [], "the timed practice test is not due on Wednesday");
  // They sit in the Do on lane on their planned day, a prep plan's steps in the order it made them.
  assert.deepEqual(row(m.doOn, "2026-10-12"), ["scheduled Pygame step 1", "scheduled Pygame step 2", "scheduled Pygame step 3"]);
  assert.deepEqual(row(m.doOn, "2026-10-13"), ["scheduled Pygame step 4", "scheduled Pygame step 5", "scheduled Pygame step 6"]);
  assert.deepEqual(row(m.doOn, "2026-10-14"), ["scheduled Do timed practice test"]);
  assert.deepEqual(row(m.lane, "2026-10-15"), ["deadline Draft to TA"]);
  // With the plan off, planned tasks leave the calendar; the assessment still carries the date.
  const off = buildModel(data, [...prep, practice, own], {}, { ...ALL_ON, plan: false }, WEEK, "2026-10-12");
  assert.ok([...off.lane.values(), ...off.doOn.values()].flat().every((i) => i.type !== "scheduled"));
  assert.equal(off.lane.get("2026-10-13")![0].title, "Project 1");
  // Coming up lists the hard dates only.
  assert.deepEqual(
    dueSoon([...prep, own, draft], data.assessments, [], "2026-10-12", "2026-10-20").map((i) => i.title),
    ["Kahoot quiz", "Email Prof. Lee", "Project 1", "Draft to TA"],
  );
});
