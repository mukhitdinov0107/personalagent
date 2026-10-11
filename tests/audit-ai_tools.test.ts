import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { approvalAction, inputRows, toReceipt, traceStep } from "../src/components/assistant/humanize";
import { capToolResult, executeTool, executeToolAsync, localStamp, runApproved, TOOLS, toolDefinitions, toolDefinitionsFor, undoApproved } from "../src/lib/ai/tools";
import { anthropic } from "../src/lib/ai/model";
import { db } from "../src/lib/db";
import { shiftDay } from "../src/lib/day";
import { habitDay } from "../src/lib/habits";
import { getProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { addDays, isoDate } from "../src/lib/time";
import type { Course, Memory, PendingAction, Task } from "../src/lib/types";
import { secondPerson } from "../src/lib/voice";

// The Oct 10 audit, assistant tools: what the model reads (budget, timestamps), what it can write
// (clearing fields, plans, break-downs, dates), what the user sees (receipts, approvals, provenance).

const day = (n: number) => isoDate(addDays(new Date(), n));
const run = (tool: string, input: unknown) => executeTool(tool, input);
const result = <T = Record<string, unknown>>(tool: string, input: unknown) => run(tool, input).result as T;
const task = (id: number) => repo.get<Task>("tasks", id)!;
const newTask = (fields: Record<string, unknown>) => repo.createTask({ title: "Task", ...fields });

function course(code: string, notes: string): Course {
  const c = repo.insert<Course>("courses", { code, name: `${code} course`, notes, target_grade: 80 });
  for (let i = 0; i < 9; i++)
    repo.insert("assessments", { course_id: c.id, kind: "assignment", title: `${code} lab ${i + 1}`, due_at: day(10 + i), weight: 5, notes: `Lab ${i + 1}: ${"details ".repeat(30)}` });
  return c;
}

// ---------- ai_quality-1, performance-1: get_courses and the output budget ----------

test("get_courses: five syllabus-sized courses fit, with no notes sent twice; one course comes with its notes", () => {
  const syllabus = (code: string) => `${code} syllabus. ${"Week 3: Chapter 4, readings and policy text. ".repeat(110)}Late work: -10% per day.`;
  const ids = ["CCT203", "CCT211", "CCT219", "CCT224", "CCT260"].map((code) => course(code, syllabus(code)).id);

  const all = run("get_courses", {});
  const text = JSON.stringify(all.result);
  const list = all.result as Record<string, unknown>[];
  assert.ok(list.length >= 5);
  assert.ok(text.length < 20000, `all courses fit the budget (${text.length} chars)`);
  assert.equal(capToolResult(all.result), text, "nothing is cut");
  for (const c of list) {
    assert.equal("course" in (c.grade as object), false, "grade carries numbers only, not the course row again");
    assert.equal("notes" in c, false, "notes stay out of the list");
    if (ids.includes(c.id as number)) assert.ok((c.notes_chars as number) > 4000, "the list says how long each course's notes are");
  }
  assert.ok(text.includes("CCT260"), "the last course by name reaches the model");

  const one = result<Record<string, unknown>[]>("get_courses", { course_id: `c${ids[4]}` });
  assert.equal(one.length, 1);
  assert.match(String(one[0].notes), /Late work: -10% per day/, "one course comes with its syllabus notes");
  assert.ok((one[0].assessments as Record<string, unknown>[]).every((a) => typeof a.notes === "string"), "and its assessments' notes");
  const lean = result<Record<string, unknown>[]>("get_courses", { course_id: ids[4], include_notes: false });
  assert.equal("notes" in lean[0], false);
  assert.deepEqual(result("get_courses", { course_id: 999999 }), { error: "course not found" });
  const needed = result("grade_needed", { course_id: ids[0], target: 85 });
  assert.equal("notes" in needed, false, "grade_needed no longer sends the whole course either");
  assert.equal(needed.course, "CCT203");
});

test("get_assessments: across courses, in a date range, cut with a marker when there are more", () => {
  const rows = result<Record<string, unknown>[]>("get_assessments", { from: day(10), to: day(12), limit: 3 });
  assert.equal(rows.length, 4, "3 rows and the marker");
  assert.equal(rows[3].truncated, true);
  assert.ok((rows[3].omitted as number) > 0);
  assert.ok(rows.slice(0, 3).every((a) => typeof a.course === "string" && String(a.due_at) >= day(10) && String(a.due_at) < day(12)));
});

test("capToolResult: cuts lists at element boundaries with an explicit marker, always valid JSON", () => {
  const rows = Array.from({ length: 400 }, (_, i) => ({ id: i, title: `Row ${i}`, body: "x".repeat(80) }));
  const cut = JSON.parse(capToolResult(rows, 5000)) as Record<string, unknown>[];
  assert.ok(JSON.stringify(cut).length <= 5000);
  const marker = cut[cut.length - 1];
  assert.equal(marker.truncated, true);
  assert.equal((marker.omitted as number) + cut.length - 1, 400, "every row is either sent or counted");
  assert.match(String(marker.hint), /Narrow/);
  assert.deepEqual(cut[0], rows[0], "rows are whole");

  // An object: its longest list is cut, and ends with the marker.
  const obj = { project: { name: "ZamonPrep" }, tasks: rows, metrics: [{ name: "users", latest: 10 }] };
  const o = JSON.parse(capToolResult(obj, 6000)) as { project: unknown; tasks: Record<string, unknown>[]; metrics: unknown[] };
  assert.ok(JSON.stringify(o).length <= 6000);
  assert.deepEqual(o.project, { name: "ZamonPrep" });
  assert.equal(o.metrics.length, 1);
  const tasksMarker = o.tasks[o.tasks.length - 1];
  assert.equal(tasksMarker.truncated, true);
  assert.equal((tasksMarker.omitted as number) + o.tasks.length - 1, 400);

  // A list nested deeper is found and cut the same way, keeping the tool's own hint.
  const nested = { data: { rows: [...rows, { truncated: true, omitted: 5, hint: "Filter by status." }] } };
  const n = JSON.parse(capToolResult(nested, 4000)) as { data: { rows: Record<string, unknown>[] } };
  const nestedMarker = n.data.rows[n.data.rows.length - 1];
  assert.equal((nestedMarker.omitted as number) + n.data.rows.length - 1, 405, "rows the tool had already left out are still counted");
  assert.equal(nestedMarker.hint, "Filter by status.");

  // Small results pass through untouched.
  assert.equal(capToolResult({ ok: true }), '{"ok":true}');
  assert.equal(capToolResult(undefined), "null");
});

test("capToolResult: a text too long on its own keeps its start and says how much is left; nothing is sent empty", () => {
  // One course with long notes, read by id: the lists stay whole, the notes are shortened.
  const one = [{ id: 7, code: "BIG101", notes: `Week 1: intro. ${"Readings and policy text. ".repeat(1200)}Late policy: 5% per day.`, assessments: [{ title: "Midterm" }, { title: "Final" }] }];
  const sent = capToolResult(one, 20000);
  assert.ok(sent.length <= 20000, `${sent.length} chars`);
  const parsed = JSON.parse(sent) as { notes: string; assessments: unknown[] }[];
  assert.equal(parsed.length, 1, "the one element is sent, not replaced by a marker");
  assert.match(parsed[0].notes, /^Week 1: intro\./);
  assert.match(parsed[0].notes, /… \[[\d,]+ more characters not shown\]$/);
  assert.equal(parsed[0].assessments.length, 2);

  // Two big elements: the first stays (shortened), the second is counted.
  const two = JSON.parse(capToolResult([{ script: "a".repeat(30000) }, { script: "b".repeat(30000) }], 20000)) as Record<string, unknown>[];
  assert.equal(two.length, 2);
  assert.match(String(two[0].script), /^a+… \[/);
  assert.equal(two[1].omitted, 1);

  // An object whose bulk is one text keeps its small lists.
  const project = JSON.parse(capToolResult({ project: { notes: "x".repeat(30000) }, tasks: [1, 2, 3] }, 20000)) as { project: { notes: string }; tasks: number[] };
  assert.deepEqual(project.tasks, [1, 2, 3]);
  assert.match(project.project.notes, /more characters not shown/);

  // Text with characters JSON escapes still fits, and the last resort stays under the limit too.
  const quoted = capToolResult({ notes: '"quoted"\n'.repeat(5000) }, 3000);
  assert.ok(quoted.length <= 3000, `${quoted.length} chars`);
  const many = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`k${i}`, `"v${i}"\n`]));
  const fallback = capToolResult(many, 20000);
  assert.ok(fallback.length <= 20000, `${fallback.length} chars`);
  assert.equal((JSON.parse(fallback) as { truncated: boolean }).truncated, true);
});

test("get_courses and get_content page through a long text, so the model can read all of it", () => {
  const notes = `Week 1: intro. ${"Readings and policy text. ".repeat(700)}Late policy: 5% per day.`; // two pages
  const c = repo.insert<Course>("courses", { code: "LONG101", name: "Long notes", notes });
  const first = result<Record<string, unknown>[]>("get_courses", { course_id: c.id })[0];
  assert.equal(String(first.notes).length, 12000);
  assert.match(String(first.notes_rest), new RegExp(`Characters 0-12000 of ${notes.length}\\. Call get_courses with course_id ${c.id} and notes_from: 12000 for the rest\\.`));
  const rest = result<Record<string, unknown>[]>("get_courses", { course_id: c.id, notes_from: 12000 })[0];
  assert.match(String(rest.notes), /Late policy: 5% per day\.$/);
  assert.equal("notes_rest" in rest, false);
  assert.ok(capToolResult([first]).length <= 20000);

  const item = repo.insert<{ id: number }>("content_items", { title: "Long-form video", script: `${"Scene: the narrator walks in. ".repeat(600)}The end.` });
  const page = result<Record<string, unknown>[]>("get_content", { id: item.id })[0];
  assert.equal(String(page.script).length, 12000);
  assert.match(String(page.script_rest), /Call get_content with id \d+ and script_from: 12000/);
  const end = result<Record<string, unknown>[]>("get_content", { id: item.id, script_from: 12000 })[0];
  assert.match(String(end.script), /The end\.$/);
});

test("get_tasks: SQL limit with a marker, compact rows, details on request; the trace counts the whole list", () => {
  for (let i = 0; i < 12; i++) newTask({ title: `Budget task ${i}`, description: "long description ".repeat(20), ai_notes: "note" });
  const rows = result<Record<string, unknown>[]>("get_tasks", { query: "Budget task", limit: 5 });
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[5], { truncated: true, omitted: 7, hint: "Narrow with project_id, course_id, query or status, or raise limit." });
  assert.equal("description" in rows[0], false, "no descriptions in a list");
  assert.equal("deadline" in rows[0], false, "empty fields are left out");
  const detailed = result<Record<string, unknown>[]>("get_tasks", { ids: [rows[0].id] });
  assert.match(String(detailed[0].description), /long description/);
  assert.equal(traceStep({ tool: "get_tasks", result: rows }).past, "Read 12 tasks");
});

// ---------- ai_quality-6: timestamps ----------

test("timestamps in results are local time with the UTC offset; since means the local day", () => {
  const stamp = localStamp("2026-10-10 07:17:53");
  const d = new Date("2026-10-10T07:17:53Z");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, "0");
  const mm = String(Math.abs(off) % 60).padStart(2, "0");
  assert.equal(stamp, `${isoDate(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}${sign}${hh}:${mm}`);
  assert.equal(localStamp("2026-10-10T07:17:53.123Z"), stamp);

  const t = newTask({ title: "Stamped task" });
  const created = result<Record<string, unknown>[]>("get_tasks", { ids: [t.id] })[0];
  assert.match(String(created.created_at), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  assert.equal(created.deadline, undefined);
  const due = newTask({ title: "Local deadline", deadline: "2026-10-15T16:00" });
  assert.equal(result<Record<string, unknown>[]>("get_tasks", { ids: [due.id] })[0].deadline, "2026-10-15T16:00", "local values are left alone");

  const activity = result<Record<string, unknown>[]>("get_recent_activity", { since: isoDate(), kind: "task_created" });
  assert.ok(activity.some((a) => a.summary === "Stamped task"));
  assert.ok(activity.every((a) => /[+-]\d{2}:\d{2}$/.test(String(a.at))));
  const tomorrow = result<unknown[]>("get_recent_activity", { since: day(1) });
  assert.deepEqual(tomorrow, [], "nothing happened tomorrow yet");
});

// ---------- ai_quality-12: dates and times ----------

test("date and time inputs are validated; harmless variants are tidied", () => {
  assert.equal(run("create_task", { title: "Bad date", deadline: "Friday" }).ok, false);
  assert.equal(run("create_task", { title: "No Feb 30", deadline: "2026-02-30" }).ok, false);
  const tidy = result<Task>("create_task", { title: "Tidy", deadline: "2026-10-12 14:00:00", scheduled_for: "2026-10-11" });
  assert.equal(tidy.deadline, "2026-10-12T14:00");
  assert.equal(run("get_calendar", { from: "next week", to: day(7) }).ok, false);
  assert.equal(run("log_habit", { habit_id: 1, date: "today" }).ok, false);
  assert.equal(run("save_daily_plan", { date: day(3), blocks: [{ start: "9am", end: "10:00", title: "Read" }] }).ok, false);
  const nine = result<{ blocks: { start: string }[] }>("save_daily_plan", { date: day(4), blocks: [{ start: "9:00", end: "10:00", title: "Read" }] });
  assert.equal(nine.blocks[0].start, "09:00", "a single-digit hour is padded, so blocks sort as strings");
  assert.deepEqual(result("save_daily_plan", { date: day(4), blocks: [{ start: "11:00", end: "10:00", title: "Backwards" }] }), {
    error: 'block "Backwards" ends at 10:00, not after its start 11:00',
  });
  assert.equal(run("create_study_plan", { sessions: [{ date: "Monday", title: "Study", estimate_min: 30 }] }).ok, false);
});

// ---------- gapfill-3: clearing fields, break it down ----------

test("update_task can clear any field the model needs to clear", () => {
  const c = repo.insert<Course>("courses", { name: "Clearable course", code: "CLR101" });
  const dep = newTask({ title: "Prerequisite" });
  const t = newTask({ title: "Clear me", deadline: day(5), scheduled_for: day(2), course_id: c.id, depends_on: dep.id, recurrence: "weekly", estimate_min: 60 });
  const out = run("update_task", { id: t.id, deadline: null, scheduled_for: null, course_id: null, depends_on: null, recurrence: null, estimate_min: null });
  assert.equal(out.ok, true, JSON.stringify(out.result));
  const after = task(t.id);
  assert.equal(after.deadline, null);
  assert.equal(after.scheduled_for, null);
  assert.equal(after.course_id, null);
  assert.equal(after.depends_on, null);
  assert.equal(after.recurrence, null);
  assert.equal(after.estimate_min, null);
  assert.equal(after.reschedule_count, 0, "clearing a date is not a deferral");
  // Waiting on itself or on a task that waits on it is refused.
  assert.deepEqual(result("update_task", { id: t.id, depends_on: t.id }), { error: "a task can't wait on itself" });
  run("update_task", { id: dep.id, depends_on: t.id });
  assert.deepEqual(result("update_task", { id: t.id, depends_on: dep.id }), { error: "that would make the two tasks wait on each other" });
  // Clearing works on the other update tools too.
  const g = repo.insert<{ id: number }>("goals", { title: "Clear target", area: "personal", target_date: day(30) });
  run("update_goal", { id: g.id, target_date: null });
  assert.equal(repo.get<{ target_date: string | null }>("goals", g.id)!.target_date, null);
});

test("break_down_task: steps take the original's links, the first step is free, the original is closed", () => {
  const c = repo.insert<Course>("courses", { name: "Data structures", code: "CSC263" });
  const a = repo.insert<{ id: number }>("assessments", { course_id: c.id, kind: "assignment", title: "A2", due_at: day(9) });
  const original = newTask({ title: "CSC A2: implement hash table", course_id: c.id, assessment_id: a.id, deadline: day(9), estimate_min: 120, priority: 2 });
  const waiting = newTask({ title: "Submit A2", depends_on: original.id });
  repo.savePlan(isoDate(), [{ start: "15:00", end: "17:00", title: original.title, kind: "task", task_id: original.id }]);

  const out = run("break_down_task", {
    id: original.id,
    steps: [
      { title: "Read the A2 handout", estimate_min: 20, depends_on: original.id },
      { title: "Write the probing function", estimate_min: 45 },
      { title: "Test resizing", estimate_min: 40 },
    ],
  });
  assert.equal(out.ok, true, JSON.stringify(out.result));
  const r = out.result as { original: { status: string }; steps: { id: number }[] };
  const steps = r.steps.map((s) => task(s.id));
  assert.equal(steps.length, 3);
  for (const s of steps) {
    assert.equal(s.course_id, c.id);
    assert.equal(s.assessment_id, a.id);
    assert.equal(s.deadline, day(9));
    assert.equal(s.created_by, "assistant");
  }
  assert.equal(steps[0].depends_on, null, "a step never waits on the task it replaces");
  assert.equal(task(original.id).status, "cancelled");
  assert.equal(task(waiting.id).depends_on, steps[2].id, "what waited on the original waits on the last step");
  assert.equal(repo.getPlan(isoDate())!.blocks[0].task_id, steps[0].id, "today's block moves to the first step");
  assert.equal(out.summary, 'Split "CSC A2: implement hash table" into 3 steps; the original is cancelled');

  // A repeating task is kept as a parent by default, so its next occurrence still comes.
  const weekly = newTask({ title: "Weekly review", recurrence: "weekly" });
  const kept = result<{ original: { status: string; depends_on: number }; steps: { id: number }[] }>("break_down_task", {
    id: weekly.id,
    steps: [{ title: "Clear the inbox" }, { title: "Plan next week" }],
    sequential: true,
  });
  assert.equal(kept.original.status, "todo");
  assert.equal(task(weekly.id).depends_on, kept.steps[1].id);
  assert.equal(task(kept.steps[1].id).depends_on, kept.steps[0].id, "sequential steps wait on the one before");
  assert.deepEqual(result("break_down_task", { id: original.id, steps: [{ title: "Again" }] }), { error: "the task is already cancelled" });
});

// ---------- ai_quality-7, today_tasks-7: plans ----------

test("save_daily_plan merges by time range, get_plan reads any day with kinds and task links", () => {
  const date = day(1);
  const essay = newTask({ title: "Essay outline for CCT224" });
  const pygame = newTask({ title: "Pygame sprint" });
  run("save_daily_plan", {
    date,
    mode: "replace",
    summary: "Essay first.",
    blocks: [
      { start: "09:00", end: "10:30", title: "Essay outline for CCT224", kind: "task", task_id: essay.id },
      { start: "13:00", end: "14:00", title: "Essay group call", kind: "event" },
      { start: "17:00", end: "18:00", title: "Pygame sprint", kind: "task", task_id: pygame.id },
      { start: "22:00", end: "22:15", title: "Plan Monday before bed", kind: "free" },
    ],
  });

  // "Add a 45-minute workout at 17:00 to tomorrow's plan": one block in, the rest of the day stays.
  const out = run("save_daily_plan", { date, blocks: [{ start: "17:00", end: "17:45", title: "Workout", kind: "gym" }] });
  const r = out.result as { mode: string; kept: number; replaced: string[]; tasks_left_unplanned: { task_id: number }[]; summary: string; blocks: unknown[] };
  assert.equal(r.mode, "merge");
  assert.equal(r.kept, 3);
  assert.deepEqual(r.replaced, ["17:00-18:00 Pygame sprint"]);
  assert.deepEqual(r.tasks_left_unplanned.map((b) => b.task_id), [pygame.id], "a task that lost its block is named");
  assert.equal(r.summary, "Essay first.", "the day's summary stays");
  assert.equal(out.summary, `Saved plan for ${date}: 1 block added, 3 kept, 1 replaced, 1 task left without a block`);

  const plan = result<{ blocks: Record<string, unknown>[] }>("get_plan", { date });
  assert.deepEqual(
    plan.blocks.map((b) => `${b.start} ${b.title} ${b.kind ?? ""} ${b.task_id ?? ""}`.trim()),
    [`09:00 Essay outline for CCT224 task ${essay.id}`, "13:00 Essay group call event", "17:00 Workout gym", "22:00 Plan Monday before bed free"],
  );
  assert.match(String(plan.blocks[0].task), /Essay outline for CCT224 \(todo\)/);
  assert.deepEqual(result("get_plan", { date: day(20) }), { date: day(20), blocks: [], note: "No plan saved for this day." });
  assert.equal(traceStep({ tool: "get_plan", result: plan }).past, "Read the plan for tomorrow");

  // Clearing a range needs both ends.
  assert.deepEqual(result("save_daily_plan", { date, blocks: [] }), { error: "send blocks, or from and to to clear that range" });
  const cleared = result<{ blocks: unknown[] }>("save_daily_plan", { date, blocks: [], from: "12:00", to: "23:59" });
  assert.equal(cleared.blocks.length, 1);
});

test("save_daily_plan merge keeps a slot held for a task moved off today, so Undo still returns it", () => {
  const today = day(0);
  const essay = newTask({ title: "Held essay", scheduled_for: today });
  const draft = newTask({ title: "Held draft", scheduled_for: today });
  run("save_daily_plan", {
    date: today,
    mode: "replace",
    blocks: [
      { start: "10:00", end: "11:00", title: "Held essay", kind: "task", task_id: essay.id },
      { start: "12:00", end: "13:00", title: "Lunch", kind: "meal" },
      { start: "17:00", end: "18:00", title: "Held draft", kind: "task", task_id: draft.id },
    ],
  });
  // "Not today" on both: their blocks leave the plan and are held aside.
  repo.updateTask(essay.id, { scheduled_for: day(1) });
  repo.updateTask(draft.id, { scheduled_for: day(1) });
  const held = () => JSON.parse((db().prepare(`SELECT held_blocks FROM plans WHERE date = ?`).get(today) as { held_blocks: string | null }).held_blocks ?? "{}") as Record<string, unknown>;
  assert.deepEqual(Object.keys(held()).sort(), [String(essay.id), String(draft.id)].sort());

  // The assistant adds a workout at 17:00: the essay's slot (outside that range) stays held; the
  // draft's slot was re-planned, so it goes.
  run("save_daily_plan", { date: today, blocks: [{ start: "17:00", end: "17:45", title: "Workout", kind: "gym" }] });
  assert.deepEqual(Object.keys(held()), [String(essay.id)]);

  // Undo the move: the essay is back in its slot.
  repo.updateTask(essay.id, { scheduled_for: today });
  assert.deepEqual(repo.getPlan(today)!.blocks.map((b) => b.title), ["Held essay", "Lunch", "Workout"]);
  // A whole-day replace still starts clean.
  repo.updateTask(essay.id, { scheduled_for: day(1) });
  run("save_daily_plan", { date: today, mode: "replace", blocks: [{ start: "09:00", end: "10:00", title: "Fresh start", kind: "free" }] });
  assert.deepEqual(held(), {});
});

test("save_daily_plan links an unlinked task block by title, or by the course it names", () => {
  const date = day(2);
  const c = repo.insert<Course>("courses", { name: "Data structures II", code: "CSC 363" });
  const prep = newTask({ title: "Review Chapter 6 hashing", course_id: c.id, scheduled_for: date });
  const named = newTask({ title: "Draft the ZamonPrep pricing page" });
  const r = result<{ linked: { task_id: number }[]; blocks: { task_id?: number; title: string }[] }>("save_daily_plan", {
    date,
    mode: "replace",
    blocks: [
      { start: "17:00", end: "17:30", title: "CSC 363 office hours" },
      { start: "18:45", end: "19:45", title: "CSC363 midterm review (hash tables, trees)", kind: "task" },
      { start: "20:00", end: "21:00", title: "draft the zamonprep pricing page" },
      { start: "21:00", end: "21:30", title: "Dinner", kind: "meal" },
    ],
  });
  assert.deepEqual(r.linked.map((l) => l.task_id), [prep.id, named.id]);
  assert.equal(r.blocks.find((b) => b.title === "Dinner")!.task_id, undefined);
  assert.equal(r.blocks.find((b) => b.title === "CSC 363 office hours")!.task_id, undefined, "naming a course alone links only task blocks");
});

test("plan_prep returns the tasks it scheduled, with ids the plan can link", async () => {
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  const c = repo.insert<Course>("courses", { name: "Prep course", code: "PRP101" });
  const exam = repo.insert<{ id: number }>("assessments", { course_id: c.id, kind: "exam", title: "Midterm", due_at: day(6), weight: 30 });
  const messages = anthropic().beta.messages as unknown as { parse: unknown };
  const real = messages.parse;
  messages.parse = async () => ({
    stop_reason: "end_turn",
    parsed_output: { plans: [{ assessment_id: exam.id, steps: [{ title: "Review weeks 1 to 5", days_before: 3, estimate_min: 60, energy: "high" }] }] },
    usage: { input_tokens: 0, output_tokens: 0 },
  });
  try {
    const out = await executeToolAsync("plan_prep", { course_id: c.id });
    const r = out.result as { tasks: { id: number; title: string; scheduled_for: string }[] };
    assert.equal(r.tasks.length, 1, JSON.stringify(out.result));
    assert.equal(r.tasks[0].title, "Review weeks 1 to 5");
    assert.equal(r.tasks[0].scheduled_for, day(3));
    assert.equal(task(r.tasks[0].id).created_by, "assistant");
  } finally {
    messages.parse = real;
  }
});

// ---------- assistant-2, areas-13: deleting a project ----------

test("delete_project names what goes with it, and an approved delete can be undone", async () => {
  const p = repo.insert<{ id: number }>("projects", { name: "ZamonPrep", kind: "startup" });
  for (let i = 0; i < 10; i++) repo.insert("metrics", { project_id: p.id, name: "users", value: i, date: day(-i) });
  repo.insert("experiments", { project_id: p.id, hypothesis: "Students pay for mock exams" });
  repo.insert("experiments", { project_id: p.id, hypothesis: "Telegram ads convert" });
  const open = [newTask({ title: "Interview users", project_id: p.id }), newTask({ title: "Ship pricing", project_id: p.id })];
  const done = newTask({ title: "Set up landing page", project_id: p.id });
  repo.updateTask(done.id, { status: "done" });
  const memory = repo.insert<Memory>("memories", { type: "decision", content: "You chose Telegram first.", importance: 0.6, project_id: p.id });

  const queued = run("delete_project", { id: `p${p.id}` });
  assert.ok(queued.pending_id);
  assert.equal(queued.summary, 'Awaiting confirmation: Delete project "ZamonPrep" and its 10 metric readings and 2 experiments');
  const pa = repo.getPendingAction(queued.pending_id!)!;
  const input = JSON.parse(pa.input) as Record<string, unknown>;
  assert.equal(approvalAction(pa.tool, pa.description, input), "Delete project “ZamonPrep” and its 10 metric readings and 2 experiments");
  assert.deepEqual(inputRows(input, new Date()), [
    { label: "Also deleted", value: "10 metric readings and 2 experiments" },
    // Final re-verification: a label that fits the 96px label column (audit-final-assistant).
    { label: "Stays, unlinked", value: "2 open tasks, 1 closed task and 1 memory" },
  ]);
  assert.match(toolDefinitions().find((t) => t.name === "delete_project")?.description ?? "", /metric readings and experiments/, "the model is told too");

  // Approve (what POST /api/pending/:id does), then Undo.
  repo.setPendingStatus(pa.id, "approved");
  const approved = await runApproved(pa);
  assert.equal(approved.undoable, true);
  assert.equal(approved.summary, 'Deleted project "ZamonPrep"');
  const count = (sql: string) => (db().prepare(sql).get(p.id) as { n: number }).n;
  assert.equal(count(`SELECT COUNT(*) AS n FROM metrics WHERE project_id = ?`), 0);
  assert.equal(task(open[0].id).project_id, null);

  const stored = repo.getPendingAction(pa.id) as PendingAction & { undo?: string | null };
  assert.deepEqual(undoApproved(stored), { ok: true });
  assert.equal(repo.get<{ name: string }>("projects", p.id)!.name, "ZamonPrep", "the project comes back with its id");
  assert.equal(count(`SELECT COUNT(*) AS n FROM metrics WHERE project_id = ?`), 10);
  assert.equal(count(`SELECT COUNT(*) AS n FROM experiments WHERE project_id = ?`), 2);
  assert.equal(task(open[0].id).project_id, p.id, "its tasks are linked again");
  assert.equal(task(done.id).project_id, p.id);
  assert.equal(repo.get<Memory>("memories", memory.id)!.project_id, p.id);
  assert.equal(repo.getPendingAction(pa.id)!.status, "undone");
  assert.equal(undoApproved(repo.getPendingAction(pa.id)!).ok, false, "an undo happens once");

  // A delete of something already gone fails instead of reading as a success.
  const gone = executeTool("delete_task", { id: 987654 }, { confirmed: true });
  assert.deepEqual(gone.result, { error: "task not found" });
  assert.equal(toReceipt(gone).status, "failed");
});

test("POST /api/pending/:id: an approved delete answers undoable, and {undo: true} puts it back once", async () => {
  const { POST } = await import("../src/app/api/pending/[id]/route");
  const call = (id: number, body: unknown) =>
    POST(new Request(`http://localhost/api/pending/${id}`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: String(id) }) });
  const t = newTask({ title: "Delete me, then undo", deadline: day(3) });
  const waiting = newTask({ title: "Waits on it", depends_on: t.id });
  const queued = run("delete_task", { id: t.id });

  const approved = (await (await call(queued.pending_id!, { approve: true })).json()) as { ok: boolean; undoable?: boolean };
  assert.equal(approved.ok, true);
  assert.equal(approved.undoable, true);
  assert.equal(repo.get("tasks", t.id), undefined);
  assert.equal(task(waiting.id).depends_on, null);

  const undone = await call(queued.pending_id!, { undo: true });
  assert.equal(undone.status, 200);
  assert.equal(task(t.id).title, "Delete me, then undo");
  assert.equal(task(t.id).deadline, day(3));
  assert.equal(task(waiting.id).depends_on, t.id, "the task that waited on it waits on it again");
  assert.equal((await call(queued.pending_id!, { undo: true })).status, 409, "only once");
  assert.equal((await call(queued.pending_id!, { approve: true })).status, 404, "and it can't be approved again");

  // Kept (rejected) changes have nothing to undo.
  const kept = run("delete_task", { id: waiting.id });
  assert.equal((await call(kept.pending_id!, { approve: false })).status, 200);
  assert.equal((await call(kept.pending_id!, { undo: true })).status, 409);
});

// ---------- assistant-10: receipts say what changed ----------

test("receipts for updates say what changed, with dates in people's words", () => {
  const now = new Date();
  const t = newTask({ title: "Email Prof. Lee about midterm coverage", deadline: day(1), estimate_min: 30 });
  const moved = run("update_task", { id: t.id, deadline: day(2), estimate_min: 180 });
  assert.equal(moved.summary, `Changed task "Email Prof. Lee about midterm coverage": due ${day(2)}, estimate 3 h`);
  const receipt = toReceipt(moved, { now }).text;
  assert.match(receipt, /^Changed task “Email Prof\. Lee about midterm coverage”: due \w+, estimate 3 h$/);
  assert.doesNotMatch(receipt, /\d{4}-\d{2}-\d{2}/, "no ISO dates on screen");

  const scheduled = run("update_task", { id: t.id, scheduled_for: day(1) });
  assert.equal(scheduled.summary, `Moved "Email Prof. Lee about midterm coverage" to ${day(1)}`);
  assert.equal(toReceipt(scheduled, { now }).text, "Moved “Email Prof. Lee about midterm coverage” to tomorrow");
  const same = run("update_task", { id: t.id, estimate_min: 180 });
  assert.equal(same.summary, 'Left task "Email Prof. Lee about midterm coverage" as it was');
  const cleared = run("update_task", { id: t.id, deadline: null });
  assert.equal(cleared.summary, 'Changed task "Email Prof. Lee about midterm coverage": no due date');
  assert.equal(run("update_task", { id: t.id, status: "in_progress" }).summary, 'Started "Email Prof. Lee about midterm coverage"');
  // A stored turn (summary only) reads the same as the live one.
  assert.equal(toReceipt({ tool: "update_task", ok: true, summary: scheduled.summary }, { now }).text, toReceipt(scheduled, { now }).text);

  const m = repo.insert<Memory>("memories", { type: "preference", content: "You do your best deep work in the morning.", importance: 0.7 });
  const rewrote = run("update_memory", { id: m.id, content: "User does their best deep work in the evening." });
  assert.equal(rewrote.summary, "Rewrote memory: You do your best deep work in the evening.");
  assert.equal(toReceipt(rewrote, { now }).text, "Rewrote a memory: “You do your best deep work in the evening.”");
  assert.equal(repo.get<Memory>("memories", m.id)!.source, "ai", "a memory the assistant rewrote is marked as the assistant's");
  assert.equal(run("update_memory", { id: m.id }).summary, "Re-confirmed memory: You do your best deep work in the evening.");

  const before = getProfile().deep_work;
  const profile = run("update_profile", { deep_work: before === "evening" ? "morning" : "evening" });
  assert.match(profile.summary, /^Updated your profile: deep work in the (morning|evening)$/);

  const h = repo.insert<{ id: number }>("habits", { name: "Read 20 pages", cadence: "daily" });
  assert.equal(run("log_habit", { habit_id: h.id }).summary, 'Checked off "Read 20 pages"');
  // The day before the habit day (at 01:30 the habit day is already yesterday's date, which needs no "for").
  const dayBefore = shiftDay(habitDay(), -1);
  assert.equal(run("log_habit", { habit_id: h.id, date: dayBefore }).summary, `Checked off "Read 20 pages" for ${dayBefore}`);
});

// ---------- assistant-16, design_ux-7: provenance and voice ----------

test("tasks the assistant adds are marked; memories are stored in the second person", () => {
  const t = result<Task>("create_task", { title: "MAT 223 problem set 4" });
  assert.equal(task(t.id).created_by, "assistant");
  const many = result<Task[]>("create_tasks", { tasks: [{ title: "One" }, { title: "Two" }] });
  assert.ok(many.every((x) => task(x.id).created_by === "assistant"));
  assert.equal(newTask({ title: "Mine" }).created_by ?? null, null, "a task the person adds has no marker");

  const mem = result<Memory>("create_memory", { type: "behavior_pattern", content: "User tends to postpone startup validation work.", importance: 0.8 });
  assert.equal(mem.content, "You tend to postpone startup validation work.");
  assert.equal(mem.source, "ai");
  const schema = JSON.stringify(toolDefinitions().find((d) => d.name === "create_memory"));
  assert.match(schema, /second person/);
  assert.doesNotMatch(schema, /'User prefers/);
});

test("secondPerson: the subject, its verb and the user's pronouns; anything else is left as written", () => {
  assert.equal(secondPerson("User prefers 45–90 min focus sessions."), "You prefer 45–90 min focus sessions.");
  assert.equal(secondPerson("User does their best deep work in the morning."), "You do your best deep work in the morning.");
  assert.equal(secondPerson("The user is a CS student at UofT."), "You are a CS student at UofT.");
  assert.equal(secondPerson("User often studies late. Their roommate is loud."), "You often study late. Your roommate is loud.");
  assert.equal(secondPerson("User's startup is ZamonPrep."), "Your startup is ZamonPrep.");
  assert.equal(secondPerson("User watches tutorials instead of building."), "You watch tutorials instead of building.");
  assert.equal(secondPerson("You prefer mornings."), "You prefer mornings.");
  assert.equal(secondPerson("CCT260 late policy: -10% per day."), "CCT260 late policy: -10% per day.");
  assert.equal(secondPerson("Username is najm."), "Username is najm.");
});

test("secondPerson: 'User' as a noun stays, verbs keep their spelling, pronouns change only when they're the user's", () => {
  // About users, not the user: a founder's project notes are left as written.
  for (const s of [
    "User interviews for ZamonPrep showed students want mock exams.",
    "User feedback: the onboarding flow is confusing.",
    "User research shows that 3 of 10 would pay.",
    "User-facing copy should stay short.",
    "User retention dropped to 20% after week 1.",
    "User testing is planned for next Friday.",
    "User signups doubled after the TikTok post.",
    "User needs are unclear.",
    "User reports show churn in week 2.",
    "User experience is poor on mobile.",
    "User",
  ])
    assert.equal(secondPerson(s), s);

  const cases: [string, string][] = [
    ["User focuses best after coffee.", "You focus best after coffee."],
    ["User quizzes themselves with flashcards.", "You quiz yourself with flashcards."],
    ["User needs more sleep before exams.", "You need more sleep before exams."],
    ["User skipped the gym twice this week.", "You skipped the gym twice this week."],
    ["User doesn't like group study.", "You don't like group study."],
    ["User has 5 courses and finds them overwhelming.", "You have 5 courses and find them overwhelming."],
    ["User works part-time, studies at night and sleeps late.", "You work part-time, study at night and sleep late."],
    ["The user is a 2nd-year CS student at UofT. They work part-time.", "You are a 2nd-year CS student at UofT. You work part-time."],
    ["User prefers to study alone; they find groups distracting.", "You prefer to study alone; you find groups distracting."],
    ["User's girlfriend lives in Ottawa; he visits her monthly.", "Your girlfriend lives in Ottawa; you visit her monthly."],
    ["User and his cofounder split the work.", "You and your cofounder split the work."],
    ["User is a student. He works at a café on weekends and his shifts are long.", "You are a student. You work at a café on weekends and your shifts are long."],
    ["User’s best time is 9–11am; they’re sharper then.", "Your best time is 9–11am; you’re sharper then."],
    ["Mornings are when the user focuses best.", "Mornings are when you focus best."],
    // Someone, or something plural, named first may own the pronoun: it stays.
    ["User met Alex; he said the deadline moved.", "You met Alex; he said the deadline moved."],
    ["User keeps flashcards and reviews them daily.", "You keep flashcards and review them daily."],
    ["The user's classes start at 9; they run until 5.", "Your classes start at 9; they run until 5."],
  ];
  for (const [from, to] of cases) assert.equal(secondPerson(from), to, from);
});

// ---------- areas-14: workouts through the same door as the Fitness page ----------

test("log_workout checks off the training habit, like the Fitness page", () => {
  const g = repo.insert<{ id: number }>("goals", { title: "Get stronger", area: "health" });
  const gym = repo.insert<{ id: number }>("habits", { name: "Gym", cadence: "weekly", target_per_week: 3, goal_id: g.id });
  const out = run("log_workout", { kind: "strength", title: "Upper body", duration_min: 40 });
  assert.equal(out.ok, true, JSON.stringify(out.result));
  // On the habit day, as Fitness dates it: before the 04:00 rollover that is the evening before.
  const logged = db().prepare(`SELECT COUNT(*) AS n FROM habit_logs WHERE habit_id = ? AND date = ?`).get(gym.id, habitDay()) as { n: number };
  assert.equal(logged.n, 1);
  assert.deepEqual((out.result as { habits_logged: { name: string }[] }).habits_logged.map((h) => h.name), ["Gym"]);
  assert.equal(out.summary, 'Logged Upper body workout and checked off "Gym"');
  const entries = db().prepare(`SELECT COUNT(*) AS n FROM activity WHERE kind = 'workout' AND summary = 'Upper body workout'`).get() as { n: number };
  assert.equal(entries.n, 1, "logged once, not twice");
});

// ---------- ai_quality-14: withdrawing a queued approval ----------

test("withdraw_pending_action takes a queued change back; it can't then be approved", () => {
  const t = newTask({ title: "Learn Rust" });
  const queued = run("delete_task", { id: t.id });
  const out = run("withdraw_pending_action", { id: `pa${queued.pending_id}` });
  assert.equal(out.ok, true);
  assert.equal(out.summary, 'Withdrew the request to delete task "Learn Rust"');
  assert.equal(toReceipt(out).text, "Withdrew the request to delete task “Learn Rust”");
  assert.equal(repo.getPendingAction(queued.pending_id!)!.status, "withdrawn");
  assert.ok(!repo.pendingActions().some((p) => p.id === queued.pending_id), "it leaves the Inbox");
  assert.ok(task(t.id), "nothing was deleted");
  assert.deepEqual(result("withdraw_pending_action", { id: queued.pending_id }), { error: "it was already withdrawn" });
  assert.equal(toReceipt(run("withdraw_pending_action", { id: 999999 })).text, "Couldn't take back a request: it wasn't found");
});

// ---------- ai_quality-11: lean tool sets ----------

test("toolDefinitionsFor: the full set for chat, smaller sets for quick modes, same order, task fields said once", () => {
  const all = toolDefinitionsFor("chat");
  assert.equal(all.length, Object.keys(TOOLS).length);
  assert.equal(toolDefinitions(), all, "toolDefinitions is the chat set");
  assert.equal(toolDefinitionsFor("weekly"), all);
  assert.equal(toolDefinitionsFor("something-new"), all, "an unknown mode gets everything");
  const size = (defs: unknown) => JSON.stringify(defs).length;
  for (const mode of ["plan", "next", "explain", "review", "capture"]) {
    const defs = toolDefinitionsFor(mode);
    // What loads into the prompt: capture shares chat's everyday set, the rest deferred (audit-final-ai_quality).
    const loaded = (d: typeof all) => d.filter((t) => !t.defer_loading);
    assert.ok(size(loaded(defs)) < size(all) * 0.7, `${mode} is lean (${size(loaded(defs))} of ${size(all)})`);
    const order = defs.map((d) => Object.keys(TOOLS).indexOf(d.name));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), `${mode} keeps TOOLS order`);
    assert.ok(defs.some((d) => d.name === "create_task") && defs.some((d) => d.name === "get_plan"));
    assert.equal(toolDefinitionsFor(mode), defs, "built once per mode");
  }
  assert.ok(toolDefinitionsFor("plan").some((d) => d.name === "save_daily_plan"));
  assert.ok(!toolDefinitionsFor("next").some((d) => d.name === "delete_project"));
  // Task fields are described once (create_task); lists of tasks point at them.
  const tasks = all.find((d) => d.name === "create_tasks")!.input_schema as { properties: { tasks: { items: { description: string } } } };
  assert.equal(tasks.properties.tasks.items.description, "A task with create_task's fields");
  const patch = JSON.stringify(all.find((d) => d.name === "update_task")!.input_schema);
  assert.match(patch, /"deadline":\{[^}]*"type":\["string","null"\]/, "update_task says a deadline can be null");
  assert.doesNotMatch(JSON.stringify(all), /"pattern"|exclusiveMinimum/, "validation details stay server-side");
  // A description that already says it needs confirmation doesn't carry the general note as well.
  assert.ok(all.every((d) => (d.description?.match(/confirm/gi) ?? []).length <= 1), "confirmation is said once per tool");
});

test("toolDefinitionsFor: a mode named like an Object property gets the full set, not a crash", () => {
  const all = toolDefinitionsFor("chat");
  for (const mode of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) assert.equal(toolDefinitionsFor(mode), all, mode);
});
