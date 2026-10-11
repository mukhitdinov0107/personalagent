import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_ON,
  buildModel,
  daysCovered,
  isoWeek,
  layoutDay,
  periodTitle,
  readTime,
  type CalData,
  type GridItem,
} from "../src/app/calendar/_components/model";
import { dueSoon } from "../src/app/calendar/_components/CalendarRail";
import { docCourse, groupUpNext, importCounts, toReach } from "../src/app/university/_components/data";
import { gradePicture } from "../src/lib/health";
import type { Assessment, CalendarEvent, Course, DocumentRecord, Task } from "../src/lib/types";

// The calendar's grid and lane model, its overlap layout, and the University page's grouping and
// grade sentence (docs/DESIGN.md §5.3, §5.4).

const d = (s: string) => new Date(`${s}:00`);
const item = (key: string, start: string, end: string): GridItem => ({
  type: "event",
  key,
  start: d(start),
  end: d(end),
  title: key,
  area: "slate",
  event: { id: 0, title: key, start_at: start, end_at: end, location: null, kind: "event", notes: null, source_id: null, uid: null, created_at: "" },
});
const ev = (id: number, start_at: string, end_at: string | null, kind = "event", source_id: number | null = null): CalendarEvent => ({
  id,
  title: `e${id}`,
  start_at,
  end_at,
  location: null,
  kind,
  notes: null,
  source_id,
  uid: null,
  created_at: "",
});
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
const WEEK = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09", "2026-10-10", "2026-10-11"];
const empty: CalData = { events: [], plans: [], tasks: [], assessments: [], sources: [] };

test("calendar: ISO weeks and the period title", () => {
  assert.equal(isoWeek(new Date(2026, 9, 8)), 41);
  assert.equal(isoWeek(new Date(2026, 0, 1)), 1);
  assert.equal(isoWeek(new Date(2027, 0, 1)), 53);
  assert.equal(periodTitle(WEEK), "October 2026");
  // A week that straddles months takes its Thursday's month, like the ISO week.
  assert.equal(periodTitle(["2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"]), "October 2026");
});

test("calendar: 24-hour times typed in the editor", () => {
  assert.equal(readTime("14"), 840);
  assert.equal(readTime("14:30"), 870);
  assert.equal(readTime("1430"), 870);
  assert.equal(readTime("9.30"), 570);
  assert.equal(readTime("2pm"), 840);
  assert.equal(readTime("12am"), 0);
  assert.equal(readTime("24:00"), 1440);
  assert.equal(readTime("25"), null);
  assert.equal(readTime("noon"), null);
});

test("calendar: overlap layout cascades later starts and splits close ones", () => {
  const day = "2026-10-08";
  const at = (placed: ReturnType<typeof layoutDay>) =>
    Object.fromEntries(placed.map((p) => [p.item.key, [Math.round(p.left * 100), Math.round(p.width * 100), p.depth]]));

  // Starts 30 minutes apart: the later one sits on the earlier, 20% in, to the right edge.
  assert.deepEqual(at(layoutDay([item("tutorial", `${day}T13:00`, `${day}T14:00`), item("study", `${day}T13:30`, `${day}T15:00`)], day)), {
    tutorial: [0, 100, 0],
    study: [20, 80, 1],
  });
  // Starts 15 minutes apart: side by side, in equal columns.
  assert.deepEqual(at(layoutDay([item("coffee", `${day}T15:00`, `${day}T15:30`), item("call", `${day}T15:15`, `${day}T16:00`)], day)), {
    coffee: [0, 50, 0],
    call: [50, 50, 0],
  });
  // Each level moves 20% of the block below it; past two levels they stop moving.
  const deep = layoutDay(
    [
      item("a", `${day}T09:00`, `${day}T13:00`),
      item("b", `${day}T10:00`, `${day}T13:00`),
      item("c", `${day}T11:00`, `${day}T13:00`),
      item("d", `${day}T12:00`, `${day}T13:00`),
      item("alone", `${day}T14:00`, `${day}T15:00`),
    ],
    day,
  );
  assert.deepEqual(at(deep), { a: [0, 100, 0], b: [20, 80, 1], c: [36, 64, 2], d: [36, 64, 3], alone: [0, 100, 0] });
  assert.deepEqual(deep.map((p) => p.item.key), ["a", "b", "c", "d", "alone"], "a stacked block follows the one it covers");
  // In a shared row, an item stretches over columns that stay free for its whole height.
  const row = layoutDay(
    [
      item("b", `${day}T09:00`, `${day}T10:00`),
      item("a", `${day}T09:00`, `${day}T09:20`),
      item("d", `${day}T09:05`, `${day}T09:25`),
      item("c", `${day}T09:25`, `${day}T09:50`),
    ],
    day,
  );
  assert.deepEqual(at(row), { b: [0, 33, 0], a: [33, 33, 0], d: [67, 33, 0], c: [33, 67, 0] });
});

test("calendar: overnight events span both days; an end at midnight stays on one", () => {
  assert.deepEqual(daysCovered(d("2026-10-10T20:00"), d("2026-10-11T02:00")), ["2026-10-10", "2026-10-11"]);
  assert.deepEqual(daysCovered(d("2026-10-10T20:00"), d("2026-10-11T00:00")), ["2026-10-10"]);
  const m = buildModel({ ...empty, events: [ev(1, "2026-10-10T20:00", "2026-10-11T02:00")] }, [], {}, ALL_ON, WEEK, "2026-10-08");
  assert.equal(m.grid.get("2026-10-10")!.length, 1);
  const [sunday] = layoutDay(m.grid.get("2026-10-11")!, "2026-10-11");
  assert.deepEqual([sunday.top, sunday.bottom, sunday.before], [0, 120, true]);
});

test("calendar: lane, plan blocks, scheduled tasks, deadlines and markers", () => {
  const data: CalData = {
    events: [ev(1, "2026-10-12", "2026-10-13"), ev(2, "2026-10-08", "2026-10-09"), ev(3, "2026-10-09T13:00", null, "class")],
    plans: [
      {
        date: "2026-10-08",
        blocks: [
          { start: "09:00", end: "09:50", title: "Study", kind: "task", task_id: 7 },
          { start: "10:00", end: "11:30", title: "Lecture", kind: "class" },
          { start: "12:00", end: "12:30", title: "Lunch", kind: "break" },
          { start: "13:00", end: "14:00", title: "Free", kind: "free" },
        ],
      },
    ],
    tasks: [task(9, { deadline: "2026-10-06" }), task(10, { deadline: "2026-10-09" })],
    assessments: [
      { id: 1, course_id: 3, kind: "quiz", title: "Quiz 3", due_at: "2026-10-10T13:00", weight: 5, grade: null, topics: null, status: "upcoming", notes: null, created_at: "", course: "MAT 223" },
      { id: 2, course_id: 3, kind: "assignment", title: "PS", due_at: "2026-10-09T23:59", weight: 6, grade: null, topics: null, status: "upcoming", notes: null, created_at: "", course: null },
    ],
    sources: [],
  };
  const tasks = [task(7, { title: "Study CSC", course_id: 2, scheduled_for: "2026-10-08" }), task(8, { scheduled_for: "2026-10-09" })];
  const m = buildModel(data, tasks, {}, ALL_ON, WEEK, "2026-10-08");

  // ICS all-day ends are exclusive: Oct 12 to Oct 13 is Oct 12 only (outside this week).
  assert.equal([...m.lane.values()].flat().filter((i) => i.type === "allday").length, 1);
  const thu = m.grid.get("2026-10-08")!;
  assert.deepEqual(thu.map((i) => i.title), ["Study CSC"], "class, break and free blocks are not drawn; a task block takes the task's title");
  assert.equal(thu[0].area, "sea");
  assert.equal(m.doOn.get("2026-10-08")!.some((i) => i.type === "scheduled"), false, "a planned task is not repeated in the lane");
  assert.equal(m.doOn.get("2026-10-09")!.find((i) => i.type === "scheduled")?.title, "t8");
  const fri = m.grid.get("2026-10-09")!;
  assert.equal(fri[0].end.getTime() - fri[0].start.getTime(), 60 * 60_000, "a missing end is start + 60");
  const tue = m.lane.get("2026-10-06")!.find((i) => i.type === "deadline");
  assert.equal(tue?.type === "deadline" && tue.overdue, true);
  assert.equal(m.markers.get("2026-10-10")![0].minute, 13 * 60);
  assert.equal(m.markers.get("2026-10-09")!.length, 0, "23:59 is end of day, not a moment");

  const off = buildModel(data, tasks, {}, { ...ALL_ON, plan: false, deadlines: false }, WEEK, "2026-10-08");
  assert.equal(off.grid.get("2026-10-08")!.length, 0);
  assert.equal([...off.lane.values(), ...off.doOn.values()].flat().filter((i) => i.type !== "allday").length, 0);
});

const assess = (id: number, patch: Partial<Assessment>): Assessment => ({
  id,
  course_id: 2,
  kind: "assignment",
  title: `a${id}`,
  due_at: null,
  weight: null,
  grade: null,
  topics: null,
  status: "upcoming",
  notes: null,
  created_at: "",
  ...patch,
});

test("calendar: due soon starts today and always keeps heavy assessments", () => {
  const today = "2026-10-08";
  const tasks = [
    task(81, { title: "Submit lab report", deadline: "2026-10-06" }),
    task(9, { title: "Email Prof. Lee", deadline: "2026-10-09" }),
    task(4, { title: "Review eigenvalues", deadline: "2026-10-10" }),
    task(2, { title: "Study CSC", deadline: "2026-10-11" }),
    task(5, { title: "Read chapter 6", deadline: "2026-10-11" }),
    task(3, { title: "CSC A2", deadline: "2026-10-12" }),
  ];
  const assessments = [
    assess(11, { kind: "quiz", title: "Quiz 3", due_at: "2026-10-10T13:00", weight: 5 }),
    assess(9, { kind: "exam", title: "Midterm", due_at: "2026-10-12T10:00", weight: 30 }),
    assess(10, { title: "A2", due_at: "2026-10-30T23:59", weight: 10 }),
  ];
  const items = dueSoon(tasks, assessments, [], today, "2026-10-22");
  assert.deepEqual(
    items.map((i) => i.title),
    ["Email Prof. Lee", "Quiz 3", "Review eigenvalues", "Study CSC", "Midterm"],
    "overdue stays out; a date-only deadline counts as end of day; the 30% midterm takes the latest task's slot",
  );
  assert.deepEqual(
    dueSoon(tasks, assessments, [], today, "2026-10-22", { from: "2026-10-05", to: "2026-10-11" }).map((i) => i.title),
    ["Midterm", "CSC A2"],
    "beside the week grid, the viewed week's days stay out: its Due lane already shows them",
  );
});

test("university: up next groups by calendar week, Monday to Sunday (§6.3), undated apart", () => {
  // Thursday Oct 8: This week ends Sunday Oct 11, Next week is Oct 12 to 18.
  const now = new Date(2026, 9, 8, 11, 0);
  const { groups, undated } = groupUpNext(
    [
      assess(1, { due_at: "2026-10-06T23:59" }),
      assess(2, { due_at: "2026-10-10T13:00" }),
      assess(3, { due_at: "2026-10-15T10:00" }),
      assess(4, { due_at: "2026-10-16T23:59" }),
      assess(5, { due_at: "2026-11-13T23:59" }),
      assess(6, {}),
      assess(7, { due_at: "2026-10-12T10:00", grade: 80, status: "graded" }),
    ],
    now,
  );
  assert.deepEqual(
    groups.map((g) => [g.key, g.items.map((a) => a.id)]),
    [
      ["overdue", [1]],
      ["week", [2]],
      ["next", [3, 4]],
      ["later", [5]],
    ],
  );
  assert.deepEqual(undated.map((a) => a.id), [6]);
  // On a Sunday This week is only today; Monday is Next week, and the Monday after that is Later.
  const sunday = groupUpNext(
    [assess(1, { due_at: "2026-10-11T20:00" }), assess(2, { due_at: "2026-10-12T09:00" }), assess(3, { due_at: "2026-10-19T09:00" })],
    new Date(2026, 9, 11, 9, 0),
  );
  assert.deepEqual(
    sunday.groups.map((g) => [g.key, g.items.map((a) => a.id)]),
    [
      ["week", [1]],
      ["next", [2]],
      ["later", [3]],
    ],
  );
});

test("university: what it takes to reach the target", () => {
  const g = gradePicture([{ weight: 10, grade: 78 }, { weight: 30, grade: null }, { weight: 10, grade: null }], 80);
  assert.deepEqual(toReach(g), { text: "80.2% average on the remaining 90%", bad: false });
  const lost = gradePicture([{ weight: 60, grade: 40 }, { weight: 40, grade: null }], 85);
  assert.deepEqual(toReach(lost), { text: "Target out of reach. Max possible 64%.", bad: true });
  assert.equal(toReach(gradePicture([], null)).text, "—");
});

test("university: imports count what they added and follow re-linked items", () => {
  const result = { course_id: 1, course_created: true, course_before: null, assessments_created: [1, 2], assessments_updated: [], memories_created: [5], warnings: ["w"], undated: ["a2"] };
  const doc: DocumentRecord = { id: 9, kind: "syllabus", course_id: 1, filename: "x.pdf", mime: "", size: 1, path: "", status: "imported", summary: null, result: JSON.stringify(result), error: null, created_at: "" };
  assert.equal(importCounts(result), "2 items, 1 rule, 1 undated, 1 warning");
  const course = { id: 2, code: "CSC 263", name: "DS", professor: null, schedule: null, location: null, difficulty: 3, target_grade: 80, notes: null, project_id: null, created_at: "" } satisfies Course;
  assert.equal(docCourse(doc, [course], [assess(1, { course_id: 1 })]), null, "its course is gone: Unassigned");
  assert.equal(docCourse(doc, [course], [assess(1, { course_id: 2 })])?.id, 2, "its items were re-linked to CSC 263");
});

