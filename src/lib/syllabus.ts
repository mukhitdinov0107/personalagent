import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { z } from "zod";
import { anthropic, MODEL } from "./ai/model";
import { recordUsage } from "./ai/usage";
import { addCourseTodos, syncCourseClasses } from "./classes";
import { courseTitle } from "./course-name";
import { db } from "./db";
import { normalizeHm } from "./day";
import { monthDay } from "./format";
import { gradePicture, gradeWeightNote } from "./health";
import { planCoursePrep, removePrep } from "./prep";
import * as repo from "./repo";
import { courseWords, matchItems, norm, repeatsItems, sameRule } from "./syllabus-match";
import { NOTES_PRECEDENCE } from "./syllabus-rules";
import { isoDate } from "./time";
import { chosenSections, classDateLines, formatSchedule, sectionCode, sectionCodes, weekdayIndex, weekdayName, type Meeting, type MeetingKind } from "./timetable";
import type { Assessment, Course, DocumentRecord, Memory } from "./types";

const UPLOAD_DIR = path.join(path.dirname(process.env.PERSONAL_OS_DB ?? path.join(process.cwd(), "data", "x.db")), "uploads");
export const MAX_BYTES = 25 * 1024 * 1024;

// ---------- What we ask Claude to extract ----------

const Syllabus = z.object({
  course: z.object({
    code: z.string().nullable().describe("Course code exactly as written, e.g. 'CSC 263'"),
    name: z.string().nullable(),
    term: z.string().nullable().describe("e.g. 'Fall 2026'"),
    professor: z.string().nullable(),
    professor_contact: z.string().nullable().describe("email / office location"),
    office_hours: z.string().nullable(),
    schedule: z.string().nullable().describe("Meeting times of every section, compact: 'LEC0101 Mon/Wed 10:00–11:30; TUT0101 Fri 13:00–14:00'"),
    student_section: z
      .string()
      .nullable()
      .describe("The student's own section codes when the document, its file name or the course hint names them ('PRA0103', or 'LEC0101 TUT0102'); null otherwise"),
    location: z.string().nullable(),
    difficulty: z.number().int().nullable().describe("Your estimate of workload/difficulty 1–5 from the syllabus, null if unclear"),
  }),
  meetings: z
    .array(
      z.object({
        section: z.string().nullable().describe("Section code as written ('LEC0101', 'TUT0102', 'PRA0103'); null when none is given"),
        kind: z.enum(["lecture", "tutorial", "practical", "lab", "seminar"]),
        weekday: z.enum(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]),
        start: z.string().describe("HH:MM 24h"),
        end: z.string().describe("HH:MM 24h"),
        location: z.string().nullable().describe("Room, e.g. 'IB 140'"),
        first_date: z.string().nullable().describe("YYYY-MM-DD when this meeting starts after the course's first week (tutorials from week 2), else null"),
      }),
    )
    .describe("Every weekly meeting of every section, one entry per weekday: a Mon/Wed lecture is two entries"),
  term: z
    .object({
      first_class: z.string().nullable().describe("YYYY-MM-DD of the course's first meeting"),
      last_class: z.string().nullable().describe("YYYY-MM-DD of its last meeting (not the final exam)"),
    })
    .describe("When this course's classes run, from its dated schedule or the term dates it gives; nulls when not given"),
  no_class: z
    .array(
      z.object({
        from: z.string().describe("YYYY-MM-DD"),
        to: z.string().nullable().describe("The last day of a range (reading week), else null"),
        kinds: z
          .array(z.enum(["lecture", "tutorial", "practical", "lab", "seminar"]))
          .nullable()
          .describe("Only these meetings are off ('no tutorials this week'); null when nothing meets"),
        reason: z.string().nullable().describe("'Reading week', 'Thanksgiving'"),
      }),
    )
    .describe(
      "Days the course doesn't meet: reading week, holidays, cancelled or online-only sessions. Only what the syllabus says, or a week its dated weekly schedule leaves out (no session listed on a holiday Monday).",
    ),
  todos: z
    .array(
      z.object({
        title: z.string().describe("What to do, short and imperative: 'Complete the class survey'"),
        date: z.string().describe("YYYY-MM-DD it must be done by"),
        time: z.string().nullable().describe("HH:MM 24h when the syllabus gives one ('before noon' is 12:00), else null"),
        stated_weekday: z.string().nullable().describe("The weekday the syllabus writes beside this date, as written ('Tuesday'), else null"),
        notes: z.string().nullable(),
      }),
    )
    .describe(
      "Dated things the student must do that aren't graded items: complete a survey, sign up for a group or a presentation slot, register for something, submit a form. Never readings or graded work (those are assessments).",
    ),
  grading: z.array(z.object({ component: z.string(), weight: z.number().nullable().describe("percent of final grade"), details: z.string().nullable() })),
  assessments: z
    .array(
      z.object({
        kind: z.enum(["assignment", "exam", "quiz", "presentation", "project"]),
        title: z.string().describe("Short and specific: 'Midterm 1', 'Assignment 2 — Hash tables', 'Final exam'"),
        due_date: z.string().nullable().describe("YYYY-MM-DD, or null if not given / TBA"),
        due_time: z.string().nullable().describe("HH:MM 24h local, or null"),
        due_window_start: z
          .string()
          .nullable()
          .describe("When the syllabus gives a range or a teaching week instead of one day ('Week 6', 'Oct 19–23', a submission window): its first day, YYYY-MM-DD. Otherwise null."),
        due_window_end: z.string().nullable().describe("That range's last day, YYYY-MM-DD, or null"),
        weight: z.number().nullable().describe("percent of final grade for THIS item"),
        topics: z.string().nullable().describe("What it covers"),
        notes: z.string().nullable().describe("Format, rules, length, allowed aids, submission details"),
        stated_weekday: z.string().nullable().describe("The weekday the syllabus writes beside its date, as written ('Tuesday'), else null"),
      }),
    )
    .describe(
      "Every graded deliverable or test. Split a group into separate entries with the weight divided only when each item has its own date (e.g. 'PS1 due Sep 25, PS2 due Oct 16'). Recurring small items without individual dates (weekly quizzes, labs, participation) become ONE entry for the series, e.g. 'Weekly tutorial quizzes (best 8 of 10)', with the total weight.",
    ),
  schedule: z.array(z.object({ when: z.string().describe("'Week 3' or a date"), topics: z.string(), readings: z.string().nullable() })),
  policies: z.array(z.object({ topic: z.string().describe("late work, attendance, missed exams, academic integrity, collaboration, AI use, regrades, …"), rule: z.string() })),
  textbooks: z.array(z.string()),
  memories: z
    .array(
      z.object({
        type: z.enum(["fact", "commitment", "project_context", "lesson"]),
        content: z.string().describe("Self-contained statement that names the course code, e.g. 'CSC 263 late policy: −10% per day, max 3 days.'"),
        importance: z.number().describe("0.6 for rules that change grades or deadlines (late work, missed work, drop-lowest), 0.4 for useful context"),
      }),
    )
    .describe("Up to 8 course rules the student's assistant should remember that the graded items above don't already hold"),
  warnings: z.array(z.string()).describe("Ambiguities the student should check: TBA dates, conflicting weights, missing year, etc."),
});
type Extracted = z.infer<typeof Syllabus>;
type ExtractedItem = Extracted["assessments"][number];
type WindowField = "due_window_start" | "due_window_end" | "stated_weekday";
/** Parts later extractions added: meetings, class dates, to-dos and the student's section. */
type ClassField = "meetings" | "term" | "no_class" | "todos";
/** What applySyllabus takes: an extraction, where the parts added since may be missing (extractions from before them). */
export type SyllabusData = Omit<Extracted, "assessments" | "course" | ClassField> & {
  course: Omit<Extracted["course"], "student_section"> & Partial<Pick<Extracted["course"], "student_section">>;
  assessments: (Omit<ExtractedItem, WindowField> & Partial<Pick<ExtractedItem, WindowField>>)[];
} & Partial<Pick<Extracted, ClassField>>;

/** What the course already has, so a second import reuses its titles and adds only new rules. */
export type KnownCourse = { items: Pick<Assessment, "kind" | "title" | "weight" | "due_at">[]; rules: string[] };

function instructions(today: string, courseHint: string | null, known: KnownCourse | null, sections: readonly string[] = []) {
  const items = known?.items.slice(0, 60) ?? [];
  const rules = known?.rules.slice(0, 40) ?? [];
  return `You are reading a university course syllabus for a student's personal planning system. Today is ${today}.
${courseHint ? `The student says this syllabus is for: ${courseHint}.\n` : ""}${
    sections.length ? `The file name names the student's section${sections.length > 1 ? "s" : ""}: ${sections.join(", ")}.\n` : ""
  }
Extract everything that matters for planning and grades:
- Course details, grading breakdown, every graded item with its due date, weight and coverage, the weekly schedule, policies, and textbooks.
- Dates: output ISO YYYY-MM-DD. Syllabi often omit the year — infer it from the term and today's date (the course is current or upcoming, not past). If a date is "TBA" or missing, use null and mention it in warnings. Never invent dates.
- Date ranges: when an item happens or is due somewhere inside a range or a teaching week rather than on one day ("in-class quiz in week 6", "Oct 19–23", a submission window), put the range in due_window_start and due_window_end. Put a day in due_date only when the document, the file name or the course hint pins the student's own day inside it (their section's meeting day); otherwise leave due_date null. Mention the range in warnings.
- Weights: when a group's items each have their own date, divide the group total across them. Undated recurring items (weekly quizzes, labs) stay a single entry with the total weight and the rule in notes. Don't invent weights.
- Meetings: every weekly meeting of every section (lectures, tutorials, practicals, labs), one entry per weekday, with its section code as written. The student is in one section of each kind: put theirs in student_section when the document, the file name or the course hint names it, and then give that section's instructor as professor, not every section's. The app asks the student when it can't tell.
- Class dates: the course's first and last class (term), and every day it doesn't meet (no_class): reading week, holidays and cancelled or online-only sessions the syllabus states, and a week its dated weekly schedule leaves out. A tutorial or lab that starts after the first week gets first_date.
- To-dos: dated things the student must do that aren't graded (complete a survey before noon on a day, sign up for a presentation slot). When the syllabus writes a weekday beside a date (for a to-do or a graded item), copy it into stated_weekday as written; don't correct either.
- Memories: only rules an assistant needs later that the graded items don't already hold: late and missed-work rules, extensions, drop-lowest rules, how exams work (format, aids allowed, cumulative or not), attendance and participation rules, collaboration and AI-use rules, classes that are cancelled or moved, and anything unusual. Never restate the grading breakdown or an item's date or weight: those are stored as the items, and a copy goes stale when a date moves. Skip university-wide boilerplate that reads the same in every course (academic integrity statements, accessibility services, the standard regrade or special-consideration process) unless this course changes it. Always include the course code in each memory. At most 8, no fluff.
If something is not in the document, use null or an empty list — do not guess.${
    items.length
      ? `\n\nThis course already has these graded items. When the syllabus lists the same item, use its title exactly as written here:\n${items
          .map((a) => `- ${a.title} (${a.kind}${a.weight != null ? `, ${a.weight}%` : ""}${a.due_at ? `, ${a.due_at.slice(0, 10)}` : ""})`)
          .join("\n")}`
      : ""
  }${rules.length ? `\n\nThe assistant already remembers these rules for this course. Add a memory only for a rule not covered here:\n${rules.map((r) => `- ${r}`).join("\n")}` : ""}`;
}

async function fileToContent(buf: Buffer, mime: string, filename: string): Promise<Anthropic.Beta.BetaContentBlockParam> {
  if (mime === "application/pdf" || filename.toLowerCase().endsWith(".pdf"))
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") }, title: filename };
  if (/^image\/(png|jpeg|gif|webp)$/.test(mime))
    return { type: "image", source: { type: "base64", media_type: mime as "image/png", data: buf.toString("base64") } };
  if (filename.toLowerCase().endsWith(".docx") || mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const mammoth = await import("mammoth");
    const { value } = await mammoth.extractRawText({ buffer: buf });
    return { type: "text", text: `<syllabus filename="${filename}">\n${value}\n</syllabus>` };
  }
  if (mime.startsWith("text/") || /\.(txt|md|markdown|html?)$/i.test(filename))
    return { type: "text", text: `<syllabus filename="${filename}">\n${buf.toString("utf8")}\n</syllabus>` };
  throw new Error(`Unsupported file type (${mime || filename}). Use PDF, Word (.docx), an image, or text.`);
}

export async function extractSyllabus(
  buf: Buffer,
  mime: string,
  filename: string,
  courseHint: string | null,
  known: KnownCourse | null = null,
): Promise<SyllabusData> {
  const doc = await fileToContent(buf, mime, filename);
  const response = await anthropic().beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: betaZodOutputFormat(Syllabus) },
    // Today is the local day (the app's days are local), not UTC's, which is tomorrow after 8 pm in Toronto.
    messages: [{ role: "user", content: [doc, { type: "text", text: instructions(isoDate(), courseHint, known, sectionCodes(filename)) }] }],
  });
  recordUsage("syllabus", response);
  if (response.stop_reason === "refusal") throw new Error("The model declined to read this document.");
  if (response.stop_reason === "max_tokens") throw new Error("The syllabus was too long to extract in one pass.");
  if (!response.parsed_output) throw new Error("Couldn't parse the syllabus — try a clearer file.");
  return response.parsed_output;
}

// ---------- Applying it to the system ----------

type ImportResult = {
  course_id: number;
  course_created: boolean;
  course_before: Partial<Course> | null; // fields we filled in on an existing course
  assessments_created: number[];
  assessments_updated: { id: number; before: Partial<Assessment> }[];
  memories_created: number[];
  warnings: string[];
  undated: string[];
  /** Prep planned right after the import (absent on imports from before prep plans). */
  prep_steps_created?: number[];
  prep_tasks_created?: number[];
  /** Assessments matched by this import that it marked as planned, so Undo can unmark them. */
  prep_planned?: number[];
  /** Earlier syllabus rules this import removed because they only repeated an item's date or weight; Undo restores them. */
  memories_removed?: Memory[];
  /** The syllabus's dated to-dos it added as tasks; Undo removes the ones not started. */
  tasks_created?: number[];
  /** The course's classes on the calendar after the import (lib/classes), and the kinds whose section is still to choose. */
  classes?: { count: number; first: string | null; last: string | null; pending: MeetingKind[]; covered: number; missing: "times" | "dates" | null };
};

/** Does the text already name the course? "CSC 373" counts for code "CSC 373H1". */
function mentionsCourse(text: string, course: Course) {
  const t = norm(text);
  const short = shortCode(course.code);
  return (!!course.code && t.includes(norm(course.code))) || (!!short && t.includes(short)) || t.includes(norm(course.name));
}
const blank = (v: unknown) => v === null || v === undefined || v === "";
/** "cct203" for "CCT203H5 F" or "CCT 203": the subject and number, without campus or term suffixes. */
const shortCode = (code: string | null | undefined) => {
  const m = code?.match(/^([A-Za-z]+)\s*(\d+)/);
  return m ? norm(m[1] + m[2]) : "";
};
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Items that happen on a day inside a range (an in-class test in week 6) take its first day; work due in a window takes its last. */
const SITTINGS = new Set(["exam", "quiz", "presentation"]);

/**
 * The course a syllabus is for: the same code ("CSC 263H1" and "csc263h1"), else the same subject
 * and number when only one course has it (an interview filed "CCT203"; the syllabus says
 * "CCT203H5 F"), else the same name.
 */
function findCourse(data: SyllabusData): Course | undefined {
  const all = repo.list<Course>("courses");
  const code = norm(data.course.code);
  const short = shortCode(data.course.code);
  const byShort = short ? all.filter((c) => shortCode(c.code) === short) : [];
  return (
    (code && all.find((c) => norm(c.code) === code)) ||
    (byShort.length === 1 ? byShort[0] : undefined) ||
    (data.course.name ? all.find((c) => norm(c.name) === norm(data.course.name)) : undefined)
  );
}

/** The course a file is for before it is read, from a code in its name ("…_CCT260H5_F_PRA_0103.pdf"), when one course matches. */
function courseFromFilename(filename: string): Course | undefined {
  const name = norm(filename);
  const hits = repo.list<Course>("courses").filter((c) => {
    const short = shortCode(c.code);
    return short.length >= 4 && name.includes(short);
  });
  return hits.length === 1 ? hits[0] : undefined;
}

/** A course's items and rules, for the extraction prompt. */
export function knownCourse(courseId: number): KnownCourse {
  return {
    items: repo.list<Assessment>("assessments", "course_id = ?", [courseId]),
    rules: repo.list<Memory>("memories", "course_id = ?", [courseId]).map((m) => m.content),
  };
}

/**
 * An extracted item's due date: the stated day (with its time), or a provisional day inside the
 * range it gave, with that range kept as `window` ("2026-10-19/2026-10-23") until the real date is
 * set. A day outside its own range is ignored, and so is a day or time that doesn't exist
 * ("2026-11-31", "23:60"), which the database would refuse; "24:00" is the end of its day, 23:59.
 */
export function dueOf(a: SyllabusData["assessments"][number]): { due: string | null; window: string | null } {
  const day = (s: string | null | undefined) => (s && ISO_DAY.test(s) && repo.isDateValue(s) ? s : null);
  let start = day(a.due_window_start);
  let end = day(a.due_window_end) ?? start;
  start ??= end;
  if (start && end && end < start) [start, end] = [end, start];
  const window = start && end && start !== end ? `${start}/${end}` : null;
  let date = day(a.due_date);
  if (window && date && (date < start! || date > end!)) date = null;
  date ??= window ? (SITTINGS.has(a.kind) ? start : end) : start;
  const time = a.due_time?.trim() === "24:00" ? "23:59" : normalizeHm(a.due_time);
  return { due: date ? (time ? `${date}T${time}` : date) : null, window: date ? window : null };
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const isoDay = (s: string | null | undefined) => (s && ISO_DAY.test(s) ? s : null);

/** The extraction's meetings as the schedule holds them: one per section and time, with its days ("Mon/Wed"). */
export function meetingsOf(data: Pick<SyllabusData, "meetings">): Meeting[] {
  const out: Meeting[] = [];
  for (const m of data.meetings ?? []) {
    const start = normalizeHm(m.start);
    const end = normalizeHm(m.end);
    const day = WEEKDAYS[m.weekday];
    if (!start || !end || end <= start || day === undefined) continue;
    // Any code as written ("TUT0102", "T0101", "B01"), so two sections at one time never merge into one meeting.
    const section = sectionCode(m.section);
    const location = m.location?.trim() || null;
    const same = out.find((x) => x.section === section && x.kind === m.kind && x.start === start && x.end === end && x.location === location);
    if (same) same.days = [...new Set([...same.days, day])].sort((a, b) => a - b);
    else out.push({ section, kind: m.kind, days: [day], start, end, location });
  }
  return out;
}

/** The "Class dates" lines of the notes block (lib/timetable reads them back): first and last class, days off, late starts. */
function classDatesOf(data: SyllabusData): string[] {
  const first = isoDay(data.term?.first_class);
  const last = isoDay(data.term?.last_class);
  const both = first && last && last >= first;
  const starts: Partial<Record<MeetingKind, string>> = {};
  for (const m of data.meetings ?? []) {
    const day = isoDay(m.first_date);
    if (day && (!first || day > first) && (!starts[m.kind] || day < starts[m.kind]!)) starts[m.kind] = day;
  }
  return classDateLines({
    first: both ? first : null,
    last: both ? last : null,
    noClass: (data.no_class ?? []).flatMap((n) => {
      const from = isoDay(n.from);
      const to = isoDay(n.to);
      const reason = n.reason?.replace(/[()\n]+/g, " ").trim() || null;
      return from ? [{ from, to: to && to > from ? to : null, kinds: n.kinds?.length ? n.kinds : null, reason }] : [];
    }),
    starts,
  });
}

/**
 * A date the syllabus gives with a weekday that doesn't fall on it ("Tuesday Oct 14" in a year
 * where Oct 14 is a Wednesday), as a warning naming both, so the student checks which is right.
 */
function weekdayWarnings(data: SyllabusData): string[] {
  const dated = [
    ...data.assessments.map((a) => ({ title: a.title, date: isoDay(a.due_date), stated: a.stated_weekday })),
    ...(data.todos ?? []).map((t) => ({ title: t.title, date: isoDay(t.date), stated: t.stated_weekday })),
  ];
  return dated.flatMap(({ title, date, stated }) => {
    const said = weekdayIndex(stated);
    if (!date || said === null) return [];
    const [y, m, d] = date.split("-").map(Number);
    const real = new Date(y, m - 1, d);
    if (real.getDay() === said) return [];
    const when = monthDay(real);
    return [`The syllabus says ${weekdayName(said)} ${when} for “${title}”, but ${when}, ${y} is a ${weekdayName(real.getDay())}. Check which is right.`];
  });
}

function notesBlock(data: SyllabusData, filename: string): string {
  // The grading lines carry the syllabus's dates; once one moves, the item has the current one.
  const L: string[] = [`--- Syllabus (${filename}, imported ${isoDate()}) ---`, NOTES_PRECEDENCE];
  if (data.course.term) L.push(`Term: ${data.course.term}`);
  if (data.course.professor_contact) L.push(`Contact: ${data.course.professor_contact}`);
  if (data.course.office_hours) L.push(`Office hours: ${data.course.office_hours}`);
  const dates = classDatesOf(data);
  if (dates.length) L.push("", "Class dates:", ...dates);
  if (data.grading.length) L.push("", "Grading:", ...data.grading.map((g) => `• ${g.component}${g.weight != null ? ` — ${g.weight}%` : ""}${g.details ? ` (${g.details})` : ""}`));
  if (data.schedule.length) L.push("", "Schedule:", ...data.schedule.map((w) => `• ${w.when}: ${w.topics}${w.readings ? ` — read: ${w.readings}` : ""}`));
  if (data.policies.length) L.push("", "Policies:", ...data.policies.map((p) => `• ${p.topic}: ${p.rule}`));
  if (data.textbooks.length) L.push("", "Textbooks:", ...data.textbooks.map((t) => `• ${t}`));
  L.push("--- end syllabus ---");
  return L.join("\n");
}

/** Replace a previous syllabus block in the notes, keeping anything the user wrote. */
function mergeNotes(existing: string | null, block: string) {
  const kept = (existing ?? "").replace(/--- Syllabus[\s\S]*?--- end syllabus ---/g, "").trim();
  return kept ? `${kept}\n\n${block}` : block;
}

export function applySyllabus(data: SyllabusData, filename: string, courseId: number | null): ImportResult {
  const tx = db().transaction((): ImportResult => {
    let course = courseId ? repo.get<Course>("courses", courseId) : findCourse(data);
    let created = false;
    let before: Partial<Course> | null = null;
    const c = data.course;
    // Meeting times as the schedule text lib/timetable reads (every section's, so University can
    // offer the others), and the student's own sections from its file name, then the syllabus: where
    // they name two of a kind, the first counts (lib/timetable chosenSection).
    const meetings = meetingsOf(data);
    const schedule = meetings.length ? formatSchedule(meetings) : c.schedule;
    const section = chosenSections(`${sectionCodes(filename).join(" ")} ${c.student_section ?? ""}`).join(" ") || null;
    if (!course) {
      course = repo.insert<Course>("courses", {
        code: c.code, name: c.name ?? c.code ?? filename.replace(/\.[^.]+$/, ""), professor: c.professor, schedule,
        location: c.location, difficulty: c.difficulty ?? 3, notes: notesBlock(data, filename), section,
      });
      created = true;
    } else {
      // Only fill what the user hasn't set; never overwrite their values.
      const patch: Record<string, unknown> = {};
      before = { notes: course.notes };
      for (const [k, v] of [["code", c.code], ["professor", c.professor], ["schedule", schedule], ["location", c.location], ["section", section]] as const)
        if (blank(course[k]) && !blank(v)) { patch[k] = v; before[k] = course[k] ?? null; }
      if (c.difficulty && course.difficulty === 3) { patch.difficulty = c.difficulty; before.difficulty = course.difficulty; }
      // A course filed from its code alone ("CCT203" named "CCT203") takes the syllabus's name.
      if (c.name && norm(course.name) === norm(course.code) && norm(c.name) !== norm(course.code)) { patch.name = c.name; before.name = course.name; }
      patch.notes = mergeNotes(course.notes, notesBlock(data, filename));
      course = repo.update<Course>("courses", course.id, patch)!;
    }

    // The same item from an earlier import (or typed in) is updated, not added again, even when this
    // reading words its title differently: matchItems weighs title, kind, weight and date.
    const existing = repo.list<Assessment>("assessments", "course_id = ?", [course.id]);
    const dues = data.assessments.map(dueOf);
    const matches = matchItems(
      data.assessments.map((a, i) => ({ kind: a.kind, title: a.title, weight: a.weight, due_at: dues[i].due })),
      existing,
    );
    const assessments_created: number[] = [];
    const assessments_updated: ImportResult["assessments_updated"] = [];
    const undated: string[] = [];
    data.assessments.forEach((a, i) => {
      const { due, window } = dues[i];
      const notes = a.notes ?? null;
      const match = matches.get(i);
      if (!due && !match?.due_at) undated.push(match?.title ?? a.title);
      if (match) {
        const patch: Record<string, unknown> = {};
        const prev: Partial<Assessment> = {};
        for (const [k, v] of [["due_at", due], ["weight", a.weight], ["topics", a.topics], ["notes", notes]] as const)
          if (blank(match[k]) && !blank(v)) { patch[k] = v; prev[k] = match[k] as never; }
        // A provisional day came from an earlier import, not from the person: a stated date (or a
        // new range) replaces it.
        if (match.due_window && due && (due !== match.due_at || window !== match.due_window)) {
          patch.due_at = due;
          prev.due_at = match.due_at;
        }
        // A new date always carries its window: updateEntity reads a date sent without one as confirmed.
        if ("due_at" in patch) {
          patch.due_window = window;
          prev.due_window = match.due_window ?? null;
        }
        if (Object.keys(patch).length) {
          // Through updateEntity, so the item's prep follows a re-imported date (reconcilePrep).
          repo.updateEntity("assessments", match.id, patch);
          assessments_updated.push({ id: match.id, before: prev });
        }
      } else {
        // Work already due is still upcoming: whether it was handed in, and its grade, is the
        // student's to say (University asks under Past due), never assumed.
        const row = repo.insert<Assessment>("assessments", {
          course_id: course.id, kind: a.kind, title: a.title, due_at: due, due_window: window, weight: a.weight, topics: a.topics, notes, status: "upcoming",
        });
        assessments_created.push(row.id);
      }
    });

    const items = repo.list<Assessment>("assessments", "course_id = ?", [course.id]);
    const warnings = [...data.warnings];
    // Weights past 100% (an item listed twice, a dropped lowest grade): the course view's sentence (health.ts).
    const weightNote = gradeWeightNote(gradePicture(items, null));
    if (weightNote) warnings.push(weightNote);

    // Rules: none that only repeat an item's date or weight (the item holds it, and a copy goes stale
    // when the date moves), and none that rephrase a rule already kept. Earlier syllabus rules that
    // repeat items go too, so a revised syllabus doesn't leave the old dates behind.
    const kept = repo.list<Memory>("memories", "course_id = ?", [course.id]);
    const memories_removed = created ? [] : kept.filter((m) => m.source === "syllabus" && repeatsItems(m.content, items));
    for (const m of memories_removed) repo.remove("memories", m.id);
    const known = kept.filter((m) => !memories_removed.includes(m)).map((m) => m.content);
    const ignore = courseWords(course);
    const memories_created: number[] = [];
    const label = course.code ?? course.name;
    for (const m of data.memories) {
      const content = mentionsCourse(m.content, course) ? m.content : `${label}: ${m.content}`;
      if (repeatsItems(content, items) || known.some((k) => sameRule(k, content, ignore))) continue;
      // Course facts stay below the "always considered" line (0.8): the assistant reads them when the course comes up.
      const row = repo.insert<Memory>("memories", { type: m.type, content, importance: Math.max(0.1, Math.min(0.6, m.importance)), source: "syllabus", course_id: course.id });
      memories_created.push(row.id);
      known.push(content);
    }

    // Its dated to-dos that aren't graded (complete the class survey before noon Oct 14) become the course's tasks.
    const tasks_created = addCourseTodos(course.id, label, data.todos ?? []);
    warnings.push(...weekdayWarnings(data));
    // The course's classes for the term, from the schedule and class dates just stored.
    const classes = syncCourseClasses(course.id);

    repo.logActivity({ kind: "syllabus_imported", summary: `${label}: ${assessments_created.length} assessments, ${memories_created.length} memories from ${filename}` });
    return {
      course_id: course.id,
      course_created: created,
      course_before: before,
      assessments_created,
      assessments_updated,
      memories_created,
      ...(memories_removed.length ? { memories_removed } : {}),
      warnings,
      undated,
      ...(tasks_created.length ? { tasks_created } : {}),
      ...(classes
        ? {
            classes: {
              count: classes.count,
              first: classes.first,
              last: classes.last,
              pending: classes.choices.filter((x) => !x.chosen).map((x) => x.kind),
              covered: classes.covered,
              missing: classes.missing,
            },
          }
        : {}),
    };
  });
  return tx();
}

// ---------- Orchestration: store file → extract → apply ----------

/**
 * The import this exact file already made, if it still stands: imported (not undone or failed),
 * its course still there, and the same course when one is named. Null otherwise.
 */
export function previousImport(sha256: string, courseId: number | null): DocumentRecord | null {
  hashStoredImports();
  const row = db()
    .prepare(
      `SELECT d.* FROM documents d JOIN courses c ON c.id = d.course_id
        WHERE d.sha256 = ? AND d.status = 'imported'${courseId ? " AND d.course_id = ?" : ""} ORDER BY d.id DESC LIMIT 1`,
    )
    .get(...(courseId ? [sha256, courseId] : [sha256])) as DocumentRecord | undefined;
  return row ?? null;
}

/**
 * Imports from before files were hashed get their hash from the stored file, so the same file sent
 * again is recognised for them too. A file that is gone gets '' (it can never match) and isn't
 * looked for again.
 */
function hashStoredImports() {
  const rows = db().prepare(`SELECT * FROM documents WHERE sha256 IS NULL AND status = 'imported'`).all() as DocumentRecord[];
  const set = db().prepare(`UPDATE documents SET sha256 = ? WHERE id = ?`);
  for (const doc of rows) {
    const file = doc.path ? documentFilePath(doc) : null;
    set.run(file ? createHash("sha256").update(fs.readFileSync(file)).digest("hex") : "", doc.id);
  }
}

/**
 * Store the file, read it with the assistant, apply it. The same file again (same bytes) is not
 * read twice: without `force` the earlier import comes back marked `already_imported` and nothing
 * is stored or read again. What an import does after reading still runs: prep for the course's
 * dated work that has none (no assistant call when there is none), counted in `prep_planned`.
 */
export async function importSyllabus(
  file: { buf: Buffer; mime: string; filename: string },
  courseId: number | null,
  opts: { force?: boolean } = {},
): Promise<DocumentRecord> {
  if (file.buf.length > MAX_BYTES) throw new Error("File is larger than 25 MB.");
  const sha256 = createHash("sha256").update(file.buf).digest("hex");
  if (!opts.force) {
    const same = previousImport(sha256, courseId);
    if (same) {
      let planned: DocumentRecord["prep_planned"];
      try {
        const prep = same.course_id ? await planCoursePrep(same.course_id) : null;
        if (prep?.assessments.length) planned = { items: prep.assessments.length, tasks: prep.tasks.length };
      } catch (e) {
        console.error("[syllabus] prep plan", e); // changes nothing: the course offers Plan prep again
      }
      return { ...same, already_imported: true, ...(planned ? { prep_planned: planned } : {}) };
    }
  }
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const safe = file.filename.replace(/[^\w.\- ]+/g, "_").slice(-120) || "syllabus";
  const info = db()
    .prepare(`INSERT INTO documents (kind, course_id, filename, mime, size, path, sha256) VALUES ('syllabus', ?, ?, ?, ?, '', ?)`)
    .run(courseId, file.filename, file.mime, file.buf.length, sha256);
  const id = Number(info.lastInsertRowid);
  const stored = path.join(UPLOAD_DIR, `${id}-${safe}`);
  fs.writeFileSync(stored, file.buf);
  db().prepare(`UPDATE documents SET path = ? WHERE id = ?`).run(stored, id);

  try {
    const named = courseId ? repo.get<Course>("courses", courseId) : undefined;
    const hint = named ? courseTitle(named) : null;
    // The course it is for, when known before reading (named, or a code in the file name): its items
    // and rules go into the prompt so a second reading reuses titles and adds only new rules.
    const target = named ?? (courseId ? undefined : courseFromFilename(file.filename));
    const data = await extractSyllabus(file.buf, file.mime, file.filename, hint, target ? knownCourse(target.id) : null);
    const result = applySyllabus(data, file.filename, courseId);
    // Plan prep for what it found. A failure here keeps the import: the course offers Plan prep again.
    try {
      const prep = await planCoursePrep(result.course_id);
      result.prep_steps_created = prep.steps;
      result.prep_tasks_created = prep.tasks;
      result.prep_planned = prep.assessments;
    } catch (e) {
      console.error("[syllabus] prep plan", e);
      result.warnings = [...result.warnings, "Couldn't plan prep for this course yet. Use Plan prep on the course to try again."];
    }
    const course = repo.get<Course>("courses", result.course_id)!;
    const prepTasks = result.prep_tasks_created?.length ?? 0;
    const summary =
      `${courseTitle(course)}: ${result.course_created ? "new course, " : ""}` +
      `${result.assessments_created.length} assessments added, ${result.assessments_updated.length} updated, ${result.memories_created.length} facts remembered` +
      (result.prep_steps_created?.length ? `, ${prepTasks} prep ${prepTasks === 1 ? "task" : "tasks"} scheduled` : "") +
      (result.classes?.count ? `, ${result.classes.count} ${result.classes.count === 1 ? "class" : "classes"} on the calendar` : "");
    db().prepare(`UPDATE documents SET status = 'imported', course_id = ?, summary = ?, result = ? WHERE id = ?`).run(result.course_id, summary, JSON.stringify(result), id);
  } catch (e) {
    // A file of a type the importer can't read is not kept: it could never import, only be opened
    // again. One that failed for a passing reason (the assistant busy) stays for Import again.
    if (/unsupported file type/i.test(e instanceof Error ? e.message : "")) {
      fs.rmSync(stored, { force: true });
      db().prepare(`UPDATE documents SET path = '' WHERE id = ?`).run(id);
    }
    db().prepare(`UPDATE documents SET status = 'failed', error = ? WHERE id = ?`).run(importErrorSentence(e), id);
  }
  return getDocument(id)!;
}

const UNREADABLE = "The assistant couldn't read this file. Import it again, or export a clearer PDF.";

/**
 * Why an import failed, as the plain sentence stored on the document and shown everywhere (§6.7):
 * what happened and what to do, never a status code, an SDK message or a vendor name. University's
 * importProblem() maps rows stored before this and passes these sentences through.
 */
export function importErrorSentence(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
    return "The API key was rejected. Check it in Settings under Assistant.";
  if (e instanceof Anthropic.RateLimitError) return "The assistant is busy right now. Import it again in a minute.";
  if (e instanceof Anthropic.APIConnectionError) return "Couldn't reach the assistant. Check your connection and import it again.";
  if (e instanceof Anthropic.APIError) {
    if (e.status === 529 || /overloaded/i.test(e.message)) return "The assistant is busy right now. Import it again in a few minutes.";
    if (e.status === 401 || e.status === 403) return "The API key was rejected. Check it in Settings under Assistant.";
    return UNREADABLE;
  }
  const text = e instanceof Error ? e.message.trim() : "";
  if (/unsupported file type/i.test(text)) return "It isn't a PDF, Word file, photo or text. Export it as a PDF and import it again.";
  if (/larger than 25 MB/i.test(text)) return "It's over 25 MB. Split it, or export a smaller PDF.";
  if (/too long to extract/i.test(text)) return "It's too long to read in one pass. Import just the schedule and grading pages.";
  if (/overloaded|\b529\b/i.test(text)) return "The assistant is busy right now. Import it again in a few minutes.";
  if (/rate.?limit|\b429\b/i.test(text)) return "The assistant is busy right now. Import it again in a minute.";
  if (/^[A-Z][^—]*\.$/.test(text) && !/anthropic|\bAI\b|\bmodel\b|declined|parse/i.test(text)) return text;
  return UNREADABLE;
}

export function getDocument(id: number): DocumentRecord | undefined {
  return db().prepare(`SELECT * FROM documents WHERE id = ?`).get(id) as DocumentRecord | undefined;
}

export function listDocuments(courseId?: number): DocumentRecord[] {
  return (courseId
    ? db().prepare(`SELECT * FROM documents WHERE course_id = ? ORDER BY id DESC`).all(courseId)
    : db().prepare(`SELECT * FROM documents ORDER BY id DESC`).all()) as DocumentRecord[];
}

/** Absolute path of a stored upload, only if it really lives in the uploads folder. */
export function documentFilePath(doc: DocumentRecord): string | null {
  const p = path.resolve(doc.path);
  return p.startsWith(path.resolve(UPLOAD_DIR) + path.sep) && fs.existsSync(p) ? p : null;
}

/** Reverse an import: remove what it created and restore what it filled in. */
export function undoImport(docId: number): DocumentRecord | undefined {
  const doc = getDocument(docId);
  if (!doc || doc.status !== "imported" || !doc.result) return doc;
  const r = JSON.parse(doc.result) as ImportResult;
  db().transaction(() => {
    // Prep first: its tasks hang off the assessments removed below.
    removePrep(r.prep_steps_created ?? [], r.prep_tasks_created ?? []);
    for (const id of r.prep_planned ?? []) db().prepare(`UPDATE assessments SET prep_planned_at = NULL WHERE id = ?`).run(id);
    // Its to-dos go unless the student started or finished them, with the log line that added them.
    for (const id of r.tasks_created ?? [])
      if (db().prepare(`DELETE FROM tasks WHERE id = ? AND status = 'todo' AND started_at IS NULL`).run(id).changes)
        db().prepare(`DELETE FROM activity WHERE task_id = ? AND kind = 'task_created'`).run(id);
    for (const id of r.memories_created) repo.remove("memories", id);
    // Rules it took out (they repeated an item's date or weight) come back as they were, same id.
    const restore = db().prepare(
      `INSERT OR IGNORE INTO memories (id, type, content, importance, source, project_id, course_id, created_at, last_confirmed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const m of r.memories_removed ?? []) {
      const course = m.course_id != null && repo.get("courses", m.course_id) ? m.course_id : null;
      const project = m.project_id != null && repo.get("projects", m.project_id) ? m.project_id : null;
      restore.run(m.id, m.type, m.content, m.importance, m.source, project, course, m.created_at, m.last_confirmed);
    }
    for (const id of r.assessments_created) repo.remove("assessments", id);
    for (const u of r.assessments_updated) {
      const patch: Record<string, unknown> = Object.fromEntries(Object.entries(u.before).map(([k, v]) => [k, v ?? null]));
      // A restored date keeps its window (imports from before recorded none when it stayed the same).
      if ("due_at" in patch && !("due_window" in patch)) patch.due_window = repo.get<Assessment>("assessments", u.id)?.due_window ?? null;
      // Through updateEntity, so the item's prep moves back with its date (reconcilePrep).
      repo.updateEntity("assessments", u.id, patch);
    }
    if (r.course_created) {
      const hasOther = (db().prepare(`SELECT (SELECT COUNT(*) FROM assessments WHERE course_id = ?) + (SELECT COUNT(*) FROM tasks WHERE course_id = ?) AS n`).get(r.course_id, r.course_id) as { n: number }).n;
      if (!hasOther) repo.remove("courses", r.course_id);
    } else if (r.course_before) {
      repo.update("courses", r.course_id, Object.fromEntries(Object.entries(r.course_before).map(([k, v]) => [k, v ?? null])));
    }
    // Its classes follow the course as it is again: the earlier schedule and dates, or none.
    syncCourseClasses(r.course_id);
    db().prepare(`UPDATE documents SET status = 'undone' WHERE id = ?`).run(docId);
  })();
  return getDocument(docId);
}

