import { db } from "./db";
import { fitnessSummary } from "./fitness";
import { activeSession } from "./focus";
import { habitStatuses } from "./habits";
import { leadItem, unplannedSoon } from "./lead";
import { listNotifications } from "./notify";
import { getIntake, INTAKE_TOPICS } from "./onboarding";
import { detectPatterns } from "./patterns";
import { ensurePrepFresh } from "./prep";
import { avoidedTasks, gradeSummary, neglectedGoals, readyNow, scoreTasks } from "./priority";
import { eventsBetween, getPlan, list, pendingActions } from "./repo";
import { getProfile, rankingInputs } from "./profile";
import { sampleStatus } from "./seed";
import { tidyImports } from "./syllabus-rules";
import { addDays, isoDate } from "./time";
import type { Assessment, ContentItem, Course, Experiment, Goal, Project, Skill } from "./types";

export type Deadline = {
  kind: "task" | "assessment";
  id: number;
  title: string;
  due: string;
  context: string | null;
  weight?: number | null;
  /** A task's assessment, so a list can fold the task into its assessment's row. */
  assessment_id?: number | null;
  /** An assessment's range when its date is provisional ("2026-10-19/2026-10-23", lib/syllabus). */
  window?: string | null;
};

/** Everything the dashboard and the AI need to know about "right now". */
export function buildSnapshot(now = new Date()) {
  ensurePrepFresh(now); // rolling prep without the scheduler: at most once an hour
  tidyImports(); // once per database: rules that only copied an item's date, past items an import marked done (lib/syllabus-rules)
  const today = isoDate(now);
  const profile = getProfile();
  const intake = getIntake();
  const { day, freeWindow, availableMin, energy } = rankingInputs(now);
  const scored = scoreTasks({ now, availableMin, energy });
  const horizon = isoDate(addDays(now, 14)) + "T23:59";

  // This term's courses: added in the last four months, or with dated work from six weeks ago on, or
  // open tasks. Past terms' courses stay on University and in get_courses, not in every snapshot
  // (Today's grade signals, the assistant's context).
  const courses = list<Course>(
    "courses",
    `created_at >= datetime('now', '-120 days')
       OR id IN (SELECT course_id FROM assessments WHERE due_at >= ?)
       OR id IN (SELECT course_id FROM tasks WHERE course_id IS NOT NULL AND status IN ('todo','in_progress'))`,
    [isoDate(addDays(now, -45))],
    "name ASC",
  );
  const courseById = new Map(courses.map((c) => [c.id, c]));
  // Items past their date that nobody marked done are kept for a month (the context asks about
  // them), not for every term since.
  const assessments = list<Assessment>(
    "assessments",
    "status = 'upcoming' AND due_at IS NOT NULL AND due_at >= ? AND due_at <= ?",
    [isoDate(addDays(now, -30)), horizon],
    "due_at ASC",
  );

  const deadlines: Deadline[] = [
    ...scored
      .filter((t) => t.deadline && t.deadline <= horizon)
      .map((t) => ({
        kind: "task" as const,
        id: t.id,
        title: t.title,
        due: t.deadline!,
        context: t.project_name ?? t.course_name ?? null,
        assessment_id: t.assessment_id,
      })),
    ...assessments.map((a) => {
      const c = courseById.get(a.course_id);
      return {
        kind: "assessment" as const,
        id: a.id,
        title: `${a.kind[0].toUpperCase() + a.kind.slice(1)}: ${a.title}`,
        due: a.due_at!,
        context: c ? c.code ?? c.name : null,
        weight: a.weight,
        window: a.due_window ?? null,
      };
    }),
  ].sort((a, b) => a.due.localeCompare(b.due));

  const dueToday = scored.filter((t) => isDueToday(t, today));

  const goals = list<Goal>("goals", "status = 'active'", [], "priority ASC, id ASC");
  const projects = list<Project>("projects", "status = 'active'", [], "priority ASC, id ASC");

  // Today's "Last 7 days" (rolling), the same window as fitness.workoutsThisWeek.
  const stats = weeklyStats(7);
  const fit = fitnessSummary(now);

  return {
    now: now.toISOString(),
    today,
    profile,
    day,
    /** The current free window from the calendar; the Now block's fit strip and ranking use it. */
    freeWindow,
    /** The free minutes the ranking used: the manual value if set and unexpired, else the free window. */
    availableMin,
    // Never a task of an archived or done project (shelved), as on the Now block and Up next.
    next: readyNow(scored).at(0) ?? null,
    topTasks: scored.slice(0, 12),
    openTaskCount: scored.length,
    dueToday,
    deadlines,
    events: eventsBetween(today, isoDate(addDays(now, 3))),
    plan: getPlan(today) ?? null,
    goals,
    projects,
    grades: courses.map((c) => gradeSummary(c)),
    avoided: avoidedTasks(3),
    neglected: neglectedGoals(7),
    patterns: detectPatterns(7),
    habits: habitStatuses(now),
    focus: activeSession(),
    fitness: { daysSinceWorkout: fit.daysSinceWorkout, workoutsThisWeek: fit.workoutsThisWeek, minutesThisWeek: fit.minutesThisWeek, lastWorkout: fit.lastWorkout },
    content: {
      counts: db().prepare(`SELECT status, COUNT(*) n FROM content_items GROUP BY status`).all() as { status: string; n: number }[],
      // The next two weeks and the last two (behind schedule), without scripts: the counts cover the rest.
      upcoming: db()
        .prepare(
          `SELECT ${UPCOMING_CONTENT.join(", ")} FROM content_items
            WHERE status != 'published' AND publish_date IS NOT NULL AND publish_date >= ? AND publish_date <= ?
            ORDER BY publish_date ASC LIMIT 20`,
        )
        .all(isoDate(addDays(now, -14)), horizon) as UpcomingContent[],
    },
    experiments: list<Experiment>("experiments", "status = 'running'", [], "id DESC"),
    skills: list<Skill>("skills", "level < target_level", [], "target_level - level DESC").slice(0, 6),
    notifications: listNotifications(20),
    stats,
    pending: pendingActions(),
    /** Load sample data applies when `empty` (a truly empty database), Remove sample data when `loaded` (seed.ts). */
    sample: sampleStatus(),
    /** The graded item the Now block leads with when no task does (lib/lead). */
    lead: leadItem(now, assessments, courses),
    /** Items in the next two weeks with no prep plan yet (Worth a look). */
    unplannedPrep: unplannedSoon(now),
    /** How far setup has got: Today's first run hides Import syllabus once there are assessments, and Worth a look offers the interview. */
    setup: {
      courses: db().prepare(`SELECT COUNT(*) FROM courses`).pluck().get() as number,
      assessments: db().prepare(`SELECT COUNT(*) FROM assessments`).pluck().get() as number,
      intake: { status: intake.status, covered: intake.covered.length, topics: INTAKE_TOPICS.length },
    },
  };
}

/** The content fields Today and the assistant read; never the script or notes. */
const UPCOMING_CONTENT = ["id", "title", "platform", "status", "publish_date", "project_id"] as const;
type UpcomingContent = Pick<ContentItem, (typeof UPCOMING_CONTENT)[number]>;

export type Snapshot = ReturnType<typeof buildSnapshot>;

/**
 * For today: due or planned on or before today, unless moved to a later day. Not today on an
 * overdue task sets its Do on day to tomorrow, so it waits for that day like any other task. Dates
 * may carry a time ("2026-10-08T14:00"); the day is compared, as /api/shell's count does.
 */
export function isDueToday(t: { deadline: string | null; scheduled_for: string | null }, today: string): boolean {
  const scheduled = t.scheduled_for?.slice(0, 10) ?? null;
  if (scheduled && scheduled > today) return false;
  return (!!t.deadline && t.deadline.slice(0, 10) <= today) || (!!scheduled && scheduled <= today);
}

/**
 * The last `days` days, rolling: Today's "Last 7 days" and the assistant's weekly statistics tool.
 * Never call it "This week", which is Monday to Sunday (DESIGN §6.3).
 */
export function weeklyStats(days = 7) {
  const since = `-${days} days`;
  const count = (kind: string) =>
    (db().prepare(`SELECT COUNT(*) n FROM activity WHERE kind = ? AND created_at >= datetime('now', ?)`).get(kind, since) as { n: number }).n;
  const byProject = db()
    .prepare(
      `SELECT COALESCE(p.name, 'Unassigned') AS project, SUM(a.kind = 'task_completed') AS completed, COALESCE(SUM(a.minutes),0) AS minutes
       FROM activity a LEFT JOIN projects p ON p.id = a.project_id
       WHERE a.kind IN ('task_completed','time_logged') AND a.created_at >= datetime('now', ?)
       GROUP BY project ORDER BY minutes DESC`,
    )
    .all(since) as { project: string; completed: number; minutes: number }[];
  const completed = count("task_completed");
  // Added: by hand or the assistant (task_created) and prep steps that became tasks (prep_scheduled).
  const created = count("task_created") + count("prep_scheduled");
  const deferred = count("task_deferred");
  return {
    days,
    completed,
    created,
    deferred,
    completionRatio: created ? Math.round((completed / created) * 100) : null,
    byProject,
  };
}

