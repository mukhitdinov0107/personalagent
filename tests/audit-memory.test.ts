import "./setup";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { buildContext } from "../src/lib/ai/context";
import { executeTool } from "../src/lib/ai/tools";
import { db } from "../src/lib/db";
import { contextMemories, courseKey, mentionedCourses, retrieveMemories, type RankedMemory } from "../src/lib/memory";
import { weightOf } from "../src/app/memory/_components/memory";
import { ALWAYS_LIMIT, alwaysConsidered, alwaysIds } from "../src/lib/memory-rules";
import * as repo from "../src/lib/repo";
import type { Course, Memory } from "../src/lib/types";

// Audit Oct 10 2026, cluster memory (value_real-10, code_correctness-2, ai_quality-2): the
// assistant's memory budget. The seed is the user's real state that day (five syllabus imports, 66
// course facts, 36 of them weighted 0.8 and up; instructor names and emails left out): with it the
// old ranking filled every turn with late policies, never matched "CCT219" to "CCT219H5 F", and
// told the user they had class on Monday Oct 12 (Thanksgiving, no session).

/** Saturday Oct 10 2026, noon: the day of the audit. */
const NOW = new Date(2026, 9, 10, 12, 0);
const IMPORTED = "2026-10-09 17:45:40";

const COURSES = [
  { code: "CCT224H5 F", name: "Organizational Studies I (DEM)", schedule: "Fri 13:00–15:00 (lecture)" },
  { code: "CCT219H5 F", name: "Media Economics I", schedule: "Mon 09:00–12:00 (lecture, LEC0101)" },
  { code: "CCT203H5 F", name: "Business Research Methods (DEM)", schedule: "Wed 13:00–15:00 (lecture, LEC0101)" },
  { code: "CCT260H5 F", name: "Web Development and Design I", schedule: "PRA0103: Tue 18:00–21:00 (practical)" },
  { code: "CCT211H5 F", name: "Fundamentals of User Interface Programming", schedule: "Tue 15:00–17:00 (lecture LEC0101)" },
];

/** [audit memory id, course (index into COURSES), type, importance, content]. */
const FACTS: [number, number, Memory["type"], number, string][] = [
  [1, 0, "fact", 0.9, "CCT224H5 F grading: Midterm 25%, Essay proposal 15%, Final group essay 25%, Final exam 35%."],
  [2, 0, "commitment", 0.9, "CCT224H5 F midterm (Term test 1) is on Fri 2026-10-16 in Week 6. Details will be posted on Quercus, and it likely covers Ch 1–7."],
  [3, 0, "commitment", 0.9, "CCT224H5 F group essay proposal (15%) is due 2026-10-23."],
  [4, 0, "commitment", 0.9, "CCT224H5 F final group essay (25%, about 12 pages) is due 2026-12-04."],
  [5, 0, "fact", 0.9, "CCT224H5 F final exam (35%) is held in the Final Exam Period. The date is not yet announced, and the review session is on 2026-12-04."],
  [6, 0, "project_context", 0.6, "CCT224H5 F essay: groups of 4 analyze the business strategies of a chosen digital company. Essay handouts are given in Weeks 4 and 9."],
  [7, 0, "fact", 0.9, "CCT224H5 F late policy: no late assignments accepted without prior written instructor approval."],
  [8, 0, "fact", 0.9, "CCT224H5 F missed midterm: no makeup. The instructor may set an alternate assessment for extenuating circumstances, and the SCR must be filed within 72 hours."],
  [9, 0, "fact", 0.6, "CCT224H5 F accommodation: use UTM SCR for items worth 20% or more (midterm, final essay, final exam), completed within 72 hours. For the essay proposal (15%), email the instructor directly."],
  [10, 0, "fact", 0.6, "CCT224H5 F instructor: there are no office hours. Put the course number in the subject line and expect a reply within 48 hours."],
  [11, 0, "fact", 0.6, "CCT224H5 F meets Fridays 13:00–15:00 in IB 245. Reading week is Oct 30 (no class)."],
  [12, 0, "fact", 0.6, "CCT224H5 F textbook: Dyer et al., Strategic Management: Concepts and Cases, 5th ed. Covers Ch 1–8, 10–12 and 14."],
  [13, 0, "fact", 0.4, "CCT224H5 F regrades: request within 2 weeks of the work being returned. A remark can lower the mark."],
  [14, 1, "fact", 0.9, "CCT219H5 F (Media Economics I, Fall 2026) grading: Term Test 1 30%, Term Test 2 25%, Term Test 3 20%, Weekly Class Application 25%."],
  [15, 1, "fact", 0.6, "CCT219H5 F Term Test 1 was on 2026-10-05 covering Sessions 1–3 (media economy, demand/supply, elasticity)."],
  [16, 1, "commitment", 0.9, "CCT219H5 F Term Test 2 is 2026-11-16 (Mon, in class) covering Sessions 5–7: evolving markets, streaming, technology, consumer choice (OpenStax Ch. 6), production & costs (Ch. 7), perfect competition & monopoly (Ch. 8–9)."],
  [17, 1, "commitment", 0.9, "CCT219H5 F Term Test 3 is 2026-12-08 (a Tuesday, day after Session 11) covering Sessions 9–11: globalization, regulation, consumer aspects, monopolistic competition/oligopoly, antitrust, international trade (OpenStax Ch. 10, 11, 19, 20)."],
  [18, 1, "fact", 0.6, "CCT219H5 F term tests are non-cumulative: each covers only its block of sessions."],
  [19, 1, "fact", 0.9, "CCT219H5 F Weekly Class Application (25%) is done in class each week; with approved SCR max two missed can be carried forward, and the final one can never be carried forward."],
  [20, 1, "fact", 0.9, "CCT219H5 F missed work: submit UTM Special Consideration Request within 72 hours (incl. weekends); first time also file ACORN Absence Declaration; attach Quercus screenshot of the assessment. Missing a granted makeup test = zero."],
  [21, 1, "fact", 0.6, "CCT219H5 F meets Mondays 9:00 AM–12:00 PM in IB 335 (in person); Reading Week has no class and Oct 12 has no session."],
  [22, 1, "fact", 0.6, "CCT219H5 F instructor: office hours by appointment Mon 12:30–1:30 PM; include course code in subject and name + student number; replies in 24–48 weekday hours."],
  [23, 1, "fact", 0.6, "CCT219H5 F textbooks: OpenStax Principles of Microeconomics 3e (free) and Albarran, The Media Economy (Routledge 2023, UofT Library online); each session pairs one chapter of each."],
  [24, 1, "fact", 0.6, "CCT219H5 F attendance: frequent absences and tardiness negatively affect the grade; device misuse/disruption may affect participation."],
  [25, 1, "fact", 0.4, "CCT219H5 F regrades: ask marker within two weeks of return; remark may lower the mark."],
  [26, 1, "fact", 0.6, "CCT219H5 F Quercus submissions only; emailed submissions rejected and wrong/corrupt files cannot be replaced after the deadline—verify upload."],
  [27, 2, "fact", 0.9, "CCT203H5 grading: Literature Review 10%, Mid Term 20%, Research Proposal Draft 5%, Research Proposal 20%, Engagement/Participation/Peer Evaluation 10%, Final Exam 35%."],
  [28, 2, "fact", 0.9, "CCT203H5 late policy: −10% per day; not accepted more than one week late. Extensions: email the professor before deadline with a reasonable requested date—reasonable requests are not denied."],
  [29, 2, "fact", 0.9, "CCT203H5 midterm is Wed Nov 4, 2026 during lecture (1–3pm, IB 345), covering readings, lectures and tutorial activities from Classes 1–7; no tutorials that week."],
  [30, 2, "fact", 0.9, "CCT203H5 final exam is 2 hours, 35%, during UTM December exam period; missed final requires Registrar petition within 72 hours."],
  [31, 2, "commitment", 0.9, "CCT203H5 group Research Proposal Draft (5%) due Nov 19, 2026 (returned Nov 26 tutorial); final Research Proposal (20%) and peer evaluation form due Dec 3, 2026."],
  [32, 2, "fact", 0.8, "CCT203H5 participation grade (10%) combines tutorial attendance/participation and a confidential peer evaluation submitted via Quercus; not submitting the peer review lowers the grade."],
  [33, 2, "fact", 0.8, "CCT203H5 missed work: items ≥20% (midterm, proposal, final) need a UTM Special Consideration Request within 72 hours; items <20% → contact instructor directly."],
  [34, 2, "fact", 0.6, "CCT203H5 instructor: office hours by appointment; email from UTORmail with subject starting 'CCT203' and include name and student number."],
  [35, 2, "fact", 0.6, "CCT203H5 lecture Wed 1–3pm IB 345; tutorials Wed 3–7pm in four sections (TUT0101–0104)."],
  [36, 2, "commitment", 0.6, "CCT203H5: complete the class SurveyMonkey survey before noon Tuesday Oct 14, 2026 for Class 6."],
  [37, 2, "fact", 0.6, "CCT203H5 Class 9 (Nov 11) lecture is pre-recorded on Quercus with no in-person lecture, but tutorials still meet; no class Oct 28 (reading week)."],
  [38, 2, "fact", 0.4, "CCT203H5 has no textbook; readings posted on Quercus and readings after Class 5 may change."],
  [39, 2, "fact", 0.6, "CCT203H5 regrades: request from marker within two weeks of return; remark can raise or lower the mark."],
  [40, 3, "fact", 0.9, "CCT260H5 F grading: In-class labs 40% (8 labs), Midterm 20%, Accessibility Audit & Improvements 10%, Final Exam 30%."],
  [41, 3, "fact", 0.8, "CCT260H5 student is in section PRA0103: Tuesdays 6–9pm in CC 2130, office hours TBD."],
  [42, 3, "fact", 0.9, "CCT260H5 midterm is an in-class quiz in Week 6 (Oct 19–23, 2026; for Tuesday section likely Oct 20) covering Weeks 1–5: web intro, UI/UX, design heuristics, HTML, CSS incl. layout."],
  [43, 3, "fact", 0.9, "CCT260H5 final exam (30%, final exam period) tests HTML and CSS skills: writing code, debugging/fixing code, and critical reflection on web development and design."],
  [44, 3, "fact", 0.8, "CCT260H5 labs: 8 in-class/take-home exercises (Sep 21 – Dec 7, 2026), worth 40% total; content is shared before each week and students must come prepared since knowledge is evaluated in the lab."],
  [45, 3, "fact", 0.8, "CCT260H5 Accessibility Audit (10%, window Nov 16–20, 2026): improve accessibility of a website from earlier labs using WCAG guidelines."],
  [46, 3, "fact", 0.9, "CCT260H5 late policy: -10% per day; work not accepted more than one week after due date."],
  [47, 3, "fact", 0.9, "CCT260H5 missed work: items worth 20%+ (midterm) require UTM Special Consideration Request within 72 hours; items under 20% (labs, audit) — contact instructor directly."],
  [48, 3, "fact", 0.6, "CCT260H5 missed final exam requires online Registrar petition within 72 hours; deferred exam has a fee."],
  [49, 3, "fact", 0.6, "CCT260H5 regrade requests must be made within two weeks of the work being returned; remark can lower the mark."],
  [50, 3, "fact", 0.4, "CCT260H5 has no listed textbook; individual marking schemes for each assignment are posted on Quercus."],
  [51, 3, "fact", 0.6, "CCT260H5 Weeks 10–12 cover JavaScript (intro, variables/conditionals/logic, functions/loops), though the final exam description mentions only HTML and CSS."],
  [52, 3, "fact", 0.4, "CCT260H5 course coordinator holds office hours in CCT 3065 Mon 12–4pm and Wed 2–5pm, sign-up online."],
  [53, 4, "fact", 0.9, "CCT211H5 grading: Game Project 20%, GUI Project 25%, Reading Quizzes 10%, Labs 15%, Final Exam 30%."],
  [54, 4, "commitment", 0.9, "CCT211H5 Project 1 (Pygame arcade/platformer game, 20%) is due Tue 2026-10-13 at 11:59pm on Quercus."],
  [55, 4, "commitment", 0.9, "CCT211H5 Project 2 (Tkinter CRUD persistent form, 25%) is due Tue 2026-12-01 at 11:30pm (not 11:59pm); its proposal is due Tue 2026-11-10 at 11:59pm."],
  [56, 4, "fact", 0.9, "CCT211H5 weekly deadlines: labs due Mondays 11:59pm (Labs 1–12, Sep 14–Dec 7) and Kahoot reading quizzes due Tuesdays 11:59pm (Weeks 2–12)."],
  [57, 4, "fact", 0.9, "CCT211H5 drops the lowest lab and the lowest reading quiz; neither labs nor quizzes can be made up."],
  [58, 4, "fact", 0.9, "CCT211H5 late policy: −10% per day; work more than one week late is not accepted."],
  [59, 4, "fact", 0.9, "CCT211H5 final exam (30%) is in the Final Exam Period, date TBA; missed final requires a Registrar petition within 72 hours."],
  [60, 4, "fact", 0.9, "CCT211H5 missed work: items worth ≥20% need a UTM Special Consideration Request within 72 hours; items <20% (labs, quizzes) — contact the professor directly."],
  [61, 4, "fact", 0.9, "CCT211H5 strictly prohibits generative AI (ChatGPT, Claude, Copilot, etc.) on all assignments and tests unless explicitly permitted; treated as cheating."],
  [62, 4, "fact", 0.6, "CCT211H5 instructor: office hours Wed 1–2:30pm in CCT3083 or by appointment; put course code in email subject."],
  [63, 4, "fact", 0.6, "CCT211H5 meets Tue 3–5pm lecture in IB 140, plus Wed practical in CC 2130 (PRA0101 9–10am or PRA0102 10–11am). Reading break Oct 27, 2026."],
  [64, 4, "project_context", 0.6, "CCT211H5 first half covers Pygame (sprites, collision, levels, enemies); second half covers Tkinter GUIs (widgets, geometry, events, validation, menus, records, persistence, TTK styles)."],
  [65, 4, "fact", 0.4, "CCT211H5 textbooks are all recommended, none required: Lutz Programming Python, Moore Python GUI Programming with Tkinter, Sweigart Making Games with Python & Pygame, Downey Think Python."],
  [66, 4, "fact", 0.6, "CCT211H5 regrade requests must be made within two weeks of work being returned; re-marks can lower the mark."],
];

/** Upcoming assessments of that day: [course, kind, title, due]. */
const DUE: [number, string, string, string][] = [
  [4, "assignment", "Lab 5", "2026-10-12T23:59"],
  [4, "project", "Project 1 — Interactive System with Pygame (Game Project)", "2026-10-13T23:59"],
  [4, "quiz", "Week 6 Kahoot Quiz", "2026-10-13T23:59"],
  [0, "exam", "Mid-term (Term test 1)", "2026-10-16"],
  [3, "exam", "Midterm Exam", "2026-10-20T18:00"],
  [0, "project", "Essay proposal (group)", "2026-10-23"],
  [2, "exam", "Mid-Term Test", "2026-11-04T13:00"],
  [1, "exam", "Term Test 2", "2026-11-16"],
];

/** The four memories about the user the verifier added on its copy, as the assistant writes them. */
const PERSONAL: [string, Memory["type"], number, string][] = [
  ["preference", "preference", 0.85, "You do your best deep work 08:00–11:00; evenings are for light tasks."],
  ["pattern", "behavior_pattern", 0.8, "You procrastinate on ZamonPrep user interviews and drift into passive learning instead."],
  ["decision", "decision", 0.75, "You chose AI engineering over new startup ideas this semester."],
  ["lesson", "lesson", 0.7, "Cramming the night before a midterm left you exhausted; you start five days out now."],
];

let courseIds: number[] = [];
/** Audit memory id → id in this database. */
let ids = new Map<number, number>();
let personal = new Map<string, number>();
const m = (auditId: number) => ids.get(auditId)!;

function seed({ withPersonal = true } = {}) {
  courseIds = COURSES.map((c) => repo.insert<Course>("courses", c).id);
  ids = new Map(FACTS.map(([n, c, type, importance, content]) => [n, repo.insert<Memory>("memories", { type, importance, content, source: "syllabus", course_id: courseIds[c] }).id]));
  for (const [c, kind, title, due_at] of DUE) repo.insert("assessments", { course_id: courseIds[c], kind, title, due_at, status: "upcoming" });
  personal = new Map(
    withPersonal ? PERSONAL.map(([key, type, importance, content]) => [key, repo.insert<Memory>("memories", { type, importance, content, source: key === "preference" ? "user" : "ai" }).id]) : [],
  );
  // Imported the evening before, as on the user's machine.
  db().prepare(`UPDATE memories SET created_at = ?, last_confirmed = ?`).run(IMPORTED, IMPORTED);
}

beforeEach(() => {
  for (const t of ["memories", "assessments", "courses"]) db().prepare(`DELETE FROM ${t}`).run();
});

const idsOf = (list: RankedMemory[]) => list.map((r) => r.id);
const courseOf = (r: Memory) => courseIds.indexOf(r.course_id ?? -1);
const context = (q: string) => contextMemories(q, { now: NOW });
const everything = (q: string) => {
  const c = context(q);
  return [...c.always, ...c.relevant];
};

// ---------- ai_quality-2: course codes ----------

test("course codes: 'CCT219', 'cct 219' and 'CCT219H5 F' are one course; a room number is not", () => {
  seed();
  assert.equal(courseKey("CCT219H5 F"), "cct219");
  assert.equal(courseKey("cct 219"), "cct219");
  assert.equal(courseKey("CSC263H1 S"), "csc263");
  assert.equal(courseKey("Media Economics"), null);
  const cct219 = courseIds[1];
  for (const text of ["When is the CCT219 midterm?", "when is my cct 219 test", "cct219h5 notes", "Media Economics reading"])
    assert.deepEqual(mentionedCourses(text), [cct219], text);
  assert.deepEqual(mentionedCourses("Room 219 is booked"), [], "a word that is not a subject the user takes does not join a number");
  assert.deepEqual(mentionedCourses("organizational studies reading"), [courseIds[0]], "every distinctive word of the name names a course");
  assert.deepEqual(mentionedCourses("research methods midterm"), [courseIds[2]], "two of them beside a school word do");
  assert.deepEqual(mentionedCourses("web development and design"), [courseIds[3]]);
  assert.deepEqual(mentionedCourses("I need to study"), [], "one shared name word does not");
});

test("course names: two name words in an everyday phrase do not name the course", () => {
  seed();
  // The verifier's examples: CCT260 is "Web Development and Design I", CCT211 "Fundamentals of User Interface Programming".
  for (const q of ["help me plan the web development for ZamonPrep", "how should I design the user interface for ZamonPrep", "schedule the user interface work"]) {
    assert.deepEqual(mentionedCourses(q), [], q);
    const c = context(q);
    const perCourse = new Map<number, number>();
    for (const r of c.relevant) if (r.course_id != null) perCourse.set(r.course_id, (perCourse.get(r.course_id) ?? 0) + 1);
    assert.ok([...perCourse.values()].every((n) => n <= 2), `${q}: no course takes six slots (${idsOf(c.relevant)})`);
    for (const [key, id] of personal) assert.ok(idsOf([...c.always, ...c.relevant]).includes(id), `${q}: the ${key} is in`);
  }
  assert.deepEqual(mentionedCourses("the user interface class"), [courseIds[4]], "with a school word it is the course");
});

test("search: a course named by its short code gets its own facts first, not every course's midterm", () => {
  seed();
  const midterm = retrieveMemories("When is the CCT219 midterm?", 10, { now: NOW });
  assert.ok(midterm.slice(0, 6).every((r) => courseOf(r) === 1), `CCT219 first: ${idsOf(midterm)}`);
  assert.ok(idsOf(midterm).includes(m(16)), "its term test dates are in");

  const late = retrieveMemories("What's the late policy for CCT 224?", 10, { now: NOW });
  assert.equal(late[0].id, m(7), "CCT224's own late policy comes first");
  const lateIdx = idsOf(late).filter((id) => [m(28), m(46), m(58)].includes(id));
  assert.ok(lateIdx.every((id) => idsOf(late).indexOf(id) > 5), "other courses' late policies follow the named course's facts");

  // The verifier's live call: the model searched with the bare code.
  const weekly = retrieveMemories("CCT224 weekly schedule", 5, { now: NOW });
  assert.ok(weekly.every((r) => courseOf(r) === 0), `CCT224 only: ${idsOf(weekly)}`);
  assert.ok(idsOf(weekly).includes(m(11)), "when it meets is among them");
});

// ---------- value_real-10: the specific fact that changes the decision ----------

test("'Monday class Oct 12' surfaces the no-session memory first, in the context and in search", () => {
  seed();
  const c = context("Monday class Oct 12");
  assert.equal(c.relevant[0].id, m(21), `no session on Oct 12 leads: ${idsOf(c.relevant)}`);
  assert.equal(retrieveMemories("Monday class Oct 12", 5, { now: NOW })[0].id, m(21));
  // The year comes from when the fact was written: "Oct 12" in a fact imported Oct 9 2026 is 2026.
  assert.equal(retrieveMemories("2026-10-12", 5, { now: NOW })[0].id, m(21));
});

test("class schedule for next week: the Oct 12 and Oct 14 facts come in, no late policy does", () => {
  seed();
  const c = everything("Put my class schedule for next week in the calendar");
  const got = idsOf(c);
  for (const n of [21, 36, 2, 54]) assert.ok(got.includes(m(n)), `m${n} in: ${got}`);
  for (const n of [28, 46, 58, 7]) assert.ok(!got.includes(m(n)), `late policy m${n} stays out`);
  // The old ranking let a 0.9 late policy beat the 0.6 Oct 12 fact on the word "week".
  const rankOf = (n: number) => c.find((r) => r.id === m(n))!.rank;
  assert.ok(rankOf(21) > 2, "the Oct 12 fact ranks on its day, not its importance");
});

test("dated facts in the next two weeks reach every turn, generic questions included", () => {
  seed();
  for (const q of ["what tasks i have for this week?", "What should I do this weekend?", "Plan my day.", "What should I do right now?"]) {
    const got = idsOf(everything(q));
    for (const n of [21, 36, 54, 2]) assert.ok(got.includes(m(n)), `${q}: m${n} in (${got})`);
  }
});

// ---------- code_correctness-2: memories about the user ----------

test("memories about the user reach every turn; course facts never fill the budget on their own", () => {
  seed();
  for (const q of ["Plan my day.", "what should I do right now", "I feel tired, what should I do tonight?", "What should I do this weekend?", "Review today", "When is the CCT219 midterm?"]) {
    const c = context(q);
    const got = idsOf([...c.always, ...c.relevant]);
    for (const [key, id] of personal) assert.ok(got.includes(id), `${q}: the ${key} is in (${got})`);
    assert.deepEqual(idsOf(c.always).sort(), [personal.get("preference")!, personal.get("pattern")!].sort(), "Always: the preference and the 0.8 pattern");
    assert.ok(c.relevant.length <= 12);
    const perCourse = new Map<number, number>();
    for (const r of c.relevant) if (r.course_id != null) perCourse.set(r.course_id, (perCourse.get(r.course_id) ?? 0) + 1);
    const cap = q.includes("CCT219") ? 6 : 2;
    for (const [course, n] of perCourse) assert.ok(n <= (course === courseIds[1] ? cap : 2), `${q}: at most ${cap} facts from one course`);
  }
});

test("a generic question draws course facts from several courses, not the newest syllabus", () => {
  seed({ withPersonal: false });
  const c = context("What should I do right now?");
  const courses = new Set(c.relevant.map(courseOf));
  assert.ok(courses.size >= 4, `spread over courses: ${[...courses]}`);
  assert.ok(c.relevant.every((r) => r.course_id != null), "with no memories about the user, only course facts");
  assert.ok(!c.relevant.some((r) => [28, 46, 58, 13, 25, 39, 49, 66].map(m).includes(r.id)), "no late or regrade policy on a generic question");

  // Equal ranks go round the courses: three courses' identical facts, two each in the top six.
  db().prepare(`DELETE FROM memories`).run();
  for (let i = 0; i < 4; i++)
    for (const c of courseIds.slice(0, 3)) repo.insert("memories", { type: "fact", importance: 0.9, content: `Fact ${i} about this course.`, source: "syllabus", course_id: c });
  db().prepare(`UPDATE memories SET created_at = ?, last_confirmed = ?`).run(IMPORTED, IMPORTED);
  const top = retrieveMemories("", 6, { now: NOW });
  for (const course of courseIds.slice(0, 3)) assert.equal(top.filter((r) => r.course_id === course).length, 2, "two from each course");
});

test("one fact per policy every syllabus repeats, unless the course is named", () => {
  seed();
  const generic = idsOf(everything("what is the late policy"));
  const boilerplate = [28, 46, 58].map(m).filter((id) => generic.includes(id));
  assert.equal(boilerplate.length, 1, `one of the three −10% per day policies: ${generic}`);
  assert.ok(generic.includes(m(7)), "CCT224's different rule is not the same policy");
  assert.equal(retrieveMemories("late policy", 10, { now: NOW }).length, 4, "search still finds all four");
  const named = idsOf(everything("late policy for CCT211"));
  assert.ok(named.includes(m(58)), "named course: its own policy");
});

test("Always: a syllabus fact at 0.9 is not always considered; the user's own are, up to the limit", () => {
  seed();
  const syllabus = repo.get<Memory>("memories", m(14))!;
  assert.equal(alwaysConsidered(syllabus), false);
  assert.equal(alwaysConsidered(repo.get<Memory>("memories", personal.get("pattern")!)!), true);
  assert.equal(alwaysConsidered({ course_id: null, source: "user", type: "preference", importance: 0.3 }), true, "a preference at any weight");
  assert.equal(alwaysConsidered({ course_id: null, source: "syllabus", type: "fact", importance: 0.9 }), false, "a syllabus fact whose course went away");

  // The Memory page: the rows marked Always and the readout are the set the context carries. On the
  // user's real data (66 syllabus facts, 36 at 0.8 and up) no course fact says Always any more.
  let all = repo.list<Memory>("memories");
  let set = alwaysIds(all);
  assert.deepEqual([...set].sort(), [personal.get("preference")!, personal.get("pattern")!].sort());
  assert.equal(all.filter((r) => weightOf(r, set.has(r.id)) === "always").length, set.size, "rows marked Always = the readout");
  assert.equal(weightOf(syllabus, set.has(syllabus.id)), "useful", "a 0.9 course fact reads Useful: it comes in with its course");
  for (const q of ["Plan my day.", "When is the CCT219 midterm?", "late policy"]) assert.deepEqual(idsOf(context(q).always).sort(), [...set].sort(), q);

  // More Always memories than the limit (nine decisions at 0.9, the 0.85 preference, the 0.8
  // pattern): the same ten on every turn, whatever the message, and the page marks those ten. The
  // one left out still comes in as a memory about the user.
  for (let i = 0; i < ALWAYS_LIMIT - 1; i++) repo.insert("memories", { type: "decision", importance: 0.9, content: `Decision number ${i + 1} about your week.`, source: "ai" });
  all = repo.list<Memory>("memories");
  set = alwaysIds(all);
  assert.equal(set.size, ALWAYS_LIMIT);
  assert.ok(set.has(personal.get("preference")!), "the most important win");
  assert.ok(!set.has(personal.get("pattern")!), "the 0.8 pattern is the one past the limit");
  for (const q of ["anything", "Plan my day.", "ZamonPrep user interviews"]) assert.deepEqual(idsOf(context(q).always).sort(), [...set].sort(), q);
  assert.ok(idsOf(context("Plan my day.").relevant).includes(personal.get("pattern")!), "past the limit, it takes a kept slot");
  const pattern = all.find((r) => r.id === personal.get("pattern"))!;
  assert.equal(weightOf(pattern, set.has(pattern.id)), "useful", "and its row does not claim Always");
});

test("search_memory runs the same retrieval: the type filters before the limit", () => {
  seed();
  const pref = executeTool("search_memory", { query: "deep work", type: "preference" }).result as RankedMemory[];
  assert.deepEqual(idsOf(pref), [personal.get("preference")!]);
  // A type with no word match still lists that type, after any matches.
  const lessons = executeTool("search_memory", { query: "Pygame", type: "lesson" }).result as RankedMemory[];
  assert.deepEqual(idsOf(lessons), [personal.get("lesson")!]);
  const code = executeTool("search_memory", { query: "CCT 211 project", limit: 3 }).result as RankedMemory[];
  assert.ok(code.every((r) => courseOf(r) === 4), "the spaced code matches CCT211H5");
  assert.equal(code[0].id, m(54), "Project 1, due Tuesday, first");
});

test("buildContext: memories about the user in their own block; course facts only as they apply", () => {
  seed();
  const text = buildContext("Plan my day.");
  const about = text.split("## About the user")[1]?.split("\n## ")[0] ?? "";
  assert.match(about, /You do your best deep work 08:00–11:00/);
  assert.match(about, /ZamonPrep user interviews/);
  assert.doesNotMatch(text, /## Relevant memories/);
  const forMessage = text.split("## Memories for this message")[1]?.split("\n## ")[0] ?? "";
  assert.match(forMessage, /AI engineering over new startup ideas/, "the decision has a kept slot");
  assert.match(forMessage, /Cramming the night before a midterm/, "so does the lesson");
  assert.doesNotMatch(forMessage, /regrade/i, "no regrade boilerplate on a plan");
});

