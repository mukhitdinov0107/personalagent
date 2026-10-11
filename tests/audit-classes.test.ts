import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { anthropic } from "../src/lib/ai/model";
import { buildContext } from "../src/lib/ai/context";
import { importFile } from "../src/lib/calendar";
import { addCourseTodos, chooseSection, courseClasses, ensureClasses, syncCourseClasses } from "../src/lib/classes";
import { db } from "../src/lib/db";
import { runNotificationRules } from "../src/lib/notify";
import { materializePrep } from "../src/lib/prep";
import { currentFreeWindow } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { applySyllabus, importSyllabus, meetingsOf, undoImport, type SyllabusData } from "../src/lib/syllabus";
import { addDays, isoDate } from "../src/lib/time";
import {
  chosenSections,
  classDateLines,
  classDates,
  classOccurrences,
  formatSchedule,
  notesTodos,
  ownMeetings,
  ownProfessor,
  ownSchedule,
  parseSchedule,
  sameTodo,
  sectionChoices,
  sectionCode,
  sectionCodes,
} from "../src/lib/timetable";
import type { Assessment, CalendarEvent, Course, Task } from "../src/lib/types";
import { classesFacts, classesSentence } from "../src/app/university/_components/data";

// Classes become commitments (audit Oct 2026: value_real-3, background-8, calendar_university-14,
// value_real-12). The courses below are the user's five real ones, with their schedule text,
// location and the syllabus Schedule lines that carry the class dates.

const block = (lines: string[]) =>
  [
    "--- Syllabus (syllabus.pdf, imported 2026-10-09) ---",
    "Dates and weights here are as the syllabus gave them. The course's assessments hold the current ones.",
    "Term: Fall 2026",
    "",
    "Grading:",
    "• Final exam — 30% (Held during the Final Exam Period.)",
    "",
    "Schedule:",
    ...lines,
    "",
    "Policies:",
    "• late work: −10% per day.",
    "--- end syllabus ---",
  ].join("\n");

const REAL = {
  CCT224: {
    code: "CCT224H5 F",
    name: "Organizational Studies I (DEM)",
    schedule: "Fri 13:00–15:00 (lecture)",
    location: "IB 245 (In Person); check ACORN for updates",
    notes: block([
      ...["09-11", "09-18", "09-25", "10-02", "10-09", "10-16", "10-23"].map((d, i) => `• 2026-${d} (Week ${i + 1}): Ch ${i + 1} — read: Ch ${i + 1}`),
      "• 2026-10-30 (Week 8): Reading week – no classes",
      ...["11-06", "11-13", "11-20", "11-27"].map((d, i) => `• 2026-${d} (Week ${i + 9}): Ch ${i + 10} — read: Ch ${i + 10}`),
      "• 2026-12-04 (Week 13): Final exam review; final essay due",
    ]),
  },
  CCT219: {
    code: "CCT219H5 F",
    name: "Media Economics I",
    schedule: "Mon 09:00–12:00 (lecture, LEC0101)",
    location: "IB 335 (in person; check ACORN for updates)",
    notes: block([
      "• 2026-09-14: Session 1: Understanding the Media Economy — read: Albarran Ch. 1",
      "• 2026-09-21: Session 2: Theories and Approaches — read: Albarran Ch. 2",
      "• 2026-09-28: Session 3: Key Concepts; Elasticity — read: Albarran Ch. 3",
      "• 2026-10-05: Session 4: Term Test 1 (Sessions 1–3)",
      "• 2026-10-19: Session 5: Evolving Markets; Consumer Choices — read: Albarran Ch. 4",
      "• Reading Week (week of 2026-10-26): Reading Week — no class",
      "• 2026-11-02: Session 6: Streaming — read: Albarran Ch. 5",
      "• 2026-11-09: Session 7: Technology — read: Albarran Ch. 6",
      "• 2026-11-16: Session 8: Term Test 2 (Sessions 5–7)",
      "• 2026-11-23: Session 9: Globalization — read: Albarran Ch. 7",
      "• 2026-11-30: Session 10: Regulation — read: Albarran Ch. 8",
      "• 2026-12-07: Session 11: Consumer Aspects — read: Albarran Ch. 9",
      "• 2026-12-08: Session 12: Term Test 3 (Sessions 9–11)",
    ]),
  },
  CCT203: {
    code: "CCT203H5 F",
    name: "Business Research Methods (DEM)",
    schedule:
      "Wed 13:00–15:00 (lecture, LEC0101); Wed tutorials: TUT0101 15:00–16:00 (MN2260, TA Yavuz Topbas), TUT0102 16:00–17:00 (IB350, TA Kathy Dang), TUT0103 17:00–18:00 (CC2134, TA Zina El Baz), TUT0104 18:00–19:00 (IB350, TA Gordon Chen)",
    location: "IB 345",
    notes: block([
      "• 2026-09-09 (Class 1): Course Introduction — read: Course Syllabus",
      "• 2026-09-16 (Class 2): Exemplary Business Research; tutorials start — read: Hair & Page (2020) Ch. 2",
      "• 2026-09-23 (Class 3): The Literature Review — read: Hair & Page (2020) Ch. 4",
      "• 2026-09-30 (Class 4): Research Ethics — read: Hair & Page (2020) Ch. 3",
      "• 2026-10-07 (Class 5): Research Methodology (1): Secondary Research — read: Birn & Forsyth (2002)",
      "• 2026-10-14 (Class 6): Research Methodology (3): Surveys and Questionnaires; complete class SurveyMonkey survey before noon Oct 14 — read: Rose et al. (2024) Ch. 10; Weathington et al. (2012) Ch. 8",
      "• 2026-10-21 (Class 7): Recruitment; Research Methodology (4): Interviews — read: Cassell (2015)",
      "• 2026-10-28: Fall Reading Week — no class or tutorial",
      "• 2026-11-04 (Class 8): Mid-Term Test in lecture; no tutorials",
      "• 2026-11-11 (Class 9): Research Methodology (5-7): Focus Groups / Case Studies / Ethnography — pre-recorded lecture on Quercus, no in-person lecture; in-person tutorials held — read: Bryman et al. (2011)",
      "• 2026-11-18 (Class 10): Website and Social Media Monitoring — read: Yin (2009) Ch. 8",
      "• 2026-11-25 (Class 11): Communicating Research — read: Rose et al. (2024) Ch. 15",
      "• 2026-12-02 (Class 12): Guest Speaker and Exam Prep — read: No required reading",
    ]),
  },
  CCT260: {
    code: "CCT260H5 F",
    name: "Web Development and Design I",
    schedule: "PRA0103: Tue 18:00–21:00 (practical)",
    location: "CC 2130 (In Person; check ACORN for updates)",
    notes: block([
      ...["09-14", "09-21", "09-28", "10-05", "10-12", "10-19"].map((d, i) => `• Week ${i + 1} (week of 2026-${d}): Topic ${i + 1}`),
      "• Reading Week (week of 2026-10-26): No class",
      ...["11-02", "11-09", "11-16", "11-23", "11-30", "12-07"].map((d, i) => `• Week ${i + 7} (week of 2026-${d}): Topic ${i + 7}`),
    ]),
  },
  CCT211: {
    code: "CCT211H5 F",
    name: "Fundamentals of User Interface Programming",
    schedule: "Tue 15:00–17:00 (lecture LEC0101); Wed 09:00–10:00 (PRA0101) or Wed 10:00–11:00 (PRA0102) practical",
    location: "Lecture: IB 140; Practicals: CC 2130",
    notes: block([
      ...["09-08", "09-15", "09-22", "09-29", "10-06", "10-13", "10-20"].map((d, i) => `• Week ${i + 1} (2026-${d}): Topic ${i + 1}`),
      "• 2026-10-27: Reading Break — no classes",
      ...["11-03", "11-10", "11-17", "11-24", "12-01"].map((d, i) => `• Week ${i + 8} (2026-${d}): Topic ${i + 8}`),
    ]),
  },
} as const;

type Key = keyof typeof REAL;

function reset() {
  for (const t of ["events", "calendar_files", "calendar_sources", "prep_steps", "tasks", "assessments", "memories", "documents", "notifications", "plans", "courses"])
    db().prepare(`DELETE FROM ${t}`).run();
  db().prepare(`DELETE FROM settings WHERE key IN ('classes_made', 'syllabus_todos_read', 'day_state')`).run();
}

/** The user's five courses, as their syllabus imports left them. */
function realCourses(): Record<Key, Course> {
  reset();
  return Object.fromEntries((Object.keys(REAL) as Key[]).map((k) => [k, repo.insert<Course>("courses", { ...REAL[k] })])) as Record<Key, Course>;
}

const classes = (courseId?: number) =>
  repo.list<CalendarEvent>("events", courseId ? "origin = 'syllabus' AND course_id = ?" : "origin = 'syllabus'", courseId ? [courseId] : [], "start_at ASC");
const at = (s: string) => new Date(s);

// ---------- Reading schedules and dates ----------

test("timetable: the user's five schedule strings parse into meetings, sections and rooms", () => {
  assert.deepEqual(parseSchedule(REAL.CCT224.schedule), [{ section: null, kind: "lecture", days: [5], start: "13:00", end: "15:00", location: null }]);
  assert.deepEqual(parseSchedule(REAL.CCT260.schedule), [{ section: "PRA0103", kind: "practical", days: [2], start: "18:00", end: "21:00", location: null }]);
  const cct203 = parseSchedule(REAL.CCT203.schedule);
  assert.deepEqual(
    cct203.map((m) => [m.section, m.kind, m.days.join(), m.start, m.end, m.location]),
    [
      ["LEC0101", "lecture", "3", "13:00", "15:00", null],
      ["TUT0101", "tutorial", "3", "15:00", "16:00", "MN2260"],
      ["TUT0102", "tutorial", "3", "16:00", "17:00", "IB350"],
      ["TUT0103", "tutorial", "3", "17:00", "18:00", "CC2134"],
      ["TUT0104", "tutorial", "3", "18:00", "19:00", "IB350"],
    ],
    "the tutorials take Wed from 'Wed tutorials:' and their rooms from their own parentheses",
  );
  const cct211 = parseSchedule(REAL.CCT211.schedule);
  assert.deepEqual(
    cct211.map((m) => `${m.section} ${m.kind} ${m.days} ${m.start}-${m.end}`),
    ["LEC0101 lecture 2 15:00-17:00", "PRA0101 practical 3 09:00-10:00", "PRA0102 practical 3 10:00-11:00"],
  );
  assert.deepEqual(
    sectionChoices(cct211).map((c) => [c.kind, c.sections.map((s) => s.code)]),
    [["practical", ["PRA0101", "PRA0102"]]],
  );
  // Other ways people write times.
  assert.deepEqual(parseSchedule("Mon/Wed 10:00–11:30")[0].days, [1, 3]);
  assert.deepEqual(parseSchedule("Tuesdays 6-9pm").map((m) => [m.start, m.end]), [["18:00", "21:00"]]);
  assert.deepEqual(parseSchedule("MWF 9-10am").map((m) => [m.days.join(), m.start, m.end]), [["1,3,5", "09:00", "10:00"]]);
  assert.deepEqual(parseSchedule("Mon/Wed 15:00").map((m) => [m.start, m.end]), [["15:00", "16:00"]], "a time with no end lasts an hour");
  assert.deepEqual(parseSchedule("Weeks 1-5 online"), [], "a range that isn't a time after a day is nothing");
  // The importer's own text reads back as the meetings it came from.
  for (const k of Object.keys(REAL) as Key[]) {
    const ms = parseSchedule(REAL[k].schedule);
    assert.deepEqual(parseSchedule(formatSchedule(ms)), ms, k);
  }
});

test("timetable: class dates come from the syllabus Schedule lines: reading week, a skipped Monday, tutorials that start late", () => {
  const cct219 = classDates(REAL.CCT219.notes)!;
  assert.equal(cct219.first, "2026-09-14");
  assert.equal(cct219.last, "2026-12-13");
  const lectures = classOccurrences(parseSchedule(REAL.CCT219.schedule), cct219).map((o) => o.start.slice(0, 10));
  assert.ok(!lectures.includes("2026-10-12"), "Thanksgiving Monday: the dated weekly list leaves it out");
  assert.ok(!lectures.includes("2026-10-26"), "reading week");
  assert.equal(lectures.length, 11);
  assert.equal(lectures.at(-1), "2026-12-07");

  const cct203 = classDates(REAL.CCT203.notes)!;
  assert.equal(cct203.starts.tutorial, "2026-09-14", "tutorials start in week 2");
  assert.deepEqual(cct203.skips, [
    { from: "2026-10-26", to: "2026-11-01", kinds: null },
    { from: "2026-11-04", to: "2026-11-04", kinds: ["tutorial"] },
    { from: "2026-11-11", to: "2026-11-11", kinds: ["lecture"] },
  ]);
  const mine = ownMeetings(parseSchedule(REAL.CCT203.schedule), "TUT0102").meetings;
  const days = (kind: string) =>
    classOccurrences(mine, cct203)
      .filter((o) => o.meeting.kind === kind)
      .map((o) => o.start.slice(0, 10));
  assert.equal(days("tutorial")[0], "2026-09-16", "no tutorial in week 1");
  assert.ok(!days("tutorial").includes("2026-11-04") && days("lecture").includes("2026-11-04"), "midterm week: lecture, no tutorials");
  assert.ok(!days("lecture").includes("2026-11-11") && days("tutorial").includes("2026-11-11"), "pre-recorded lecture week: tutorials only");

  const cct211 = classDates(REAL.CCT211.notes)!;
  const practicals = classOccurrences(ownMeetings(parseSchedule(REAL.CCT211.schedule), "PRA0102").meetings, cct211).filter((o) => o.meeting.kind === "practical");
  assert.ok(!practicals.some((o) => o.start.startsWith("2026-10-28")), "a reading break skips the whole week, the Wednesday practical too");
  assert.equal(practicals.at(-1)!.start, "2026-12-02T10:00", "the last week's practical");

  assert.equal(classDates(block(["• Week 1: Intro", "• Week 2: More"])), null, "no dates, no term");
  assert.equal(classDates("My own notes"), null);
});

test("timetable: zero-padded and 24-hour times read as written, so the importer's own text reads back", () => {
  const times = (s: string) => parseSchedule(s).map((m) => `${m.start}–${m.end}`);
  assert.deepEqual(times("Mon 06:30–08:00"), ["06:30–08:00"]);
  assert.deepEqual(times("Sun 00:00-00:30"), ["00:00–00:30"]);
  assert.deepEqual(times("Fri 05:00–17:00"), ["05:00–17:00"]);
  assert.deepEqual(times("Mon 5-17:00"), ["05:00–17:00"], "an hour past 12 puts the range on the 24-hour clock");
  assert.deepEqual(times("Mon 07:00"), ["07:00–08:00"]);
  assert.deepEqual(times("Mon 06:00"), ["06:00–07:00"]);
  // Hours written without a leading zero or am/pm are still classes' afternoons.
  assert.deepEqual(times("Tue 6-9"), ["18:00–21:00"]);
  assert.deepEqual(times("Mon 6:30–8:00"), ["18:30–20:00"]);
  assert.deepEqual(times("Wed 6pm-9"), ["18:00–21:00"]);
  const early = [
    { section: null, kind: "lecture" as const, days: [1], start: "06:30", end: "08:00", location: null },
    { section: "TUT0101", kind: "tutorial" as const, days: [0], start: "00:00", end: "00:30", location: null },
  ];
  assert.deepEqual(parseSchedule(formatSchedule(early)), early);
});

test("timetable: a Class dates line naming several meetings, or giving a reason, is a day off for exactly those meetings", () => {
  const lines = classDateLines({
    first: "2026-09-07",
    last: "2026-12-04",
    noClass: [
      { from: "2026-11-02", to: null, kinds: ["lecture", "practical"], reason: null },
      { from: "2026-11-09", to: null, kinds: ["lecture", "tutorial"], reason: null },
      { from: "2026-10-12", to: null, kinds: ["tutorial"], reason: "Thanksgiving" },
      { from: "2026-11-23", to: "2026-11-27", kinds: ["tutorial", "lab", "practical"], reason: "Lab week off" },
    ],
    starts: {},
  });
  assert.deepEqual(lines.slice(1), [
    "• 2026-11-02: no lectures or practicals",
    "• 2026-11-09: no lectures or tutorials",
    "• 2026-10-12: no tutorials (Thanksgiving)",
    "• 2026-11-23 to 2026-11-27: no tutorials or labs or practicals (Lab week off)",
  ]);
  const notes = ["--- Syllabus (x.pdf, imported 2026-09-01) ---", "", "Class dates:", ...lines, "--- end syllabus ---"].join("\n");
  const dates = classDates(notes)!;
  assert.deepEqual(dates.skips, [
    { from: "2026-11-02", to: "2026-11-02", kinds: ["lecture", "practical"] },
    { from: "2026-11-09", to: "2026-11-09", kinds: ["lecture", "tutorial"] },
    { from: "2026-10-12", to: "2026-10-12", kinds: ["tutorial"] },
    { from: "2026-11-23", to: "2026-11-27", kinds: ["tutorial", "lab", "practical"] },
  ]);
  assert.deepEqual([dates.listed, dates.weeks], [[], []], "Class dates lines are not the weekly sessions");
  const monday = parseSchedule("Mon 10:00–12:00 (lecture); Mon 13:00–14:00 (tutorial); Mon 15:00–16:00 (practical)");
  const on = (day: string) => classOccurrences(monday, dates).filter((o) => o.start.startsWith(day)).map((o) => o.meeting.kind);
  assert.deepEqual(on("2026-11-02"), ["tutorial"], "the lecture and the practical are off, the tutorial meets");
  assert.deepEqual(on("2026-11-09"), ["practical"]);
  assert.deepEqual(on("2026-10-12"), ["lecture", "practical"], "the reason doesn't make it a day off for everything");
  assert.deepEqual(on("2026-11-23"), ["lecture"]);
  assert.deepEqual(on("2026-11-16"), ["lecture", "tutorial", "practical"]);

  // The same lists as a syllabus Schedule line writes them.
  const skips = (topic: string) => classDates(block([...["09-07", "09-14", "09-21", "09-28"].map((d) => `• 2026-${d}: Topic`), `• 2026-10-05: ${topic}`]))!.skips;
  assert.deepEqual(skips("Midterm; no lecture, tutorial or lab"), [{ from: "2026-10-05", to: "2026-10-05", kinds: ["lecture", "tutorial", "lab"] }]);
  assert.deepEqual(skips("No lectures and no tutorials"), [{ from: "2026-10-05", to: "2026-10-05", kinds: ["lecture", "tutorial"] }]);
  assert.deepEqual(skips("no class or tutorial"), [{ from: "2026-10-05", to: "2026-10-05", kinds: null }]);
  assert.deepEqual(skips("Guest lecture; no lecturer office hours"), [], "a word that only starts like a meeting");
});

// ---------- value_real-3 / background-8: classes are commitments ----------

test("value_real-3: the user's courses become class events for the term, skipping holidays and reading week, without a section guess", () => {
  const c = realCourses();
  ensureClasses();
  const all = classes();
  assert.ok(all.every((e) => e.kind === "class" && e.source_id === null && e.course_id && e.uid?.startsWith(`class:${e.course_id}:`)));
  const count = (k: Key) => classes(c[k].id).length;
  assert.deepEqual([count("CCT224"), count("CCT219"), count("CCT203"), count("CCT260"), count("CCT211")], [12, 11, 11, 12, 12]);
  // The week the audit looked at (weeks 41 and 42): Tue Oct 13 has CCT211 15–17 and CCT260 18–21.
  const tue = repo.eventsBetween("2026-10-13", "2026-10-14").map((e) => `${e.title} ${e.start_at.slice(11)}–${e.end_at!.slice(11)} ${e.location}`);
  assert.deepEqual(tue, ["CCT211 lecture 15:00–17:00 IB 140", "CCT260 practical 18:00–21:00 CC 2130"]);
  assert.equal(repo.eventsBetween("2026-10-12", "2026-10-13").length, 0, "no CCT219 lecture on Thanksgiving");
  // Several sections and none chosen: only the lecture, never all four tutorials.
  assert.deepEqual([...new Set(classes(c.CCT203.id).map((e) => e.title))], ["CCT203 lecture"]);

  // Idempotent: a second pass changes nothing and keeps every id.
  const ids = all.map((e) => e.id);
  ensureClasses();
  assert.deepEqual(classes().map((e) => e.id), ids);
});

test("background-8: the free window and its nudge stop at lectures", () => {
  realCourses();
  const window = (s: string) => {
    const w = currentFreeWindow(at(s));
    return w && `${w.start.slice(11)}–${w.end.slice(11)} ${w.nextEvent?.title ?? "end"}`;
  };
  assert.equal(window("2026-10-13T10:00"), "10:00–15:00 CCT211 lecture", "the 20% project's due day: free until the lecture, not 720 min");
  assert.equal(window("2026-10-19T09:05"), "12:00–22:00 end", "inside the CCT219 lecture: the window starts when it ends");
  assert.equal(window("2026-10-20T18:10"), "21:00–22:00 end", "inside the CCT260 practical");
  assert.equal(window("2026-10-21T13:05"), "15:00–22:00 end", "inside the CCT203 lecture");
  assert.equal(window("2026-10-12T09:05"), "09:05–22:00 end", "Thanksgiving is free");

  // The nudge reads the same window: nothing claims free time during the lecture.
  repo.createTask({ title: "Review CCT219 elasticity notes", estimate_min: 60, priority: 2 });
  const nudges = () => (db().prepare(`SELECT title FROM notifications WHERE kind = 'free_window'`).all() as { title: string }[]).map((n) => n.title.replace(/\s/g, " "));
  runNotificationRules(at("2026-10-19T09:05"));
  assert.deepEqual(nudges(), []);
  runNotificationRules(at("2026-10-19T12:00"));
  assert.deepEqual(nudges(), ["You have 10 h free"]);
});

test("value_real-3: classes follow a schedule edit, a section choice and a course delete; calendar sync leaves them alone", () => {
  const c = realCourses();
  ensureClasses();
  const lecture = classes(c.CCT211.id)[0];

  // The student picks practical PRA0102: its Wednesdays join the lectures at once.
  const status = chooseSection(c.CCT211.id, "PRA0102");
  assert.ok(status && !("error" in status));
  assert.equal(repo.get<Course>("courses", c.CCT211.id)!.section, "PRA0102");
  assert.equal(status.count, 24, "12 lectures and 12 practicals");
  assert.deepEqual(status.choices, [
    { kind: "practical", chosen: "PRA0102", options: [{ code: "PRA0101", label: "Wed 09:00–10:00" }, { code: "PRA0102", label: "Wed 10:00–11:00" }] },
  ]);
  assert.equal(repo.get<CalendarEvent>("events", lecture.id)?.start_at, lecture.start_at, "the lectures keep their rows");
  assert.deepEqual(chooseSection(c.CCT211.id, "PRA0109"), { error: "PRA0109 isn't one of this course's sections." });

  // The schedule moves the lecture: the rows move with it on the next read.
  repo.updateEntity("courses", c.CCT211.id, { schedule: REAL.CCT211.schedule.replace("Tue 15:00–17:00", "Tue 14:00–16:00") });
  currentFreeWindow(at("2026-10-13T10:00"));
  assert.equal(classes(c.CCT211.id).find((e) => e.title === "CCT211 lecture")!.start_at, "2026-09-08T14:00");

  // A connected timetable that already has a CCT219 lecture at that time: not added twice. Its
  // syncs never touch the classes made here, and without it the class comes back.
  const ics = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:acorn-1",
    "SUMMARY:CCT219H5 LEC0101",
    "DTSTART:20261019T090000",
    "DTEND:20261019T120000",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const made = classes().length;
  const imported = importFile({ fileName: "acorn.ics", text: ics });
  assert.ok(imported.ok);
  assert.equal(classes().length, made, "a sync deletes only its own source's events");
  ensureClasses();
  assert.equal(classes().length, made - 1);
  assert.ok(!classes(c.CCT219.id).some((e) => e.start_at === "2026-10-19T09:00"));
  assert.equal(courseClasses().find((s) => s.course_id === c.CCT219.id)!.covered, 1);
  db().prepare(`DELETE FROM calendar_sources WHERE id = ?`).run(imported.id);
  ensureClasses();
  assert.ok(classes(c.CCT219.id).some((e) => e.start_at === "2026-10-19T09:00"));

  // A deleted course takes its classes with it.
  repo.remove("courses", c.CCT224.id);
  ensureClasses();
  assert.equal(classes(c.CCT224.id).length, 0);
  assert.equal(repo.list("events", "origin = 'syllabus' AND course_id IS NULL").length, 0);
});

// ---------- calendar_university-14: the student's own section ----------

test("calendar_university-14: a course shows the student's own section; the file name's section is the default", () => {
  const all = "PRA0101 Mon 09:00–12:00 (practical); PRA0102 Mon 12:00–15:00 (practical); PRA0103 Tue 18:00–21:00 (practical); PRA0104 Wed 18:00–21:00 (practical)";
  assert.equal(ownSchedule({ schedule: all, section: "PRA0103" }), "Tue 18:00–21:00 practical");
  assert.equal(ownSchedule({ schedule: all, section: null }), null, "no section yet: no other section's times");
  assert.equal(
    ownSchedule({ schedule: all, section: null }, { pending: true }),
    "practical section not chosen: PRA0101, PRA0102, PRA0103, PRA0104",
    "the assistant hears the choice is open",
  );
  assert.equal(ownSchedule({ schedule: "Mon/Wed 10:00–11:30", section: null }), "Mon/Wed 10:00–11:30");
  // The professor text the audit saw after the CCT260 import: one instructor per lab section.
  const professor = "Dr. Leon Lu (Mon 9-12); Angie Cappiello (Mon 12-3); Benjamin Ginzberg (Tue 6-9pm); Varsha Hemrajani";
  assert.equal(ownProfessor({ professor, schedule: all, section: "PRA0103" }), "Benjamin Ginzberg (Tue 6-9pm)");
  assert.equal(ownProfessor({ professor, schedule: all, section: null }), professor, "no section yet: all of them");
  assert.equal(ownProfessor({ professor: "Prof. Michael Nixon", schedule: REAL.CCT211.schedule, section: "PRA0102" }), "Prof. Michael Nixon");
  assert.equal(ownSchedule({ schedule: "Thursdays, see Quercus", section: null }), "Thursdays, see Quercus", "text without times shows as written");
  assert.deepEqual(sectionCodes("cis_syllabus_20269_CCT260H5_F_PRA_0103.pdf"), ["PRA0103"]);

  // An older import of CCT260 with every lab section: the file name picks PRA0103.
  reset();
  const course = repo.insert<Course>("courses", { ...REAL.CCT260, schedule: all });
  db()
    .prepare(`INSERT INTO documents (kind, course_id, filename, mime, size, path, status) VALUES ('syllabus', ?, ?, 'application/pdf', 1, '', 'imported')`)
    .run(course.id, "cis_syllabus_20269_CCT260H5_F_PRA_0103.pdf");
  ensureClasses();
  assert.equal(repo.get<Course>("courses", course.id)!.section, "PRA0103");
  assert.deepEqual([...new Set(classes(course.id).map((e) => `${e.start_at.slice(11)} ${new Date(e.start_at).getDay()}`))], ["18:00 2"]);

  // The assistant's context: own meetings only.
  const text = buildContext("what do I have this week?");
  assert.match(text, /CCT260H5 F Web Development and Design I, .*Tue 18:00–21:00 practical PRA0103/);
  assert.doesNotMatch(text, /PRA0101/);
});

test("calendar_university-14: the import asks for the student's section and keeps every section's times for the picker", async () => {
  reset();
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  const messages = anthropic().beta.messages as unknown as { parse: (req: { messages: { content: unknown }[] }) => Promise<unknown> };
  const original = messages.parse;
  const prompts: string[] = [];
  messages.parse = async (req) => {
    const content = req.messages[0].content;
    if (Array.isArray(content)) {
      prompts.push(String((content.at(-1) as { text: string }).text));
      return { stop_reason: "end_turn", parsed_output: syllabus({ course: { ...syllabus().course, student_section: "PRA0103" } }) };
    }
    return { stop_reason: "end_turn", parsed_output: { plans: [] } };
  };
  try {
    const doc = await importSyllabus({ buf: Buffer.from("CCT260 syllabus"), mime: "text/plain", filename: "cis_syllabus_20269_CCT260H5_F_PRA_0103.txt" }, null);
    assert.equal(doc.status, "imported");
    assert.match(prompts[0], /The file name names the student's section: PRA0103\./);
    assert.match(prompts[0], /give that section's instructor as professor/);
    const course = repo.get<Course>("courses", doc.course_id!)!;
    assert.equal(course.section, "PRA0103");
    assert.equal(
      course.schedule,
      "PRA0101 Mon 09:00–12:00 (practical, CC 2130); PRA0102 Mon 12:00–15:00 (practical, CC 2130); PRA0103 Tue 18:00–21:00 (practical, CC 2130); PRA0104 Wed 18:00–21:00 (practical, CC 2130)",
    );
    assert.equal(ownSchedule(course), "Tue 18:00–21:00 practical");
    assert.match(doc.summary!, /12 classes on the calendar$/);
  } finally {
    messages.parse = original;
  }
});

test("calendar_university-14: a section code of any shape is kept, so sections at one time stay apart and wait for the choice", () => {
  assert.deepEqual(
    ["T0101", "L5101", "LEC01", "TUT 0102", "PRA_0103", "Section B01", "section 2", "B01", "TBA", "N/A", "Tutorial 3", null].map(sectionCode),
    ["T0101", "L5101", "LEC01", "TUT0102", "PRA0103", "B01", "2", "B01", null, null, null, null],
  );
  assert.deepEqual(sectionCodes("CSCA08_LEC01_TUT0003.pdf"), ["LEC01", "TUT0003"]);
  assert.deepEqual(sectionCodes("MN2260, IB 140, Lab 1, sem 2026, LAB 12, P1"), [], "rooms and words are not sections");
  assert.deepEqual(chosenSections("PRA 0103 B01, T0101"), ["PRA0103", "B01", "T0101"]);

  // Every shape reads back from the schedule text the importer writes.
  for (const code of ["T0101", "B01", "2", "0101"]) {
    const ms = meetingsOf({
      meetings: [
        { section: code, kind: "tutorial", weekday: "Fri", start: "13:00", end: "14:00", location: null, first_date: null },
        { section: `${code}9`, kind: "tutorial", weekday: "Fri", start: "14:00", end: "15:00", location: "MN 2260", first_date: null },
      ],
    });
    assert.deepEqual(parseSchedule(formatSchedule(ms)), ms, code);
    assert.deepEqual(sectionChoices(ms).map((c) => c.sections.map((s) => s.code)), [[code, `${code}9`]], code);
  }
  assert.equal(formatSchedule(meetingsOf({ meetings: [{ section: "B01", kind: "tutorial", weekday: "Fri", start: "13:00", end: "14:00", location: null, first_date: null }] })), "Section B01 Fri 13:00–14:00 (tutorial)");

  // Four tutorials at one time on four days, coded T0101 to T0104: four sections, none on the calendar until one is chosen.
  reset();
  const data = syllabus({
    course: { ...syllabus().course, student_section: null },
    meetings: [
      { section: "L0101", kind: "lecture", weekday: "Mon", start: "10:00", end: "12:00", location: "IB 140", first_date: null },
      ...(["Mon", "Tue", "Wed", "Thu"] as const).map((weekday, i) => ({ section: `T010${i + 1}`, kind: "tutorial" as const, weekday, start: "13:00", end: "14:00", location: null, first_date: null })),
    ],
  });
  assert.deepEqual(meetingsOf(data).map((m) => `${m.section} ${m.days}`), ["L0101 1", "T0101 1", "T0102 2", "T0103 3", "T0104 4"]);
  const r = applySyllabus(data, "csc209.pdf", null);
  assert.deepEqual([...new Set(classes(r.course_id).map((e) => e.title))], ["CCT260 lecture"]);
  assert.deepEqual(r.classes?.pending, ["tutorial"]);
  const status = chooseSection(r.course_id, "t0102");
  assert.ok(status && !("error" in status));
  assert.deepEqual(status.choices.map((c) => c.chosen), ["T0102"]);
  const tutorials = classes(r.course_id).filter((e) => e.title === "CCT260 tutorial");
  assert.ok(tutorials.length > 10 && tutorials.every((e) => new Date(e.start_at).getDay() === 2), "only T0102's Tuesdays");
  chooseSection(r.course_id, "T0104");
  assert.equal(repo.get<Course>("courses", r.course_id)!.section, "T0104");
  assert.ok(classes(r.course_id).filter((e) => e.title === "CCT260 tutorial").every((e) => new Date(e.start_at).getDay() === 4));
});

test("calendar_university-14: two syllabus files naming different sections of a kind put the student in one", () => {
  const all = "PRA0101 Mon 09:00–12:00 (practical); PRA0102 Mon 12:00–15:00 (practical); PRA0103 Tue 18:00–21:00 (practical); PRA0104 Wed 18:00–21:00 (practical)";
  const own = (section: string) => ownMeetings(parseSchedule(all), section);
  assert.deepEqual(own("PRA0103 PRA0101").meetings.map((m) => m.section), ["PRA0103"], "the first named counts");
  assert.deepEqual(own("PRA0103 PRA0101").pending, []);
  assert.equal(ownSchedule({ schedule: all, section: "PRA0101 PRA0103" }), "Mon 09:00–12:00 practical");

  // An older import, then a newer one of the same course's syllabus for another lab section.
  reset();
  const course = repo.insert<Course>("courses", { ...REAL.CCT260, schedule: all });
  const file = db().prepare(`INSERT INTO documents (kind, course_id, filename, mime, size, path, status) VALUES ('syllabus', ?, ?, 'application/pdf', 1, '', 'imported')`);
  file.run(course.id, "cis_syllabus_20269_CCT260H5_F_PRA_0101.pdf");
  file.run(course.id, "cis_syllabus_20269_CCT260H5_F_PRA_0103.pdf");
  ensureClasses();
  assert.equal(repo.get<Course>("courses", course.id)!.section, "PRA0103", "the newer file's section, not both");
  assert.deepEqual([...new Set(classes(course.id).map((e) => `${new Date(e.start_at).getDay()} ${e.start_at.slice(11)}`))], ["2 18:00"]);

  // An import whose file name and extraction disagree: the file name's section counts.
  reset();
  const r = applySyllabus(syllabus({ course: { ...syllabus().course, student_section: "PRA0101" } }), "cis_syllabus_20269_CCT260H5_F_PRA_0103.pdf", null);
  assert.equal(repo.get<Course>("courses", r.course_id)!.section, "PRA0103 PRA0101");
  assert.deepEqual([...new Set(classes(r.course_id).map((e) => `${new Date(e.start_at).getDay()} ${e.start_at.slice(11)}`))], ["2 18:00"]);
  assert.deepEqual(courseClasses().find((s) => s.course_id === r.course_id)!.choices.map((c) => c.chosen), ["PRA0103"]);
  // Choosing another section replaces both.
  chooseSection(r.course_id, "PRA0104");
  assert.equal(repo.get<Course>("courses", r.course_id)!.section, "PRA0104");
});

// ---------- The import: meetings, class dates, to-dos ----------

const day = (n: number) => isoDate(addDays(new Date(), n));

function syllabus(over: Partial<SyllabusData> = {}): SyllabusData {
  return {
    course: {
      code: "CCT260H5 F",
      name: "Web Development and Design I",
      term: "Fall 2026",
      professor: "Benjamin Ginzberg",
      professor_contact: null,
      office_hours: null,
      schedule: "PRA0101 Mon 9-12; PRA0102 Mon 12-3; PRA0103 Tue 6-9pm; PRA0104 Wed 6-9pm",
      location: "CC 2130",
      difficulty: 3,
    },
    meetings: [
      { section: "PRA0101", kind: "practical", weekday: "Mon", start: "09:00", end: "12:00", location: "CC 2130", first_date: null },
      { section: "PRA0102", kind: "practical", weekday: "Mon", start: "12:00", end: "15:00", location: "CC 2130", first_date: null },
      { section: "PRA 0103", kind: "practical", weekday: "Tue", start: "18:00", end: "21:00", location: "CC 2130", first_date: null },
      { section: "PRA0104", kind: "practical", weekday: "Wed", start: "18:00", end: "21:00", location: "CC 2130", first_date: null },
    ],
    term: { first_class: "2026-09-14", last_class: "2026-12-09" },
    no_class: [{ from: "2026-10-26", to: "2026-10-30", kinds: null, reason: "Reading week" }],
    todos: [],
    grading: [],
    assessments: [],
    schedule: [],
    policies: [],
    textbooks: [],
    memories: [],
    warnings: [],
    ...over,
  };
}

test("value_real-3: an import writes the meetings, class dates and the student's section, and its classes go on the calendar; Undo takes them back", () => {
  reset();
  const data = syllabus({
    course: { ...syllabus().course, student_section: null },
    meetings: [
      { section: "LEC0101", kind: "lecture", weekday: "Mon", start: "10:00", end: "11:30", location: "BA 1170", first_date: null },
      { section: "LEC0101", kind: "lecture", weekday: "Wed", start: "10:00", end: "11:30", location: "BA 1170", first_date: null },
      { section: "TUT0101", kind: "tutorial", weekday: "Fri", start: "13:00", end: "14:00", location: "BA 2185", first_date: "2026-09-18" },
      { section: "TUT0102", kind: "tutorial", weekday: "Fri", start: "14:00", end: "15:00", location: "BA 2185", first_date: "2026-09-18" },
    ],
    term: { first_class: "2026-09-09", last_class: "2026-12-04" },
    no_class: [
      { from: "2026-10-12", to: null, kinds: null, reason: "Thanksgiving" },
      { from: "2026-10-26", to: "2026-10-30", kinds: null, reason: "Reading week" },
    ],
  });
  assert.deepEqual(meetingsOf(data).map((m) => `${m.section} ${m.days}`), ["LEC0101 1,3", "TUT0101 5", "TUT0102 5"], "Mon and Wed are one lecture");
  const r = applySyllabus(data, "csc263.pdf", null);
  const course = repo.get<Course>("courses", r.course_id)!;
  assert.equal(course.schedule, "LEC0101 Mon/Wed 10:00–11:30 (lecture, BA 1170); TUT0101 Fri 13:00–14:00 (tutorial, BA 2185); TUT0102 Fri 14:00–15:00 (tutorial, BA 2185)");
  assert.match(
    course.notes!,
    /Class dates:\n• First class 2026-09-09, last class 2026-12-04\n• 2026-10-12: no class \(Thanksgiving\)\n• 2026-10-26 to 2026-10-30: no class \(Reading week\)\n• 2026-09-18: tutorials start/,
  );
  const lectures = classes(course.id).map((e) => e.start_at.slice(0, 10));
  assert.equal(lectures[0], "2026-09-09");
  assert.ok(!lectures.includes("2026-10-12") && !lectures.includes("2026-10-26") && !lectures.includes("2026-10-28"));
  assert.ok(classes(course.id).every((e) => e.title === "CCT260 lecture"), "the tutorial waits for the section");
  assert.deepEqual(r.classes, { count: lectures.length, first: "2026-09-09T10:00", last: "2026-12-02T10:00", pending: ["tutorial"], covered: 0, missing: null });
  assert.equal(classesSentence(r.classes!), `${lectures.length} classes on the calendar, Sep 9 to Dec 2. Choose your tutorial section on the course to put it on the calendar.`);

  const status = chooseSection(course.id, "TUT0102");
  assert.ok(status && !("error" in status));
  assert.equal(classes(course.id).filter((e) => e.title === "CCT260 tutorial")[0].start_at, "2026-09-18T14:00", "from its first date");

  // Undo removes the course it created, and its classes with it.
  const info = db().prepare(`INSERT INTO documents (filename, mime, size, path, status, result) VALUES ('csc263.pdf','application/pdf',1,'','imported',?)`).run(JSON.stringify(r));
  undoImport(Number(info.lastInsertRowid));
  assert.equal(repo.get("courses", course.id), undefined);
  assert.equal(classes(course.id).length, 0);
});

test("value_real-12: dated to-dos become course tasks once, past ones are skipped, a weekday that doesn't match is flagged, and Undo removes them", () => {
  reset();
  const todo = { title: "Complete the class survey", date: day(4), time: "12:00", stated_weekday: null, notes: null };
  const data = syllabus({
    todos: [todo, { title: "Sign up for a presentation slot", date: day(-3), time: null, stated_weekday: null, notes: null }],
    assessments: [
      { kind: "assignment", title: "Lab 1", due_date: "2026-10-14", due_time: null, weight: 5, topics: null, notes: null, stated_weekday: "Tuesday" },
    ],
  });
  const r = applySyllabus(data, "cct203.pdf", null);
  assert.equal(r.tasks_created?.length, 1, "the past one is skipped");
  const task = repo.get<Task>("tasks", r.tasks_created![0])!;
  assert.deepEqual([task.title, task.course_id, task.deadline, task.created_by], ["Complete the class survey", r.course_id, `${day(4)}T12:00`, "syllabus"]);
  assert.ok(r.warnings.includes("The syllabus says Tuesday Oct 14 for “Lab 1”, but Oct 14, 2026 is a Wednesday. Check which is right."));

  // The same syllabus again, the to-do worded a little differently: no second task.
  const again = applySyllabus(syllabus({ todos: [{ ...todo, title: "Complete class survey" }] }), "cct203 v2.pdf", null);
  assert.equal(again.tasks_created, undefined);
  assert.equal(repo.list<Task>("tasks", "course_id = ?", [r.course_id]).length, 1);

  // Undo of the first import removes its to-do; one the student started stays.
  const info = db().prepare(`INSERT INTO documents (filename, mime, size, path, status, result) VALUES ('cct203.pdf','application/pdf',1,'','imported',?)`).run(JSON.stringify(r));
  undoImport(Number(info.lastInsertRowid));
  assert.equal(repo.get("tasks", task.id), undefined);
});

test("value_real-12: the survey in an earlier import's notes becomes a CCT203 task, once", () => {
  assert.deepEqual(notesTodos(REAL.CCT203.notes), [{ title: "Complete class SurveyMonkey survey", date: "2026-10-14", time: "12:00" }]);
  assert.deepEqual(notesTodos(REAL.CCT219.notes), [], "readings, tests and sessions are not to-dos");
  assert.ok(sameTodo({ title: "Complete class SurveyMonkey survey", day: "2026-10-14" }, { title: "Complete the SurveyMonkey class survey", day: "2026-10-14" }));
  assert.ok(!sameTodo({ title: "Complete class survey", day: "2026-10-14" }, { title: "Complete class survey", day: "2026-10-21" }));

  const c = realCourses();
  // Dated in the future for this run, as it was for the user on Oct 10.
  repo.update("courses", c.CCT203.id, { notes: REAL.CCT203.notes.replace("before noon Oct 14", `before noon ${new Date(day(4)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`).replace("2026-10-14 (Class 6)", `${day(4)} (Class 6)`) });
  ensureClasses();
  ensureClasses();
  const tasks = repo.list<Task>("tasks", "course_id = ?", [c.CCT203.id]);
  assert.deepEqual(tasks.map((t) => [t.title, t.deadline, t.created_by]), [["Complete class SurveyMonkey survey", `${day(4)}T12:00`, "syllabus"]]);
  // A to-do the person already has for that day isn't added again by an import.
  assert.deepEqual(addCourseTodos(c.CCT203.id, "CCT203", [{ title: "Complete the class SurveyMonkey survey", date: day(4), time: null }]), []);
});

test("University: the Classes row says where a course's classes stand and what to do", () => {
  const facts = (course: Partial<Course>, status: Parameters<typeof classesFacts>[1]) =>
    classesFacts({ schedule: null, notes: null, section: null, ...course }, status);
  const on = { count: 11, first: "2026-09-09T13:00", last: "2026-12-02T13:00", covered: 0, missing: null };
  assert.deepEqual(facts({ schedule: REAL.CCT219.schedule }, on), { value: "11 on the calendar, Sep 9 to Dec 2", note: null });
  assert.deepEqual(facts({ schedule: REAL.CCT203.schedule }, on), {
    value: "11 on the calendar, Sep 9 to Dec 2",
    note: "Choose your tutorial section to put it on the calendar.",
  });
  assert.deepEqual(facts({ schedule: REAL.CCT203.schedule, section: "TUT0102" }, on).note, null);
  assert.deepEqual(facts({ schedule: REAL.CCT260.schedule }, { ...on, count: 0, first: null, last: null, covered: 12 }), { value: "From your calendar", note: null });
  assert.deepEqual(facts({ schedule: "Mon/Wed 10:00–11:30" }, { count: 0, first: null, last: null, covered: 0, missing: "dates" }), {
    value: "Not on the calendar",
    note: "Import the syllabus to put these classes on the calendar for the term.",
  });
  assert.equal(facts({ schedule: "Mon/Wed 10:00–11:30", notes: REAL.CCT260.notes.replace(/• Week[^\n]*\n/g, "") }, { count: 0, first: null, last: null, covered: 0, missing: "dates" }).note,
    "The syllabus notes don’t say when the term’s classes run. Import the syllabus again to read the dates.");
  assert.deepEqual(facts({ schedule: "See Quercus" }, { count: 0, first: null, last: null, covered: 0, missing: "times" }), {
    value: "Not on the calendar",
    note: "Couldn’t read the meeting times in the schedule. Write them like Mon/Wed 10:00–11:30.",
  });
  assert.deepEqual(facts({}, { count: 0, first: null, last: null, covered: 0, missing: "times" }), { value: null, note: null }, "no schedule: nothing to say");
  assert.deepEqual(facts({}, null), { value: null, note: null });
});

// ---------- ranking_prep's request: prep follows a re-imported date ----------

test("re-import: a stated date replacing a provisional one moves the item's untouched prep, and Undo moves it back", () => {
  reset();
  const first = syllabus({
    assessments: [{ kind: "exam", title: "Midterm Exam", due_date: null, due_time: null, due_window_start: day(9), due_window_end: day(13), weight: 20, topics: null, notes: null }],
  });
  const r1 = applySyllabus(first, "cct260.pdf", null);
  const midterm = repo.list<Assessment>("assessments", "course_id = ?", [r1.course_id])[0];
  assert.equal(midterm.due_at, day(9));
  db()
    .prepare(`INSERT INTO prep_steps (assessment_id, position, title, days_before, estimate_min, energy) VALUES (?, 0, 'Review weeks 1 to 5', 2, 60, 'medium')`)
    .run(midterm.id);
  const [taskId] = materializePrep(new Date(), [midterm.id]);
  assert.equal(repo.get<Task>("tasks", taskId)!.scheduled_for, day(7));

  const second = syllabus({
    assessments: [{ kind: "exam", title: "Midterm Exam", due_date: day(11), due_time: "18:00", due_window_start: null, due_window_end: null, weight: 20, topics: null, notes: null }],
  });
  const r2 = applySyllabus(second, "cct260 v2.pdf", null);
  assert.equal(repo.get<Assessment>("assessments", midterm.id)!.due_at, `${day(11)}T18:00`);
  assert.equal(repo.get<Task>("tasks", taskId)!.scheduled_for, day(9), "the prep task follows the new date");

  const info = db().prepare(`INSERT INTO documents (filename, mime, size, path, status, result) VALUES ('v2.pdf','application/pdf',1,'','imported',?)`).run(JSON.stringify(r2));
  undoImport(Number(info.lastInsertRowid));
  const back = repo.get<Assessment>("assessments", midterm.id)!;
  assert.deepEqual([back.due_at, back.due_window], [day(9), `${day(9)}/${day(13)}`]);
  assert.equal(repo.get<Task>("tasks", taskId)!.scheduled_for, day(7), "and back with Undo");
});

// ---------- The section API ----------

test("POST /api/classes chooses a section; bad input is a sentence", async () => {
  const c = realCourses();
  const { POST } = await import("../src/app/api/classes/route");
  const post = (body: unknown) => POST(new Request("http://127.0.0.1:3100/api/classes", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
  const ok = await post({ course_id: c.CCT203.id, section: "TUT0103" });
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as { count: number; choices: { chosen: string }[] };
  assert.equal(body.choices[0].chosen, "TUT0103");
  // From week 2, without reading week or midterm week: ten Wednesdays.
  assert.equal(repo.list<CalendarEvent>("events", "origin = 'syllabus' AND course_id = ? AND title = 'CCT203 tutorial'", [c.CCT203.id]).length, 10);
  assert.equal((await post({ course_id: c.CCT203.id, section: "" })).status, 400);
  assert.equal((await post({ course_id: "x", section: "TUT0101" })).status, 400);
  assert.equal((await post({ course_id: 999999, section: "TUT0101" })).status, 404);
  const wrong = await post({ course_id: c.CCT203.id, section: "PRA0101" });
  assert.equal(wrong.status, 400);
  assert.deepEqual(await wrong.json(), { error: "PRA0101 isn't one of this course's sections." });
  // A gone course's classes go with a direct sync too.
  assert.equal(syncCourseClasses(999999), null);
});

