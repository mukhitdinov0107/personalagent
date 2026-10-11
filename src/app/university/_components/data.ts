"use client";

import type { Field } from "@/components/EntityForm";
import { quoted } from "@/components/ui/utils";
import { dueWindowText } from "@/lib/assessmentDates";
import type { CourseClasses } from "@/lib/classes";
import { deferCommit, mutate, useData, type CacheDraft } from "@/lib/client";
import { monthDay } from "@/lib/format";
import { gradePicture, type GradePicture } from "@/lib/health";
import { COURSE_WORK_URL } from "@/lib/task-cache";
import { parseDate } from "@/lib/time";
import { ownMeetings, parseSchedule, withSection } from "@/lib/timetable";
import { MEMORY_TYPES, type Assessment, type Course, type DocumentRecord, type Memory, type Task } from "@/lib/types";

/*
 * What the University page and its two Inspector panels share: the cached lists, the forms, the
 * grade math per course, syllabus import results, and the writes (optimistic, with Undo).
 */

export const URLS = {
  courses: "/api/data/courses",
  assessments: "/api/data/assessments",
  // Open course work and the done prep of items still to come (lib/task-cache), not every task ever.
  tasks: COURSE_WORK_URL,
  docs: "/api/syllabus",
  memories: "/api/data/memories",
  /** Each course's classes on the calendar and its section choices (lib/classes). */
  classes: "/api/classes",
} as const;

/**
 * Every list the page reads, from the shared cache. `ready` once the core lists have loaded;
 * `error` when one of them can't. The syllabus files and course rules load on their own, and
 * `docsError` and `memoriesError` say when one failed with nothing cached to show.
 */
export function useUniversity() {
  const courses = useData<Course[]>(URLS.courses);
  const assessments = useData<Assessment[]>(URLS.assessments);
  const tasks = useData<Task[]>(URLS.tasks);
  const docs = useData<DocumentRecord[]>(URLS.docs);
  const memories = useData<Memory[]>(URLS.memories);
  const failed = courses.error ?? assessments.error ?? tasks.error;
  return {
    courses: courses.data,
    assessments: assessments.data,
    tasks: tasks.data,
    docs: docs.data,
    memories: memories.data,
    ready: Boolean(courses.data && assessments.data && tasks.data),
    error: !courses.data || !assessments.data || !tasks.data ? failed : null,
    docsError: docs.data ? null : (docs.error ?? null),
    memoriesError: memories.data ? null : (memories.error ?? null),
    reload: () => Promise.all([courses.reload(), assessments.reload(), tasks.reload(), docs.reload(), memories.reload()]),
  };
}

/**
 * What a link asks /university to open: ?new=syllabus|course|assessment (the palette's Create
 * items), or ?import=1 (Today's first run), which is ?new=syllabus. Null when nothing.
 */
export function pendingCreate(params: Pick<URLSearchParams, "get">): string | null {
  return params.get("new") ?? (params.get("import") === "1" ? "syllabus" : null);
}

// ---------- Words ----------

export const KIND_LABEL: Record<string, string> = {
  assignment: "Assignment",
  exam: "Exam",
  quiz: "Quiz",
  presentation: "Presentation",
  project: "Project",
};
export const kindLabel = (kind: string) => KIND_LABEL[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1);
/** "CSC 263", else the course name. */
export const courseLabel = (c: Pick<Course, "code" | "name">) => c.code ?? c.name;
/**
 * The name beside the code, null when it would only repeat it ("CCT203" named "CCT203"), and the
 * one-line title built from both: shared with the palette, setup and the assistant (lib/course-name).
 */
export { courseName, courseTitle } from "@/lib/course-name";
export const pct = (n: number) => `${Math.round(n * 10) / 10}%`;

/**
 * The range a provisional due date sits in, "Oct 19–23" or "Oct 30 – Nov 2", or null when the date
 * is the stated one (docs/DESIGN.md §5.4, date windows). One copy, shared with the calendar.
 */
export { dueWindowText } from "@/lib/assessmentDates";

/**
 * A grade as typed in a grade cell: "85", "85%", "18/20" (90) or "17,5/20". Empty clears it. Over
 * 100 or unreadable comes back as the sentence to show under the cell; nothing is clamped. A grade
 * is kept to one decimal, and the over-100 check reads that kept value, so "100.04" is 100 (as
 * "99.96" is) and the sentence never says "That's 100%, over 100%".
 */
export function parseGrade(text: string): { grade: number | null } | { error: string } {
  const t = text.replace(/\s+/g, "").replace(/,/g, ".");
  if (!t) return { grade: null };
  const frac = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(t);
  const plain = /^(\d+(?:\.\d+)?)%?$/.exec(t);
  if (frac && !Number(frac[2])) return { error: "A mark out of 0 can't be a grade. Type it like 18/20." };
  const n = frac ? (Number(frac[1]) / Number(frac[2])) * 100 : plain ? Number(plain[1]) : NaN;
  if (!Number.isFinite(n)) return { error: "Type a percent like 85, or a mark like 18/20." };
  const grade = Math.round(n * 10) / 10;
  if (grade > 100) return { error: `That's ${grade}%, over 100%. Check the mark and type it again.` };
  return { grade };
}

// ---------- Forms (EntityForm) ----------

export const COURSE_FIELDS: Field[] = [
  { name: "code", label: "Code", half: true, placeholder: "CSC 263" },
  { name: "name", label: "Name", half: true, required: true },
  { name: "professor", label: "Professor", half: true },
  { name: "location", label: "Location", half: true },
  { name: "schedule", label: "Schedule", placeholder: "Mon/Wed 10:00–11:30" },
  { name: "difficulty", label: "Difficulty", type: "number", half: true, hint: "1 to 5" },
  { name: "target_grade", label: "Target grade", type: "number", half: true, hint: "Percent" },
  { name: "notes", label: "Notes", type: "textarea" },
];

/**
 * All eight assessment fields plus notes (§5.4). The title comes first and takes the focus. For an
 * item whose date is provisional, the Due hint says so; saving the dialog confirms the date
 * (assessmentTransform).
 */
export const assessmentFields = (courses: readonly Course[], item?: Partial<Assessment> | null): Field[] => [
  { name: "title", label: "Title", required: true },
  { name: "course_id", label: "Course", type: "select", required: true, half: true, options: courses.map((c) => ({ value: c.id, label: courseLabel(c) })) },
  {
    name: "kind",
    label: "Type",
    type: "select",
    required: true,
    half: true,
    options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })),
  },
  // Full width: the date and time need the room, and a half-width one clips on phones.
  {
    name: "due_at",
    label: "Due",
    type: "datetime",
    hint: item && dueWindowText(item) ? `Not confirmed: the syllabus gives ${dueWindowText(item)}. Saving confirms the date.` : undefined,
  },
  { name: "weight", label: "Weight", type: "number", half: true, hint: "Percent of the final grade" },
  { name: "grade", label: "Grade", type: "number", half: true, hint: "Percent, once it's marked" },
  {
    name: "status",
    label: "Status",
    type: "select",
    required: true,
    half: true,
    options: [
      { value: "upcoming", label: "Upcoming" },
      { value: "done", label: "Done" },
      { value: "graded", label: "Graded" },
    ],
  },
  { name: "topics", label: "Topics", type: "textarea", placeholder: "Chapters 4 to 7, dynamic programming" },
  { name: "notes", label: "Notes", type: "textarea" },
];

/** EntityForm transform: a grade entered in the dialog marks the assessment graded, as the Inspector does. */
export const gradeMarksGraded = (body: Record<string, unknown>) =>
  body.grade != null && body.status !== "graded" ? { ...body, status: "graded" } : body;

/**
 * The assessment dialog's transform: gradeMarksGraded, and saving an item whose date was
 * provisional confirms the date shown (the server also confirms any changed date).
 */
export const assessmentTransform = (body: Record<string, unknown>, ctx: { initial: Record<string, unknown> | null }) => {
  const next = gradeMarksGraded(body);
  return ctx.initial?.due_window && next.due_at ? { ...next, due_window: null } : next;
};

const MEMORY_LABEL: Record<string, string> = {
  preference: "Preference",
  goal: "Goal",
  decision: "Decision",
  fact: "Fact",
  lesson: "Lesson",
  project_context: "Project context",
  behavior_pattern: "Pattern",
  commitment: "Commitment",
};
export const RULE_FIELDS: Field[] = [
  { name: "content", label: "Rule", type: "textarea", required: true },
  { name: "type", label: "Type", type: "select", required: true, options: MEMORY_TYPES.map((t) => ({ value: t, label: MEMORY_LABEL[t] })) },
];

// ---------- Up next ----------

type Group = { key: string; title: string; items: Assessment[] };

export const dayNum = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
};
/** Calendar days from today to a stored date ("YYYY-MM-DD…"); negative when past. */
export const diffDays = (iso: string, now: Date) =>
  Math.round((dayNum(iso).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);

/** How far back "Waiting for a grade" looks: about a term. */
const GRADE_WAIT_DAYS = 120;
const byWeightThenDate = (a: Assessment, b: Assessment) => (b.weight ?? 0) - (a.weight ?? 0) || (a.due_at ?? "").localeCompare(b.due_at ?? "");

/**
 * Upcoming, ungraded items by calendar week (§6.3: "This week" is Monday to Sunday, never a
 * rolling 7 days): This week runs from today through Sunday, Next week is the Monday to Sunday
 * after it, and Later is everything beyond. Items whose date has passed, still upcoming, are Past
 * due (key "overdue"): nobody has said whether they were handed in, so they lead, heaviest first,
 * each asking. `waiting` is work marked done in the last term with a weight and no grade yet,
 * heaviest first, where the grade goes once it's back.
 */
/**
 * The day an item counts as due for Up next's groups and its "in 3 days": its date, except a
 * provisional one already passed while the syllabus's range is still open, which counts as the
 * range's last day ("Oct 19–23" isn't past until the 23rd, as ranking has it). Null when undated.
 */
export function dueDay(a: Pick<Assessment, "due_at" | "due_window">, now: Date): string | null {
  if (!a.due_at) return null;
  const end = a.due_window?.slice(11) ?? null;
  return end && diffDays(a.due_at, now) < 0 && diffDays(end, now) >= 0 ? end : a.due_at;
}

/**
 * The header's "assessments left": upcoming and ungraded, undated or not yet past. Work past its
 * date waits under Past due to be confirmed (Done, then a grade), not to be done.
 */
export function assessmentsLeft(assessments: readonly Assessment[], now: Date | null): number {
  return assessments.filter((a) => a.status === "upcoming" && a.grade === null && (!a.due_at || !now || diffDays(dueDay(a, now)!, now) >= 0)).length;
}

export function groupUpNext(assessments: readonly Assessment[], now: Date): { groups: Group[]; undated: Assessment[]; waiting: Assessment[] } {
  const live = assessments.filter((a) => a.status === "upcoming" && a.grade === null);
  const dated = live.filter((a) => a.due_at).sort((a, b) => a.due_at!.localeCompare(b.due_at!));
  // Days from today to this week's Sunday: 6 on a Monday, 0 on Sunday itself.
  const sunday = (7 - now.getDay()) % 7;
  const bucket = (a: Assessment) => {
    const d = diffDays(dueDay(a, now)!, now);
    return d < 0 ? "overdue" : d <= sunday ? "week" : d <= sunday + 7 ? "next" : "later";
  };
  const groups: Group[] = [
    { key: "overdue", title: "Past due", items: dated.filter((a) => bucket(a) === "overdue").sort(byWeightThenDate) },
    { key: "week", title: "This week", items: dated.filter((a) => bucket(a) === "week") },
    { key: "next", title: "Next week", items: dated.filter((a) => bucket(a) === "next") },
    { key: "later", title: "Later", items: dated.filter((a) => bucket(a) === "later") },
  ];
  const waiting = assessments
    .filter((a) => a.status === "done" && a.grade === null && (a.weight ?? 0) > 0 && a.due_at && diffDays(a.due_at, now) < 0 && diffDays(a.due_at, now) >= -GRADE_WAIT_DAYS)
    .sort(byWeightThenDate);
  return { groups: groups.filter((g) => g.items.length), undated: live.filter((a) => !a.due_at), waiting };
}

/** Whether an item is worth a study plan from the assistant: an exam or quiz of 5% or more, or anything of 10% or more. */
export const studyWorthy = (a: Pick<Assessment, "kind" | "weight">) =>
  (a.weight ?? 0) >= 10 || ((a.kind === "exam" || a.kind === "quiz") && (a.weight === null || a.weight >= 5));

/**
 * An Up next row's one action: Assign course when its course is gone; Done under Past due; the
 * grade cell under Waiting for a grade; otherwise, for work worth a study plan, Study plan (an
 * assistant call) until it has prep (tasks, or planned steps still waiting), then Open plan (none).
 */
export function upNextAction(
  a: Pick<Assessment, "kind" | "weight" | "prep_planned_at">,
  ctx: { group: "upcoming" | "past" | "waiting"; hasCourse: boolean; prepTasks: number },
): "assign" | "done" | "grade" | "study" | "open" | null {
  if (!ctx.hasCourse) return "assign";
  if (ctx.group === "past") return "done";
  if (ctx.group === "waiting") return "grade";
  if (!studyWorthy(a)) return null;
  return ctx.prepTasks > 0 || a.prep_planned_at ? "open" : "study";
}

// ---------- Grades ----------

/** Graded items count; the rest of the weight (listed or not) is still to come. */
export function coursePicture(course: Course, assessments: readonly Assessment[], overrides?: ReadonlyMap<number, number>): GradePicture {
  const items = assessments
    .filter((a) => a.course_id === course.id)
    .map((a) => (overrides?.has(a.id) ? { weight: a.weight, grade: overrides.get(a.id)! } : a));
  return gradePicture(items, course.target_grade);
}

/**
 * "80.2% average on the remaining 90%", "Target out of reach. Max possible 85%.", or "—". With
 * everything graded: "Target reached", or "Final 70.8%. Target missed."
 */
export function toReach(g: GradePicture): { text: string; bad: boolean } {
  if (g.target === null) return { text: "—", bad: false };
  if (g.remainingWeight <= 0) {
    if (g.current === null) return { text: "—", bad: false };
    return g.current >= g.target ? { text: "Target reached", bad: false } : { text: `Final ${pct(g.current)}. Target missed.`, bad: true };
  }
  if (g.needed !== null && g.needed > 100) return { text: `Target out of reach. Max possible ${pct(g.maxPossible)}.`, bad: true };
  if (g.needed !== null && g.needed <= 0) return { text: "Target already secured", bad: false };
  return { text: `${pct(g.needed ?? 0)} average on the remaining ${pct(g.remainingWeight)}`, bad: false };
}

/**
 * The course's grade sentence (§5.4): "78% so far. You need 80.2% on the remaining 90% to reach
 * 80%." With everything graded it is the final: "Final 70.8%. The 80% target was missed."
 */
export function gradeSentence(g: GradePicture): string {
  if (g.remainingWeight <= 0 && g.current !== null) {
    const final = `Final ${pct(g.current)}.`;
    if (g.target === null) return final;
    return `${final} The ${pct(g.target)} target was ${g.current >= g.target ? "reached" : "missed"}.`;
  }
  const sofar = g.current === null ? "No grades yet." : `${pct(g.current)} so far.`;
  if (g.target === null) return `${sofar} Set a target to see what it takes.`;
  if (g.needed === null) return sofar;
  if (g.needed > 100) return `${sofar} Target out of reach. Max possible ${pct(g.maxPossible)}.`;
  if (g.needed <= 0) return `${sofar} The ${pct(g.target)} target is already secured.`;
  return `${sofar} You need ${pct(g.needed)} on the remaining ${pct(g.remainingWeight)} to reach ${pct(g.target)}.`;
}

/**
 * The what-if line for a projected picture, saying plainly it's an average so far and what the rest
 * would then take: "Projected: 87% average so far. You'd then need 76% on the remaining 50% to
 * reach 80%." Only with nothing left to grade is it a final.
 */
export function projectedSentence(g: GradePicture): string {
  if (g.current === null) return "Type a score into an empty grade to see where it lands. Nothing is saved.";
  if (g.remainingWeight <= 0) return `Projected final ${pct(g.current)}.${g.target === null ? "" : ` The ${pct(g.target)} target would be ${g.current >= g.target ? "reached" : "missed"}.`}`;
  const sofar = `Projected: ${pct(g.current)} average so far, with ${pct(g.remainingWeight)} still to come.`;
  if (g.target === null || g.needed === null) return sofar;
  if (g.needed > 100) return `${sofar} The ${pct(g.target)} target would be out of reach. Max possible ${pct(g.maxPossible)}.`;
  if (g.needed <= 0) return `${sofar} The ${pct(g.target)} target would be secured.`;
  return `${sofar} You'd then need ${pct(g.needed)} on the rest to reach ${pct(g.target)}.`;
}

// ---------- Syllabus imports ----------

export type ImportResult = {
  course_id: number;
  course_created: boolean;
  course_before: Partial<Course> | null;
  assessments_created: number[];
  assessments_updated: { id: number; before: Partial<Assessment> }[];
  memories_created: number[];
  warnings: string[];
  undated: string[];
  /** Prep planned right after the import; absent on older imports. */
  prep_steps_created?: number[];
  prep_tasks_created?: number[];
  /** Earlier syllabus rules it removed because they only repeated an item's date or weight. */
  memories_removed?: Memory[];
  /** The syllabus's dated to-dos it added as tasks. */
  tasks_created?: number[];
  /** The course's classes on the calendar after it, and the kinds whose section is still to choose. */
  classes?: { count: number; first: string | null; last: string | null; pending: string[]; covered?: number; missing?: "times" | "dates" | null };
};

/**
 * The course Inspector's Classes row (§5.4, classes): "11 on the calendar, Sep 9 to Dec 2", "From
 * your calendar" (a connected timetable has them), or "Not on the calendar", with the line under the
 * rows saying why and what to do; a section still to choose is that line otherwise. Nothing while
 * the status loads, or for a course with no schedule.
 */
export function classesFacts(
  course: Pick<Course, "schedule" | "notes" | "section">,
  status: Pick<CourseClasses, "count" | "first" | "last" | "covered" | "missing"> | null,
): { value: string | null; note: string | null } {
  if (!status) return { value: null, note: null };
  const pending = ownMeetings(parseSchedule(course.schedule), course.section).pending;
  const choose = pending.length
    ? `Choose your ${pending.map((p) => p.kind).join(" and ")} section to put ${pending.length > 1 ? "them" : "it"} on the calendar.`
    : null;
  if (status.count && status.first && status.last) return { value: `${status.count} on the calendar, ${monthDay(status.first)} to ${monthDay(status.last)}`, note: choose };
  if (status.covered) return { value: "From your calendar", note: null };
  // The term's dates come from the syllabus (lib/timetable classDates), never a guess.
  if (status.missing === "dates")
    return {
      value: "Not on the calendar",
      note: course.notes?.includes("--- Syllabus")
        ? "The syllabus notes don’t say when the term’s classes run. Import the syllabus again to read the dates."
        : "Import the syllabus to put these classes on the calendar for the term.",
    };
  if (status.missing === "times")
    return course.schedule?.trim()
      ? { value: "Not on the calendar", note: "Couldn’t read the meeting times in the schedule. Write them like Mon/Wed 10:00–11:30." }
      : { value: null, note: null };
  return { value: choose ? "Not on the calendar" : null, note: choose };
}

/**
 * What an import put on the calendar, for its Review (§5.4, classes): "12 classes on the calendar,
 * Sep 8 to Dec 1.", or why none went on, then the sections still to choose. Empty when there is
 * nothing to say.
 */
export function classesSentence(c: NonNullable<ImportResult["classes"]>): string {
  const head =
    c.count && c.first && c.last
      ? `${c.count === 1 ? "1 class" : `${c.count} classes`} on the calendar, ${monthDay(c.first)} to ${monthDay(c.last)}.`
      : c.missing === "dates"
        ? "No classes went on the calendar: the syllabus doesn’t say when they run."
        : c.missing === "times"
          ? "No classes went on the calendar: the syllabus gives no meeting times."
          : c.covered
            ? "Your calendar already has this course’s classes."
            : "";
  const pending = c.pending.length
    ? `Choose your ${c.pending.join(" and ")} section on the course to put ${c.pending.length > 1 ? "them" : "it"} on the calendar.`
    : "";
  return [head, pending].filter(Boolean).join(" ");
}

export function importResult(doc: DocumentRecord): ImportResult | null {
  if (!doc.result) return null;
  try {
    return JSON.parse(doc.result) as ImportResult;
  } catch {
    return null;
  }
}

/**
 * Why an import failed and what to do (§6.7), from the error the import stored ("The assistant
 * request failed (529): Overloaded"): no status codes, vendor names or em-dash clauses. A message
 * that is already a plain sentence passes through.
 */
export function importProblem(raw: string | null | undefined): string {
  const text = (raw ?? "").trim();
  const unreadable = "The assistant couldn't read this file. Import it again, or export a clearer PDF.";
  if (!text) return unreadable;
  if (/api key is invalid|authentication|\(401\)/i.test(text)) return "The API key was rejected. Check it in Settings under Assistant.";
  if (/needs the AI|ANTHROPIC_API_KEY/i.test(text)) return "Assistant offline. Add your API key in Settings.";
  if (/\(529\)|overloaded/i.test(text)) return "The assistant is busy right now. Import it again in a few minutes.";
  if (/rate.?limit|\(429\)/i.test(text)) return "The assistant is busy right now. Import it again in a minute.";
  if (/failed to fetch|network|load failed/i.test(text)) return "Couldn't reach the app. Check your connection and import it again.";
  if (/unsupported file type/i.test(text)) return "It isn't a PDF, Word file, photo or text. Export it as a PDF and import it again.";
  if (/larger than 25 MB/i.test(text)) return "It's over 25 MB. Split it, or export a smaller PDF.";
  if (/too long to extract/i.test(text)) return "It's too long to read in one pass. Import just the schedule and grading pages.";
  if (/request failed|declined|parse the syllabus|\(\d{3}\)|HTTP \d{3}/i.test(text)) return unreadable;
  if (/^[A-Z][^—]*\.$/.test(text) && !/anthropic|\bAI\b|\bmodel\b/i.test(text)) return text;
  return unreadable;
}

/** "7 items, 11 rules, 4 prep tasks, 4 warnings". */
export function importCounts(r: ImportResult | null): string {
  if (!r) return "";
  const parts = [`${r.assessments_created.length} ${r.assessments_created.length === 1 ? "item" : "items"}`, `${r.memories_created.length} ${r.memories_created.length === 1 ? "rule" : "rules"}`];
  const prep = r.prep_tasks_created?.length ?? 0;
  if (prep) parts.push(`${prep} prep ${prep === 1 ? "task" : "tasks"}`);
  const todos = r.tasks_created?.length ?? 0;
  if (todos) parts.push(`${todos} ${todos === 1 ? "to-do" : "to-dos"}`);
  const classes = r.classes?.count ?? 0;
  if (classes) parts.push(`${classes} ${classes === 1 ? "class" : "classes"}`);
  if (r.undated.length) parts.push(`${r.undated.length} undated`);
  if (r.warnings.length) parts.push(`${r.warnings.length} ${r.warnings.length === 1 ? "warning" : "warnings"}`);
  return parts.join(", ");
}

/**
 * The course a document belongs to: its own if that course still exists, else the course its
 * items were re-linked to. Null means Unassigned.
 */
export function docCourse(doc: DocumentRecord, courses: readonly Course[], assessments: readonly Assessment[]): Course | null {
  const own = courses.find((c) => c.id === doc.course_id);
  if (own) return own;
  const r = importResult(doc);
  const moved = r?.assessments_created.map((id) => assessments.find((a) => a.id === id)?.course_id).find((id) => id != null);
  return courses.find((c) => c.id === moved) ?? null;
}

const isDocs = (url: string) => url === URLS.docs || url.startsWith(`${URLS.docs}?`);
const listOf = (url: string) => (u: string) => u === url || u.startsWith(`${url}?`);

/**
 * Undo import, available at any time: the document reads as undone and what it added leaves
 * every list at once; the request goes out when the Undo toast closes.
 */
export function undoImport(doc: DocumentRecord, label = doc.filename) {
  const r = importResult(doc);
  const assessments = new Set(r?.assessments_created ?? []);
  const rules = new Set(r?.memories_created ?? []);
  deferCommit(`/api/syllabus/${doc.id}`, "POST", { action: "undo" }, {
    optimistic: (draft: CacheDraft) => {
      draft.update<DocumentRecord[]>(isDocs, (list) => list.map((d) => (d.id === doc.id ? { ...d, status: "undone" } : d)));
      draft.update<Assessment[]>(listOf(URLS.assessments), (list) => list.filter((a) => !assessments.has(a.id)));
      draft.update<Memory[]>(listOf(URLS.memories), (list) => list.filter((m) => !rules.has(m.id)));
    },
    toast: `Undid the import of ${quoted(label)}`,
    error: `Couldn't undo the import of ${quoted(label)}.`,
  });
}

/**
 * Puts the student in a section ("PRA0102" in place of PRA0101): the course's classes on the
 * calendar follow it at once (POST /api/classes), and the course shows its own meetings.
 */
export function chooseSection(course: Course, code: string) {
  const section = withSection(course.section, code, parseSchedule(course.schedule));
  return mutate(URLS.classes, "POST", { course_id: course.id, section: code }, {
    optimistic: (draft) => draft.update<Course[]>(listOf(URLS.courses), (list) => list.map((c) => (c.id === course.id ? { ...c, section } : c))),
    toast: `Couldn't save the section for ${quoted(courseLabel(course))}.`,
  });
}

/** Moves an unassigned document's items and rules to a course. */
export function relinkDoc(doc: DocumentRecord, course: Course, assessments: readonly Assessment[], memories: readonly Memory[]) {
  const r = importResult(doc);
  const items = assessments.filter((a) => r?.assessments_created.includes(a.id) || (a.course_id === doc.course_id && doc.course_id !== null));
  const rules = memories.filter((m) => r?.memories_created.includes(m.id) || (m.course_id === doc.course_id && doc.course_id !== null));
  return relink(items, rules, course);
}

/** Moves assessments and rules to a course, optimistically. */
export function relink(items: readonly Assessment[], rules: readonly Memory[], course: Course) {
  const ids = new Set(items.map((a) => a.id));
  const ruleIds = new Set(rules.map((m) => m.id));
  return Promise.all([
    ...items.map((a) =>
      mutate(`/api/data/assessments/${a.id}`, "PATCH", { course_id: course.id }, {
        optimistic: (draft) =>
          draft.update<Assessment[]>(listOf(URLS.assessments), (list) => list.map((x) => (ids.has(x.id) ? { ...x, course_id: course.id } : x))),
        toast: `Couldn't move ${quoted(a.title)}.`,
      }),
    ),
    ...rules.map((m) =>
      mutate(`/api/data/memories/${m.id}`, "PATCH", { course_id: course.id }, {
        optimistic: (draft) =>
          draft.update<Memory[]>(listOf(URLS.memories), (list) => list.map((x) => (ruleIds.has(x.id) ? { ...x, course_id: course.id } : x))),
        toast: "Couldn't move a course rule.",
      }),
    ),
  ]).then(
    () => undefined,
    () => undefined,
  );
}

/**
 * The status a grade leaves: graded with one; without, done once its date has passed, else
 * upcoming. Stored dates are local, and a date alone means the end of that day (time.parseDate),
 * so an item due tomorrow is never done tonight.
 */
export function gradeStatus(a: Pick<Assessment, "due_at">, grade: number | null, now: Date): "graded" | "done" | "upcoming" {
  if (grade !== null) return "graded";
  const due = parseDate(a.due_at);
  return due && due < now ? "done" : "upcoming";
}

/** Saves a grade from the Inspector or Up next: a grade marks the item graded; clearing it reopens it (gradeStatus). */
export function saveGrade(a: Assessment, grade: number | null, now: Date) {
  const patch = { grade, status: gradeStatus(a, grade, now) };
  return mutate(`/api/data/assessments/${a.id}`, "PATCH", patch, {
    optimistic: (draft) => draft.update<Assessment[]>(listOf(URLS.assessments), (list) => list.map((x) => (x.id === a.id ? { ...x, ...patch } : x))),
    toast: `Couldn't save the grade for ${quoted(a.title)}.`,
  }).catch(() => undefined);
}

/** Set dates: gives an undated item its due date ("by the end of the day" unless a time is known). The date is then confirmed. */
export function setDueDate(a: Assessment, day: string) {
  const patch = { due_at: `${day}T23:59`, due_window: null };
  return mutate(`/api/data/assessments/${a.id}`, "PATCH", patch, {
    optimistic: (draft) => draft.update<Assessment[]>(listOf(URLS.assessments), (list) => list.map((x) => (x.id === a.id ? { ...x, ...patch } : x))),
    toast: `Couldn't set the date for ${quoted(a.title)}.`,
  }).catch(() => undefined);
}

/** Past due › Done: it was handed in or written, so it moves to Waiting for a grade. */
export function markDone(a: Assessment) {
  const patch = { status: "done" };
  return mutate(`/api/data/assessments/${a.id}`, "PATCH", patch, {
    optimistic: (draft) => draft.update<Assessment[]>(listOf(URLS.assessments), (list) => list.map((x) => (x.id === a.id ? { ...x, ...patch } : x))),
    toast: `Couldn't mark ${quoted(a.title)} done.`,
  }).catch(() => undefined);
}

/** Assign course for an orphan assessment. */
export function assignCourse(a: Assessment, course: Course) {
  return mutate(`/api/data/assessments/${a.id}`, "PATCH", { course_id: course.id }, {
    optimistic: (draft) => draft.update<Assessment[]>(listOf(URLS.assessments), (list) => list.map((x) => (x.id === a.id ? { ...x, course_id: course.id } : x))),
    toast: `Couldn't move ${quoted(a.title)} to ${courseLabel(course)}.`,
  }).catch(() => undefined);
}

/** A course rule (a memory with this course), removed with Undo. */
export function deleteRule(m: Memory) {
  const short = m.content.length > 40 ? `${m.content.slice(0, 39)}…` : m.content;
  deferCommit(`/api/data/memories/${m.id}`, "DELETE", undefined, {
    optimistic: (draft) => draft.update<Memory[]>(listOf(URLS.memories), (list) => list.filter((x) => x.id !== m.id)),
    toast: `Deleted ${quoted(short)}`,
    error: "Couldn't delete the rule.",
  });
}

/** The study-plan prompt the old page sent, kept word for word in meaning. */
export function studyPlanAsk(a: Assessment, course: Course | null) {
  const name = course ? courseLabel(course) : "my";
  return {
    label: `Study plan for ${quoted(a.title)}`,
    message: `Make me a study plan for the ${name} ${a.kind} "${a.title}" on ${a.due_at}. Topics: ${a.topics ?? "not specified; ask only if essential, otherwise assume from the course"}. Fit it around my other commitments and turn it into tasks.`,
    mode: "chat",
  };
}

