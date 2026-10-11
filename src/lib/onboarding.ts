import { db } from "./db";
import { DEFAULT_PROFILE, getProfile } from "./profile";
import { getSetting, list, setSetting, update } from "./repo";
import type { Course, Goal, Project } from "./types";

/*
 * The setup interview (/welcome): the assistant gets to know the person in one conversation and
 * files what it learns as profile, goals, projects, courses and memories. Its state lives in
 * settings.intake; the assistant marks topics covered with the update_intake tool.
 */

export const INTAKE_TOPICS = [
  { key: "about", label: "About you", hint: "Your name, what you study or do, and what your days look like" },
  { key: "priorities", label: "What matters most", hint: "The few things that matter in the next months, ranked" },
  { key: "commitments", label: "Commitments", hint: "Projects, courses, work and anything you've promised" },
  { key: "week", label: "Your week", hint: "Working hours, fixed commitments, days off" },
  { key: "energy", label: "Focus and energy", hint: "When you think best and how long you can focus" },
  { key: "pitfalls", label: "Where you get stuck", hint: "How you procrastinate or lose a week" },
  { key: "coaching", label: "How to push you", hint: "Blunt or gentle, how often, what not to do" },
] as const;

export type IntakeTopic = (typeof INTAKE_TOPICS)[number]["key"];
export const INTAKE_TOPIC_KEYS = INTAKE_TOPICS.map((t) => t.key) as unknown as readonly [IntakeTopic, ...IntakeTopic[]];

export type IntakeState = {
  /** new: never run. active: in progress. done: finished. skipped: the person said not now. */
  status: "new" | "active" | "done" | "skipped";
  covered: IntakeTopic[];
  started_at: string | null;
  finished_at: string | null;
  /** Run again after finishing once ("Run setup again"): it checks what's on file instead of skipping it. */
  rerun?: boolean;
  /** The topics what was on file answered when the interview started (topicsOnFile): all a first run's opening turn may cover. */
  on_file?: IntakeTopic[];
};

const KEY = "intake";
/** Set the first time Today sends a new system to /welcome, so it does that once. */
const PROMPTED_KEY = "intake_prompted_at";
const FRESH: IntakeState = { status: "new", covered: [], started_at: null, finished_at: null, rerun: false };

export function getIntake(): IntakeState {
  const raw = getSetting(KEY);
  if (!raw) return FRESH;
  try {
    return { ...FRESH, ...(JSON.parse(raw) as Partial<IntakeState>) };
  } catch {
    return FRESH;
  }
}

function save(s: IntakeState): IntakeState {
  setSetting(KEY, JSON.stringify(s));
  return s;
}

const now = () => new Date().toISOString();

/**
 * Start, or run again from the top (a finished or skipped interview starts over). Run again after
 * finishing, it is a re-run: the topics start uncovered and the assistant checks each against what's
 * on file instead of skipping what the context already answers.
 */
export function startIntake(): IntakeState {
  const s = getIntake();
  if (s.status === "active") return s;
  return save({
    status: "active",
    covered: [],
    started_at: now(),
    finished_at: null,
    rerun: s.status === "done" || !!s.finished_at,
    on_file: topicsOnFile(),
  });
}

/**
 * The topics what's on file already answers, as the assistant's context shows it: a name and an
 * "about"; an active goal; an active project, a course or a commitment memory; working hours, or
 * deep work and session length, changed from the defaults; a behavior_pattern memory (where they get
 * stuck); a preference memory (how to push them). Hours and focus left at the defaults answer
 * nothing: nobody set them.
 */
export function topicsOnFile(): IntakeTopic[] {
  const p = getProfile();
  const d = DEFAULT_PROFILE;
  const exists = (sql: string, ...args: string[]) => (db().prepare(`SELECT EXISTS (${sql}) AS x`).get(...args) as { x: number }).x === 1;
  // Course-linked memories are syllabus facts, not how the person works.
  const memory = (type: string) => exists(`SELECT 1 FROM memories WHERE type = ? AND course_id IS NULL`, type);
  const answered: Record<IntakeTopic, boolean> = {
    about: !!p.name.trim() && !!p.about.trim(),
    priorities: exists(`SELECT 1 FROM goals WHERE status = 'active'`),
    commitments: exists(`SELECT 1 FROM projects WHERE status = 'active'`) || exists(`SELECT 1 FROM courses`) || memory("commitment"),
    week: p.workday_start !== d.workday_start || p.workday_end !== d.workday_end,
    energy: p.deep_work !== d.deep_work || p.session_min !== d.session_min,
    pitfalls: memory("behavior_pattern"),
    coaching: memory("preference"),
  };
  return INTAKE_TOPIC_KEYS.filter((k) => answered[k]);
}

const labelsOf = (keys: readonly string[]) => INTAKE_TOPICS.filter((t) => keys.includes(t.key)).map((t) => t.label).join(", ");

export function skipIntake(): IntakeState {
  return save({ ...getIntake(), status: "skipped" });
}

/**
 * The person's messages since the interview (re)started. While its opening turn runs this is 1, the
 * "Start the setup interview." ask itself: nothing they said can have covered a topic yet.
 */
function messagesSinceStart(s: IntakeState): number {
  if (!s.started_at) return 0;
  const since = s.started_at.slice(0, 19).replace("T", " "); // SQLite's datetime('now') shape
  return (db().prepare(`SELECT COUNT(*) AS n FROM chat_messages WHERE role = 'user' AND created_at >= ?`).get(since) as { n: number }).n;
}

/**
 * Marks topics covered; `finished` ends the interview. On the opening turn the person hasn't
 * answered anything, so it never finishes, a first run's opening turn covers only what was on file
 * when it started (on_file), and a re-run's covers nothing: a topic counts once they confirm or
 * correct what's on file. `note` tells the assistant what was refused. Finishing links what setup
 * filed (linkSetup).
 */
export function updateIntake(covered: readonly string[], finished = false): IntakeState & { note?: string } {
  const s = getIntake();
  const opening = s.status === "active" && messagesSinceStart(s) === 1;
  const notes: string[] = [];
  const known = new Set<string>(INTAKE_TOPIC_KEYS);
  let adding = covered.filter((k) => known.has(k));
  if (opening && s.rerun && adding.length) {
    adding = [];
    notes.push("Not marked covered: on a re-run a topic counts once they confirm or correct what's on file.");
  } else if (opening) {
    const onFile: readonly string[] = s.on_file ?? topicsOnFile();
    const unanswered = adding.filter((k) => !onFile.includes(k));
    if (unanswered.length) {
      adding = adding.filter((k) => onFile.includes(k));
      notes.push(`Not marked covered: ${labelsOf(unanswered)}. Nothing on file answered ${unanswered.length === 1 ? "it" : "them"} before setup, and they haven't said anything yet.`);
    }
  }
  const finishing = finished && !opening;
  const next = [...new Set([...s.covered, ...adding])] as IntakeTopic[];
  if (finished && opening)
    notes.push(
      next.length === INTAKE_TOPICS.length
        ? "Not finished: they haven't said anything yet. Ask whether your summary of what's on file is right, and finish once they answer."
        : "Not finished: the interview has only just started. Ask your first question.",
    );
  // Keep the canonical order so the checklist and the prompt read the same way.
  next.sort((a, b) => INTAKE_TOPIC_KEYS.indexOf(a) - INTAKE_TOPIC_KEYS.indexOf(b));
  const saved = save({
    status: finishing ? "done" : s.status === "new" || s.status === "skipped" ? "active" : s.status,
    covered: next,
    started_at: s.started_at ?? now(),
    finished_at: finishing ? now() : s.finished_at,
    rerun: s.rerun ?? false,
    ...(s.on_file ? { on_file: s.on_file } : {}),
  });
  if (finishing) linkSetup();
  return notes.length ? { ...saved, note: notes.join(" ") } : saved;
}

export function finishIntake(): IntakeState {
  const s = save({ ...getIntake(), status: "done", finished_at: now() });
  linkSetup();
  return s;
}

/** Project kinds and the goal area each serves, for linking what setup filed. */
const KIND_AREA: Record<string, Goal["area"]> = { startup: "business", learning: "career", content: "brand", university: "education" };

/**
 * The safety net when setup finishes, so ranking and Goals see what the work is for: a project
 * with no goal joins the one active goal its kind serves (a startup the business goal, a university
 * project the education goal), and a course with no project joins the one active university
 * project. When more than one could fit, nothing is guessed (the interview asks). Returns how many
 * it linked.
 */
export function linkSetup(): { projects: number; courses: number } {
  const goals = list<Goal>("goals", "status = 'active'");
  const projects = list<Project>("projects", "status = 'active'");
  let linkedProjects = 0;
  for (const p of projects) {
    const area = KIND_AREA[p.kind];
    const fits = area && p.goal_id == null ? goals.filter((g) => g.area === area) : [];
    if (fits.length !== 1) continue;
    update("projects", p.id, { goal_id: fits[0].id });
    linkedProjects++;
  }
  const schools = projects.filter((p) => p.kind === "university");
  const loose = schools.length === 1 ? list<Course>("courses", "project_id IS NULL") : [];
  for (const c of loose) update("courses", c.id, { project_id: schools[0].id });
  return { projects: linkedProjects, courses: loose.length };
}

/**
 * First run: nothing is set up yet (no goals, projects, tasks or dated work such as an imported
 * syllabus's assessments) and the interview never ran, so Today sends the person to /welcome. Once:
 * after that redirect (markIntakePrompted), Today stays Today and offers setup in Worth a look.
 */
export function needsIntake(): boolean {
  if (getIntake().status !== "new" || getSetting(PROMPTED_KEY)) return false;
  const n = db()
    .prepare(
      `SELECT (SELECT COUNT(*) FROM goals) + (SELECT COUNT(*) FROM projects) + (SELECT COUNT(*) FROM tasks)
            + (SELECT COUNT(*) FROM assessments) AS n`,
    )
    .get() as { n: number };
  return n.n === 0;
}

/** Today sent the person to /welcome: it never does again. */
export function markIntakePrompted(): void {
  if (!getSetting(PROMPTED_KEY)) setSetting(PROMPTED_KEY, now());
}

/** The interview's instructions for this turn, with what's covered and what's left. */
export function intakeInstructions(): string {
  const s = getIntake();
  const left = INTAKE_TOPICS.filter((t) => !s.covered.includes(t.key));
  const done = INTAKE_TOPICS.filter((t) => s.covered.includes(t.key));
  const named = !!getProfile().name.trim();
  // A first run skips what's already known; a re-run exists to check it, so it goes through every topic.
  // What was known is what was on file when it started: the profile's default hours answer nothing.
  const onFile = labelsOf(s.on_file ?? topicsOnFile());
  const known = s.rerun
    ? `- RE-RUN: they finished setup before and started it again because something changed. Go through the topics in order: for each, restate in one line what's on file (from the context) and ask what changed. Mark a topic covered only after they confirm or correct it, never on the turn you restate it. Change what's on file with update_profile, update_goal, update_project and update_memory rather than filing duplicates.`
    : `- Skip anything the context already answers, and anything they've already told you. If they answer several topics at once, take all of it. On file before setup: ${onFile || "nothing"}. Working hours and focus still at the defaults were never set, so they answer nothing.`;
  return `SETUP INTERVIEW. You're getting to know the user so every later recommendation fits their real life. This is a conversation, not a form.
- Ask one question per message, short and specific. Before it, react to what they just said in a sentence: reflect it back, or notice something worth noticing. No lists of questions, no preamble.
${known}
${named ? "" : "- Their name isn't on file: About you starts by asking what to call them; save it with update_profile.\n"}- File what you learn as you go, before you ask the next question: update_profile (name, a two-to-four sentence "about" summary in the second person, working hours, deep-work time, session length), create_goal for each priority (priority from their ranking, an area, a target date if they gave one), create_project and create_course for commitments (a course's code as code and its name only if they gave one, else the code again, which a syllabus import replaces; target_grade in percent when they state a grade goal, e.g. an A- average is 80, a B+ 77, on every course it covers; point them to University to import syllabi), create_memory for preferences, constraints, how they get stuck (behavior_pattern) and how they want to be pushed (preference, importance 0.9). Then call update_intake with the topics this turn covered.
- Link every commitment to the goal it serves, so ranking and Goals count the work: pass goal_id to create_project when the goal exists, and right after create_goal call update_project with goal_id for each project filed before it. Courses reach a goal through one university project: when they study, create it once (kind university, goal_id their education goal) and pass its id as project_id to create_course; courses already on file join it when setup finishes. When a project could serve two goals, ask which.
- When something is vague, ask the one follow-up that would change a recommendation; otherwise move on.
- When every topic is covered, or they want to stop: summarize what you learned in four to six short bullets. Set each project's next step with update_project (next_action). Then file the single thing to do first as a task with create_task, linked (goal_id, and project_id or course_id), with estimate_min and scheduled_for the day they'll do it, and say what it is and why it comes first. If they have classes or a work schedule, mention that Calendar connects their school or Google calendar (an ICS link) so their free time is counted around it. Call update_intake with finished true, and tell them they can correct anything on the Memory page.
Topics covered: ${done.length ? done.map((t) => t.label).join(", ") : "none yet"}.
Topics left, in order: ${left.length ? left.map((t) => `${t.label} (${t.hint.toLowerCase()})`).join("; ") : "none: wrap up now"}.`;
}

