import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { comingUpRows } from "../src/app/_components/ComingUp";
import { sectionOrder } from "../src/app/_components/Today";
import { signals } from "../src/app/_components/WorthALook";
import { goalStats, openCount } from "../src/app/goals/_components/goals";
import { ProfileHours } from "../src/app/welcome/_components/WelcomeView";
import { AssistantProvider } from "../src/components/assistant/store";
import { NowBlock, showsLead, weekendDefer } from "../src/components/today/NowBlock";
import { expiryOf } from "../src/components/today/RankingPopover";
import { buildContext, CONTEXT_LIST } from "../src/lib/ai/context";
import { MODE_INSTRUCTIONS } from "../src/lib/ai/orchestrator";
import { analytics } from "../src/lib/analytics";
import { listQuery } from "../src/lib/data-query";
import { db } from "../src/lib/db";
import { freeMinutesUntil } from "../src/lib/lead";
import {
  getIntake,
  INTAKE_TOPICS,
  intakeInstructions,
  linkSetup,
  markIntakePrompted,
  needsIntake,
  startIntake,
  updateIntake,
} from "../src/lib/onboarding";
import { prepBudget } from "../src/lib/prep";
import { neglectedGoals, scoreTasks } from "../src/lib/priority";
import { DEFAULT_PROFILE, getProfile, saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { buildSnapshot, weeklyStats } from "../src/lib/snapshot";
import type { Assessment, Course, Goal, Project, Task } from "../src/lib/types";

// Audit Oct 10 2026, wave 2, cluster today_firstrun: Today for a syllabus-first student (the
// graded item leads when no task does), the setup hand-off (linked goals, a first task, a real
// re-run, a name), the /welcome redirect once, and the smaller Today fixes around them.

const TABLES = ["tasks", "prep_steps", "assessments", "courses", "goals", "projects", "events", "activity", "chat_messages", "content_items", "plans", "habits", "settings"];
function wipe() {
  for (const t of TABLES) db().prepare(`DELETE FROM ${t}`).run();
}

/** Saturday, October 10, 2026, 15:00 local: the audit's day. */
const SAT = new Date(2026, 9, 10, 15, 0);

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/ /g, " ").replace(/\s+/g, " ");
const render = (el: ReactElement, offline = false) =>
  renderToStaticMarkup(createElement(AssistantProvider, { offline } as ComponentProps<typeof AssistantProvider>, el));
const nowBlock = (now: Date, snapshot = buildSnapshot(now), offline = false) =>
  render(createElement(NowBlock, { snapshot, shell: null, now, shortcuts: false }), offline);

/** The audit's real data, shrunk: one UI course with a 1.36% lab due Monday, a 20% project and a 1% quiz Tuesday; a 25% midterm Friday elsewhere. */
function syllabusFirst() {
  wipe();
  const cct211 = repo.insert<Course>("courses", { code: "CCT211", name: "Fundamentals of User Interface Programming", difficulty: 3 });
  const cct224 = repo.insert<Course>("courses", { code: "CCT224", name: "Organizational Studies I", difficulty: 3 });
  const lab = repo.insert<Assessment>("assessments", { course_id: cct211.id, kind: "assignment", title: "Lab 5", weight: 1.36, due_at: "2026-10-12T23:59" });
  const project = repo.insert<Assessment>("assessments", { course_id: cct211.id, kind: "project", title: "Project 1", weight: 20, due_at: "2026-10-13T23:59" });
  repo.insert<Assessment>("assessments", { course_id: cct211.id, kind: "quiz", title: "Week 6 Kahoot Quiz", weight: 1, due_at: "2026-10-13T23:59" });
  const midterm = repo.insert<Assessment>("assessments", { course_id: cct224.id, kind: "exam", title: "Mid-term", weight: 25, due_at: "2026-10-16" });
  return { cct211, cct224, lab, project, midterm };
}

// ---------- value_real-1: the graded item leads when no task does ----------

test("value_real-1: with no tasks the snapshot's lead is the 20% project (weight × urgency), not the nearer 1.36% lab", () => {
  const { project, lab } = syllabusFirst();
  // Sunday's two-hour commitment comes out of the free time.
  db().prepare(`INSERT INTO events (title, start_at, end_at, kind) VALUES ('Shift', '2026-10-11T10:00', '2026-10-11T12:00', 'event')`).run();
  const s = buildSnapshot(SAT);
  assert.equal(s.openTaskCount, 0);
  assert.equal(s.deadlines.find((d) => d.kind === "assessment")?.id, lab.id, "the nearest item is the lab");
  const lead = s.lead!;
  assert.equal(lead.id, project.id, "the project leads");
  assert.equal(lead.weight, 20);
  assert.equal(lead.course, "CCT211");
  assert.equal(lead.plannable, true);
  assert.deepEqual(lead.prep, { planned: false, open: 0, done: 0, waiting: 0, next: null });
  assert.equal(lead.need_min, prepBudget({ kind: "project", weight: 20 }, 3, 60).minutes, "before a plan it needs the prep budget");
  // Sat 15:00–22:00, Sun 09:00–22:00 less 2 h, Mon and Tue 09:00–22:00 (due 23:59): 7 + 11 + 13 + 13 h.
  assert.equal(lead.free_min, (7 + 11 + 13 + 13) * 60);
});

test("value_real-1: the Now block leads with it: weight, due phrase, need against free time, prep status, Plan prep; never Import syllabus or sample data", () => {
  const { project } = syllabusFirst();
  const html = nowBlock(SAT);
  const t = text(html);
  assert.match(html, new RegExp(`data-now-item="${project.id}"`));
  assert.match(t, /Project 1/);
  assert.match(t, /Due on Tuesday at 23:59, 20% of your CCT211 grade\./);
  assert.match(t, /About 17 h 30 min of work\. 46 h free in your working hours before it’s due\./);
  assert.match(t, /No prep plan yet\./);
  assert.match(t, /Plan prep/);
  assert.doesNotMatch(t, /Nothing on your list yet|Import syllabus|Load sample data/);
  assert.match(html, /href="\/university\?panel=course:\d+"/, "the title opens the course");

  // Offline the plan can't be made: Add task leads and Plan prep says why it's off.
  const offline = text(nowBlock(SAT, buildSnapshot(SAT), true));
  assert.match(offline, /Add task\s+Plan prep/);

  // Coming up doesn't repeat it.
  const s = buildSnapshot(SAT);
  const rows = comingUpRows(s, new Set(), SAT, 6, s.lead!.id);
  assert.ok(!rows.some((r) => r.key === `a${project.id}`));
  assert.ok(rows.some((r) => r.title === "Lab 5"));
});

test("value_real-1: a lead's points equal a first prep task's score, and the item leads over a task only by a clear margin", () => {
  const { cct211, project } = syllabusFirst();
  repo.insert<Goal>("goals", { title: "Keep an A- average", area: "education", priority: 1 });
  const points = buildSnapshot(SAT).lead!.points;
  // The task a plan would add first (prep.materializePrep: priority 2 for 15% or more, no deadline).
  const prep = repo.insert<Task>("tasks", { title: "Read the Project 1 brief", course_id: cct211.id, assessment_id: project.id, priority: 2 });
  const scored = scoreTasks({ now: SAT }).find((t) => t.id === prep.id)!;
  assert.equal(scored.score, points, "lib/lead mirrors priority.ts");
  repo.remove("tasks", prep.id);

  // A plain to-do far below it: the item leads, and the task waits in Up next.
  const chore = repo.createTask({ title: "Buy groceries" });
  let s = buildSnapshot(SAT);
  assert.equal(s.next?.id, chore.id);
  assert.ok(s.lead!.points >= s.next!.score + 10);
  assert.match(nowBlock(SAT, s), new RegExp(`data-now-item="${project.id}"`));

  // Something due today and marked critical outranks it: the task leads.
  const urgent = repo.createTask({ title: "Submit the scholarship form", priority: 1, deadline: "2026-10-10T20:00" });
  s = buildSnapshot(SAT);
  assert.equal(s.next?.id, urgent.id);
  assert.match(nowBlock(SAT, s), new RegExp(`data-now-task="${urgent.id}"`));
  assert.equal(showsLead(s, urgent.id, 0), false);
});

test("value_real-1: Worth a look counts the other unplanned items once the Now block shows the lead", () => {
  syllabusFirst();
  const s = buildSnapshot(SAT);
  assert.equal(s.unplannedPrep.length, 4);
  const rows = signals(s, SAT, { content: new Set(), grades: new Set(), lead: true }, () => {}, false);
  const prep = rows.find((r) => r.kind === "unplanned_prep")!;
  assert.equal(prep.title, "3 more items due in the next two weeks have no prep plan.");
  assert.equal(prep.detail, "In 2 courses.");
  assert.deepEqual(prep.actions.map((a) => a.label), ["Open University"]);
});

test("value_real-1: the first run hides Import syllabus once there is dated work, and Load sample data on anything but an empty database", () => {
  wipe();
  // A course from setup, no syllabus yet: Import syllabus is still the step.
  repo.insert<Course>("courses", { code: "CCT203", name: "CCT203" });
  let t = text(nowBlock(SAT));
  assert.match(t, /Import syllabus/);
  assert.doesNotMatch(t, /Load sample data/);
  // Dated work beyond the two weeks: no lead, no Import syllabus.
  const c = repo.list<Course>("courses")[0];
  repo.insert<Assessment>("assessments", { course_id: c.id, kind: "exam", title: "Final", weight: 40, due_at: "2026-12-15" });
  t = text(nowBlock(SAT));
  assert.match(t, /Nothing on your list yet\. Add a task or connect your calendar\./);
  assert.doesNotMatch(t, /Import syllabus|Load sample data/);
});

// ---------- firstrun-1: setup ends with a first task; goals with no tasks get a next step ----------

test("firstrun-1: the wrap-up files the first step as a linked task and each project's next step", () => {
  wipe();
  const text = intakeInstructions();
  assert.match(text, /file the single thing to do first as a task with create_task, linked \(goal_id, and project_id or course_id\), with estimate_min and scheduled_for/);
  assert.match(text, /Set each project's next step with update_project \(next_action\)/);
});

test("firstrun-1: goals with no tasks offer Break into next actions for the top goal, not the empty-system copy", () => {
  wipe();
  repo.insert<Goal>("goals", { title: "Sign 2 paying schools", area: "business", priority: 1 });
  repo.insert<Goal>("goals", { title: "Keep an A- average", area: "education", priority: 2 });
  const t = text(nowBlock(SAT));
  assert.match(t, /Nothing on your list yet\. “Sign 2 paying schools” has no next actions yet\./);
  assert.match(t, /Break into next actions\s+Add task/);
  assert.doesNotMatch(t, /Load sample data/);
});

test("firstrun-1: offline, Add task leads the goals variant and Break into next actions follows it, disabled", () => {
  wipe();
  repo.insert<Goal>("goals", { title: "Sign 2 paying schools", area: "business", priority: 1 });
  const buttons = (html: string) =>
    [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attrs, inner]) => ({
      label: text(inner).trim(),
      primary: /data-now-primary=""/.test(attrs),
      disabled: /\sdisabled=""/.test(attrs),
    }));
  const primaryOf = (html: string) => buttons(html).filter((b) => b.primary);

  const online = nowBlock(SAT);
  assert.deepEqual(primaryOf(online), [{ label: "Break into next actions", primary: true, disabled: false }]);

  const offline = nowBlock(SAT, buildSnapshot(SAT), true);
  assert.match(text(offline), /Add task\s+(C\s+)?Break into next actions/);
  assert.deepEqual(primaryOf(offline).map((b) => [b.label.replace(/\s*C$/, ""), b.disabled]), [["Add task", false]], "an enabled primary");
  const ask = buttons(offline).find((b) => b.label === "Break into next actions")!;
  assert.equal(ask.disabled, true);
  assert.equal(ask.primary, false);
});

// ---------- firstrun-2: what setup files is linked ----------

test("firstrun-2: finishing setup links projects to the one goal their kind serves and courses to the one university project", () => {
  wipe();
  const business = repo.insert<Goal>("goals", { title: "Sign 2 paying schools", area: "business", priority: 1 });
  const education = repo.insert<Goal>("goals", { title: "Keep an A- average", area: "education", priority: 2 });
  const career = repo.insert<Goal>("goals", { title: "Become an AI engineer", area: "career", priority: 3 });
  const zamon = repo.insert<Project>("projects", { name: "ZamonPrep", kind: "startup" });
  const ai = repo.insert<Project>("projects", { name: "AI Engineering", kind: "learning" });
  const youtube = repo.insert<Project>("projects", { name: "YouTube", kind: "content" });
  const uni = repo.insert<Project>("projects", { name: "University", kind: "university" });
  const course = repo.insert<Course>("courses", { code: "CCT203", name: "Designing Information Systems" });
  startIntake();
  const done = updateIntake(["about"], true);
  assert.equal(done.status, "done");
  const goalOf = (id: number) => repo.get<Project>("projects", id)!.goal_id;
  assert.equal(goalOf(zamon.id), business.id);
  assert.equal(goalOf(ai.id), career.id);
  assert.equal(goalOf(uni.id), education.id);
  assert.equal(goalOf(youtube.id), null, "no brand goal: left alone");
  assert.equal(repo.get<Course>("courses", course.id)!.project_id, uni.id);

  // Two goals a startup could serve: nothing is guessed.
  repo.insert<Goal>("goals", { title: "Raise a seed round", area: "business", priority: 2 });
  const second = repo.insert<Project>("projects", { name: "Tutoring marketplace", kind: "startup" });
  assert.deepEqual(linkSetup(), { projects: 0, courses: 0 });
  assert.equal(goalOf(second.id), null);

  const text = intakeInstructions();
  assert.match(text, /right after create_goal call update_project with goal_id for each project filed before it/);
  assert.match(text, /create it once \(kind university, goal_id their education goal\) and pass its id as project_id to create_course/);
});

test("firstrun-2: course work moves the education goal, so finishing it stops the goal being reported neglected", () => {
  wipe();
  const now = new Date(2026, 9, 19, 12, 0);
  const goal = repo.insert<Goal>("goals", { title: "Keep an A- average", area: "education", priority: 1 });
  db().prepare(`UPDATE goals SET created_at = '2026-10-01 09:00:00' WHERE id = ?`).run(goal.id);
  const course = repo.insert<Course>("courses", { code: "CCT203", name: "CCT203" });
  const neglected = () => neglectedGoals(7, now).map((g) => g.id);
  assert.deepEqual(neglected(), [goal.id]);

  // A "#CCT203" capture: course only. With no university project, the one education goal.
  const t = repo.createTask({ title: "Outline the CCT203 essay", course_id: course.id });
  db().prepare(`UPDATE tasks SET status = 'done', completed_at = '2026-10-17 15:00:00' WHERE id = ?`).run(t.id);
  assert.deepEqual(neglected(), [], "course work counts");

  // Through the course's project, when it has one.
  const uni = repo.insert<Project>("projects", { name: "University", kind: "university", goal_id: goal.id });
  repo.update("courses", course.id, { project_id: uni.id });
  repo.insert<Goal>("goals", { title: "Finish the stats minor", area: "education", priority: 3 });
  assert.ok(!neglected().includes(goal.id), "via the course's project, even with two education goals");
});

test("firstrun-2: Goals and the goal Inspector count course work toward the education goal, as Today does", () => {
  wipe();
  const now = new Date(2026, 9, 19, 12, 0);
  const goal = repo.insert<Goal>("goals", { title: "Keep an A- average", area: "education", priority: 1 });
  db().prepare(`UPDATE goals SET created_at = '2026-10-01 09:00:00' WHERE id = ?`).run(goal.id);
  const course = repo.insert<Course>("courses", { code: "CCT203", name: "CCT203" });
  // A "#CCT203" capture finished on the 17th, and a prep step still open: course only, no goal, no project.
  const done = repo.createTask({ title: "Outline the CCT203 essay", course_id: course.id });
  db().prepare(`UPDATE tasks SET status = 'done', completed_at = '2026-10-17 15:00:00' WHERE id = ?`).run(done.id);
  const open = repo.createTask({ title: "Prep: read chapter 4", course_id: course.id });

  // What GoalsPage loads: goals, projects, courses, and goalWorkUrl's tasks (recent work plus each goal's last done).
  const tasksFor = (query: string) => {
    const q = listQuery("tasks", new URLSearchParams(query));
    assert.ok(!("error" in q));
    return repo.list<Task>("tasks", q.where, q.values, "id ASC");
  };
  const stats = (tasks: Task[]) =>
    goalStats(repo.list<Goal>("goals"), repo.list<Project>("projects"), tasks, [], now, repo.list<Course>("courses")).get(goal.id)!;

  const s = stats(tasksFor("done_since=2026-10-11&latest_done=goal"));
  assert.deepEqual(s.open.map((t) => t.id), [open.id]);
  assert.equal(s.doneLast7, 1);
  assert.equal(s.health.label, "On track, 1 done");
  assert.deepEqual(neglectedGoals(7, now), [], "Today agrees");
  // And Review's alignment puts its time there, not under no goal.
  db().prepare(`INSERT INTO activity (kind, summary, task_id, minutes) VALUES ('task_completed', 'Outline the CCT203 essay', ?, 50)`).run(done.id);
  assert.equal(analytics(30).alignment.find((a) => a.id === goal.id)?.minutes, 50);

  // A week on, the done task is older than the page loads: latest_done=goal adds it back, so Goals
  // reads "Stalled, 9 days" (the count Today's Worth a look gives), not "Stalled" with nothing done.
  const later = new Date(2026, 9, 26, 12, 0);
  const recent = tasksFor("done_since=2026-10-18&latest_done=goal");
  assert.ok(recent.some((t) => t.id === done.id), "the education goal's last done task comes back");
  const stale = goalStats(repo.list<Goal>("goals"), [], recent, [], later, repo.list<Course>("courses")).get(goal.id)!;
  assert.equal(stale.lastDoneAt, "2026-10-17 15:00:00");
  assert.equal(neglectedGoals(7, later)[0]?.last_done, stale.lastDoneAt);

  // Two education goals and no university project: the course's work can't be placed, and nothing is guessed.
  const minor = repo.insert<Goal>("goals", { title: "Finish the stats minor", area: "education", priority: 3 });
  assert.equal(openCount(stats(tasksFor("done_since=2026-10-11&latest_done=goal"))), 0);
  assert.ok(!tasksFor("done_since=2026-10-18&latest_done=goal").some((t) => t.id === done.id));
  // Through the course's project, it's that project's goal again.
  const uni = repo.insert<Project>("projects", { name: "University", kind: "university", goal_id: goal.id });
  repo.update("courses", course.id, { project_id: uni.id });
  assert.deepEqual(stats(tasksFor("done_since=2026-10-11&latest_done=goal")).open.map((t) => t.id), [open.id]);
  assert.ok(tasksFor("done_since=2026-10-18&latest_done=goal").some((t) => t.id === done.id));
  assert.equal(stats(tasksFor("done_since=2026-10-11")).health.label, "On track, 1 done");
  const both = goalStats(repo.list<Goal>("goals"), [uni], [open], [], now, repo.list<Course>("courses"));
  assert.deepEqual([openCount(both.get(goal.id)!), openCount(both.get(minor.id)!)], [1, 0], "not the other education goal");

  // The page and the panel load courses for it.
  for (const file of ["src/app/goals/_components/GoalsPage.tsx", "src/app/goals/_components/GoalPanel.tsx"]) {
    const src = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    assert.match(src, /useData<Course\[\]>\("\/api\/data\/courses"\)/, file);
    assert.match(src, /goalStats\([^)]*courses(\.data)?\)/, file);
  }
});

// ---------- firstrun-6: Run setup again re-interviews ----------

test("firstrun-6: a re-run checks each topic against what's on file, and its opening turn neither finishes nor covers anything", () => {
  wipe();
  startIntake();
  updateIntake(["about", "priorities", "commitments", "week", "energy", "pitfalls", "coaching"], true);
  assert.equal(getIntake().status, "done");

  // Run setup again.
  db().prepare(`DELETE FROM chat_messages`).run();
  const again = startIntake();
  assert.equal(again.rerun, true);
  assert.deepEqual(again.covered, []);
  const text = intakeInstructions();
  assert.match(text, /RE-RUN: .*restate in one line what's on file .*Mark a topic covered only after they confirm or correct it/);
  assert.doesNotMatch(text, /Skip anything the context already answers/);

  // The opening turn: its only message is the start ask.
  repo.addChatMessage("user", "Start the setup interview.");
  const opening = updateIntake(["about", "priorities", "commitments", "week", "energy", "pitfalls", "coaching"], true);
  assert.equal(opening.status, "active", "never finished on the turn that started it");
  assert.deepEqual(opening.covered, []);
  assert.match(opening.note ?? "", /Not marked covered.*Not finished/);

  // Once they answer, a confirmed topic counts and the interview can finish.
  repo.addChatMessage("user", "Still at UTM, but I dropped CCT260.");
  assert.deepEqual(updateIntake(["about"]).covered, ["about"]);
  assert.equal(updateIntake([], true).status, "done");
});

test("firstrun-6: a first run's opening turn may cover what the context answers, but never finishes", () => {
  wipe();
  // What the context answers is what was on file when it started (final re-verification: a course here).
  repo.insert<Course>("courses", { code: "CCT211", name: "CCT211" });
  const s = startIntake();
  assert.equal(s.rerun, false);
  repo.addChatMessage("user", "Start the setup interview.");
  const r = updateIntake(["commitments", "week"], true);
  assert.equal(r.status, "active");
  assert.deepEqual(r.covered, ["commitments"], "default hours answer nothing");
});

// ---------- firstrun-9, value_real-13: the redirect happens once, and dated work counts ----------

test("firstrun-9, value_real-13: Today redirects a fresh system once; imported syllabi count as set up; setup is offered on Today instead", () => {
  wipe();
  assert.equal(needsIntake(), true);
  markIntakePrompted();
  assert.equal(needsIntake(), false, "once");

  wipe();
  const c = repo.insert<Course>("courses", { code: "CCT211", name: "CCT211" });
  assert.equal(needsIntake(), true, "a course alone is not set up");
  repo.insert<Assessment>("assessments", { course_id: c.id, kind: "project", title: "Project 1", weight: 20, due_at: "2026-10-13T23:59" });
  assert.equal(needsIntake(), false, "dated work is: Today opens on it");

  // Today offers the interview instead, and the way back to one left unfinished.
  const fresh = signals(buildSnapshot(SAT), SAT, { content: new Set(), grades: new Set(), lead: false }, () => {}, false);
  assert.equal(fresh[0].kind, "setup");
  assert.deepEqual(fresh[0].actions.map((a) => a.label), ["Start setup"]);
  startIntake();
  updateIntake(["about", "priorities"]);
  const half = signals(buildSnapshot(SAT), SAT, { content: new Set(), grades: new Set(), lead: false }, () => {}, false)[0];
  assert.equal(half.title, "Setup isn't finished.");
  assert.equal(half.detail, `2 of ${INTAKE_TOPICS.length} topics covered.`);
  assert.deepEqual(half.actions.map((a) => a.label), ["Continue setup"]);

  const page = fs.readFileSync(path.join(__dirname, "../src/app/page.tsx"), "utf8");
  assert.match(page, /if \(needsIntake\(\)\) \{\s*markIntakePrompted\(\);\s*redirect\("\/welcome"\);/);
});

// ---------- firstrun-12: a name, and defaults that say they're defaults ----------

test("firstrun-12: the interview asks for a name when there is none; What it knows labels defaults as defaults", () => {
  wipe();
  assert.match(INTAKE_TOPICS[0].hint, /^Your name/);
  assert.match(intakeInstructions(), /Their name isn't on file: About you starts by asking what to call them; save it with update_profile/);
  assert.match(intakeInstructions(), /"about" summary in the second person/);
  saveProfile({ name: "Najmiddin" });
  assert.doesNotMatch(intakeInstructions(), /Their name isn't on file/);

  const show = (covered: string[], profile = DEFAULT_PROFILE) =>
    text(renderToStaticMarkup(createElement(ProfileHours, { profile, defaults: DEFAULT_PROFILE, covered })));
  assert.equal(show([]).trim(), "Defaults until it asks: works 09:00–22:00, deep work in the morning, 60 min sessions.");
  assert.equal(show(["week", "energy"]).trim(), "Works 09:00–22:00. Deep work in the morning, 60 min sessions.");
  assert.equal(show([], { ...DEFAULT_PROFILE, deep_work: "evening" }).trim(), "Deep work in the evening, 60 min sessions. Defaults until it asks: works 09:00–22:00.");
  assert.equal(getProfile().name, "Najmiddin");
});

test("client code this cluster touched imports only types from server modules (lib/profile pulls SQLite into the bundle)", () => {
  const server = /^import (?!type )[^;]*from "@\/lib\/(?:profile|lead|db|repo|snapshot|onboarding|prep|seed)";/m;
  for (const file of [
    "src/app/welcome/_components/WelcomeView.tsx",
    "src/components/today/NowBlock.tsx",
    "src/components/today/TodayKit.tsx",
    "src/components/today/RankingPopover.tsx",
    "src/components/today/actions.tsx",
    "src/app/_components/Today.tsx",
    "src/app/_components/WorthALook.tsx",
    "src/app/_components/ComingUp.tsx",
  ]) {
    const src = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    assert.match(src, /^"use client";/, file);
    assert.doesNotMatch(src, server, file);
  }
});

// ---------- firstrun-13: Last 7 days counts planned prep ----------

test("firstrun-13: tasks a prep plan adds count as added, on Today and on Review", () => {
  wipe();
  repo.createTask({ title: "Essay outline" });
  for (let i = 0; i < 5; i++) repo.logActivity({ kind: "prep_scheduled", summary: `Prep step ${i + 1}` });
  assert.equal(weeklyStats(7).created, 6);
  assert.equal(analytics(7).totals.created, 6);
});

// ---------- value_real-18: phone order ----------

test("value_real-18: in one column the hard dates come before an empty Habits", () => {
  assert.deepEqual(sectionOrder({ upNext: true, habits: true }), {
    upNext: "order-2",
    habits: "order-3",
    worth: "order-4",
    coming: "order-5",
    last7: "order-6",
  });
  const syllabus = sectionOrder({ upNext: false, habits: false });
  assert.deepEqual(syllabus, { upNext: "order-2", coming: "order-3", worth: "order-4", habits: "order-5", last7: "order-6" });
  assert.equal(sectionOrder({ upNext: true, habits: false }).habits, "order-5", "after Coming up");
});

// ---------- design_ux-8: the weekend item ----------

test("design_ux-8: on the weekend Not today's menu offers next weekend, never tomorrow again", () => {
  assert.deepEqual(weekendDefer(new Date(2026, 9, 7)), { label: "This weekend", days: 3 }, "Wednesday: Saturday");
  assert.deepEqual(weekendDefer(new Date(2026, 9, 9)), { label: "This weekend", days: 1 }, "Friday: tomorrow is Saturday");
  assert.deepEqual(weekendDefer(new Date(2026, 9, 10)), { label: "Next weekend", days: 7 }, "Saturday: the next Saturday");
  assert.deepEqual(weekendDefer(new Date(2026, 9, 11)), { label: "Next weekend", days: 6 }, "Sunday: the next Saturday");
});

// ---------- design_ux-10: links inside sentences are underlined ----------

test("design_ux-10: /welcome's inline links carry an underline at rest", () => {
  const src = fs.readFileSync(path.join(__dirname, "../src/app/welcome/_components/WelcomeView.tsx"), "utf8");
  assert.doesNotMatch(src, /underline-offset-2 hover:underline/);
  assert.equal(src.match(/text-fg underline underline-offset-2/g)?.length, 2, "the Memory link and the Settings link");
});

// ---------- wave-1 handoff: the Ranking popover's optimistic reset time ----------

test("RankingPopover: a free time set with no window left resets when the server will say, not 'tomorrow'", () => {
  const hours = { workday_start: "09:00", workday_end: "22:00" };
  assert.equal(expiryOf("2026-10-10T16:00", hours, SAT), "2026-10-10T16:00", "the window's end");
  assert.equal(expiryOf(null, hours, new Date(2026, 9, 10, 21, 55)), "2026-10-10T22:00", "the workday's end");
  assert.equal(expiryOf(null, hours, new Date(2026, 9, 10, 23, 30)), "2026-10-11T04:00", "after it, the rollover");
  assert.equal(expiryOf(null, undefined, SAT), null);
});

// ---------- ai_quality-13: Why this one? explains ----------

test("ai_quality-13: Why this one? runs in an explain mode that explains the engine's pick", () => {
  const note = MODE_INSTRUCTIONS.explain;
  assert.match(note, /why the priority engine put this task first/);
  assert.match(note, /from that task's score and reasons/);
  assert.doesNotMatch(note, /Give one recommendation/);
  const src = fs.readFileSync(path.join(__dirname, "../src/components/today/NowBlock.tsx"), "utf8");
  assert.match(src, /label: "Why this one\?",\s*message: [^\n]+,\s*mode: "explain"/);
});

// ---------- performance-7: bounded snapshot lists ----------

test("performance-7: the snapshot carries two weeks of content without scripts, this term's courses, and a month of past items", () => {
  wipe();
  const add = (title: string, day: string) =>
    db().prepare(`INSERT INTO content_items (title, status, publish_date, script) VALUES (?, 'scripting', ?, ?)`).run(title, day, "x".repeat(5000));
  add("Way back", "2026-09-01");
  add("Last week", "2026-10-05");
  add("Next week", "2026-10-15");
  add("Next month", "2026-11-20");
  const old = repo.insert<Course>("courses", { code: "MAT101", name: "Calculus" });
  db().prepare(`UPDATE courses SET created_at = '2025-09-01 00:00:00' WHERE id = ?`).run(old.id);
  repo.insert<Assessment>("assessments", { course_id: old.id, kind: "exam", title: "Final", weight: 40, due_at: "2025-12-15" });
  const now = repo.insert<Course>("courses", { code: "CCT211", name: "UI Programming" });
  repo.insert<Assessment>("assessments", { course_id: now.id, kind: "assignment", title: "Lab 1", weight: 2, due_at: "2026-08-20" });
  repo.insert<Assessment>("assessments", { course_id: now.id, kind: "assignment", title: "Lab 4", weight: 2, due_at: "2026-10-01" });

  const s = buildSnapshot(SAT);
  assert.deepEqual(s.content.upcoming.map((c) => c.title), ["Last week", "Next week"]);
  assert.ok(s.content.upcoming.every((c) => !("script" in c)));
  assert.deepEqual(s.content.counts, [{ status: "scripting", n: 4 }], "the counts still cover everything");
  assert.deepEqual(s.grades.map((g) => g.course.code), ["CCT211"]);
  assert.deepEqual(s.deadlines.map((d) => d.title), ["Assignment: Lab 4"]);
  assert.equal(s.setup.courses, 2);
});

test("performance-7: the assistant context lists the top 10 active goals and projects by priority, and counts the rest", () => {
  wipe();
  for (let i = 1; i <= 12; i++) repo.insert<Goal>("goals", { title: `Goal ${i}`, area: "personal", priority: i <= 2 ? 1 : 3 });
  repo.insert<Goal>("goals", { title: "Goal paused", area: "personal", priority: 1, status: "paused" });
  for (let i = 1; i <= 13; i++) repo.insert<Project>("projects", { name: `Project ${i}`, kind: "personal", priority: 14 - i <= 3 ? 1 : 3 });

  const ctx = buildContext("hi");
  const section = (title: string) => ctx.split(`## ${title}\n`)[1]?.split("\n\n")[0] ?? "";
  const goals = section("Active goals").split("\n");
  assert.equal(goals.filter((l) => l.startsWith("- [g")).length, CONTEXT_LIST);
  assert.equal(goals.at(-1), "2 more (get_goals)");
  assert.match(goals[0], /Goal 1 /);
  assert.ok(!goals.some((l) => / Goal 1[12] /.test(l)), "the lowest priority ones are counted, not listed");
  assert.doesNotMatch(ctx, /Goal paused/);

  const projects = section("Active projects").split("\n");
  assert.equal(projects.filter((l) => l.startsWith("- [p")).length, CONTEXT_LIST);
  assert.equal(projects.at(-1), "3 more (get_projects)");
  assert.match(projects.slice(0, 3).join("\n"), /Project 11[\s\S]*Project 12[\s\S]*Project 13/, "P1 first");

  // At or under the cap, no count line.
  db().prepare(`DELETE FROM goals WHERE title IN ('Goal 11', 'Goal 12')`).run();
  assert.doesNotMatch(buildContext("hi"), /more \(get_goals\)/);
});

// ---------- the day model's free time ----------

test("lead: free time before an item skips the night and stops when a dated sitting's day starts", () => {
  const hours = { workday_start: "09:00", workday_end: "22:00" };
  // From 21:00 Saturday to Monday's start: an hour Saturday, all of Sunday.
  assert.equal(freeMinutesUntil([], new Date(2026, 9, 10, 21, 0), new Date(2026, 9, 12), hours), 60 + 13 * 60);
  // After the workday nothing is free until the next one.
  assert.equal(freeMinutesUntil([], new Date(2026, 9, 10, 23, 0), new Date(2026, 9, 11, 10, 0), hours), 60);
  // A date-only midterm Friday: no time counted on Friday itself.
  syllabusFirst();
  db().prepare(`DELETE FROM assessments WHERE title != 'Mid-term'`).run();
  const lead = buildSnapshot(new Date(2026, 9, 15, 20, 0)).lead!;
  assert.equal(lead.title, "Mid-term");
  assert.equal(lead.free_min, 120, "Thursday 20:00–22:00 only");
});
