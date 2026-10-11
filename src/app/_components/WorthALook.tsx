"use client";

import { useRouter } from "next/navigation";
import { signalActions } from "@/components/assistant/signalActions";
import { useAssistantOffline } from "@/components/assistant/store";
import { SignalRow, type SignalAction, type SignalKind } from "@/components/assistant/SignalRow";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { quoted } from "@/components/ui/utils";
import { monthDay, parseUtc, pluralize } from "@/lib/format";
import type { Snapshot } from "@/lib/snapshot";
import { workoutPlannedToday } from "@/lib/workout";
import { dayFrom, dayOf, daysFromToday } from "./days";

/*
 * Worth a look (§5.1): at most three things that are not tasks but deserve a glance: setup not
 * finished (or never run with no goals), graded work in the next two weeks with no prep plan, the
 * engine's non-task patterns, goals with no progress, a workout gap of 5+ days, a stale experiment,
 * a grade at risk, a video behind schedule. Task-linked signals annotate their rows instead, the
 * added-versus-done count is the Last 7 days StatLine's, and a video's stage or a course's needed
 * average that Coming up already shows stays there (law 5). Hidden when there is nothing. Each
 * row's actions come from signalActions (§4.19), so a signal does the same thing here as on Review
 * and in the Inbox; an assistant action puts its prompt in the Assistant composer, unsent.
 */

type Signal = { key: string; kind: SignalKind; title: string; detail?: string; actions: SignalAction[] };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Friday" within the last week, else "Oct 2". */
function whenWord(day: string, now: Date): string {
  const d = new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
  const ago = -daysFromToday(day, now);
  if (ago === 0) return "today";
  if (ago === 1) return "yesterday";
  if (ago < 7) return WEEKDAYS[d.getDay()];
  return monthDay(d, now);
}

const DAY_MS = 86_400_000;
/** Whole days since an instant, floored: the rule behind Goals' "Stalled, 15 days" (lib/health.ts). */
const daysSince = (instant: string, now: Date) => Math.floor((now.getTime() - parseUtc(instant).getTime()) / DAY_MS);

/** What the page already says: Coming up's video stage and a course's needed average, and the Now block's graded item. */
type Shown = { content: ReadonlySet<number>; grades: ReadonlySet<number>; lead: boolean };

/** The rows, at most three, one source at a time (exported for tests). */
export function signals(s: Snapshot, now: Date, shown: Shown, go: (href: string) => void, offline: boolean): Signal[] {
  /** The shared verbs for a signal on Today (signalActions, §4.19). */
  const verbs = (kind: SignalKind, ctx: Omit<Parameters<typeof signalActions>[1], "go" | "surface"> = {}): SignalAction[] =>
    signalActions(kind, { ...ctx, go, surface: "today" });
  // One bucket per source; the three shown take one from each source in turn, so five neglected
  // goals never crowd out a workout gap.
  const sources: Signal[][] = [];
  let out: Signal[] = [];
  const next = () => {
    out = [];
    sources.push(out);
  };
  next();

  // The way back to setup: an interview left with Finish later, or never run while the assistant
  // knows no goals (a syllabus import alone sends no one to /welcome). Skipped or done: nothing.
  const intake = s.setup?.intake;
  if (intake?.status === "active")
    out.push({
      key: "setup",
      kind: "setup",
      title: "Setup isn't finished.",
      detail: `${intake.covered} of ${intake.topics} topics covered.`,
      actions: verbs("setup", { resume: true }),
    });
  else if (intake?.status === "new" && !s.goals.length && !offline)
    out.push({
      key: "setup",
      kind: "setup",
      title: "The assistant doesn't know what matters to you yet.",
      detail: "Setup takes about ten minutes and files your goals, projects and how you work.",
      actions: verbs("setup"),
    });

  next();
  // Graded work in the next two weeks with no prep plan; the Now block's item already says so for itself.
  const unplanned = (s.unplannedPrep ?? []).filter((a) => !(shown.lead && a.id === s.lead?.id));
  if (unplanned.length) {
    const courses = new Set(unplanned.map((a) => a.course_id)).size;
    out.push({
      key: "prep",
      kind: "unplanned_prep",
      title: `${pluralize(unplanned.length, shown.lead ? "more item" : "item")} due in the next two weeks ${unplanned.length === 1 ? "has" : "have"} no prep plan.`,
      detail: courses > 1 ? `In ${pluralize(courses, "course")}.` : undefined,
      actions: verbs("unplanned_prep"),
    });
  }

  next();
  for (const p of s.patterns) {
    // Task-linked patterns annotate their rows; "43 tasks added, 14 done" is the Last 7 days StatLine.
    if (p.task_id || p.kind === "task_hoarding") continue;
    out.push({ key: `p-${p.kind}`, kind: p.kind, title: `${p.title}.`, detail: p.nudge, actions: verbs(p.kind, { title: p.title }) });
  }

  next();
  for (const g of s.neglected) {
    // The same day count as the goal's "Stalled, 15 days" on Goals, so the two pages agree.
    const days = g.last_done ? daysSince(g.last_done, now) : null;
    out.push({
      key: `g-${g.id}`,
      kind: "neglected_goal",
      title:
        days != null ? `${quoted(g.title)} has had no progress in ${pluralize(days, "day")}.` : `No task toward ${quoted(g.title)} is done yet.`,
      actions: verbs("neglected_goal", { goal: g.title }),
    });
  }

  next();
  const gap = s.fitness.daysSinceWorkout;
  // A workout already on today's plan (the spine's Gym block) answers the gap.
  if (gap != null && gap >= 5 && !workoutPlannedToday(s, now)) {
    const last = s.fitness.lastWorkout;
    out.push({
      key: "workout",
      kind: "workout_gap",
      title: `No workout in ${pluralize(gap, "day")}.`,
      detail: last ? `Last: ${last.title ?? "a workout"}, ${whenWord(last.date, now)}.` : undefined,
      actions: verbs("workout_gap"),
    });
  }

  next();
  for (const e of s.experiments) {
    const started = dayOf(e.started_at);
    if (!started || e.result) continue;
    const ran = -daysFromToday(started, now);
    if (ran <= 14) continue;
    out.push({
      key: `e-${e.id}`,
      kind: "stale_experiment",
      title: `An experiment has run ${pluralize(ran, "day")} with no result.`,
      detail: e.hypothesis,
      actions: verbs("stale_experiment", { projectId: e.project_id }),
    });
  }

  next();
  for (const g of s.grades) {
    // Coming up's "need 75.4% average" on the course's soonest assessment already says it.
    if (shown.grades.has(g.course.id)) continue;
    if (g.current == null || g.neededForTarget == null || g.remainingWeight <= 0) continue;
    if (g.neededForTarget - g.current < 5) continue;
    const code = g.course.code ?? g.course.name;
    out.push({
      key: `grade-${g.course.id}`,
      kind: "grade_risk",
      title: `${code} needs ${Math.round(g.neededForTarget * 10) / 10}% on the remaining ${g.remainingWeight}%.`,
      detail: `You're at ${Math.round(g.current * 10) / 10}% against a target of ${g.course.target_grade}%.`,
      actions: verbs("grade_risk", { courseId: g.course.id }),
    });
  }

  next();
  const soon = dayFrom(now, 7);
  for (const c of s.content.upcoming) {
    const day = dayOf(c.publish_date);
    if (!day || day > soon || shown.content.has(c.id) || !["idea", "scripting"].includes(c.status)) continue;
    out.push({
      key: `c-${c.id}`,
      kind: "content_behind",
      title: `${quoted(c.title)} publishes in ${pluralize(Math.max(0, daysFromToday(day, now)), "day")} and has no script yet.`,
      actions: verbs("content_behind", { contentId: c.id }),
    });
  }

  const picked: Signal[] = [];
  for (let round = 0; picked.length < 3 && sources.some((list) => list.length > round); round++)
    for (const list of sources) if (list[round] && picked.length < 3) picked.push(list[round]);
  return picked;
}

export type WorthALookProps = {
  snapshot: Snapshot;
  now: Date;
  /** Content items Coming up already shows with their stage. */
  contentShown: ReadonlySet<number>;
  /** Courses whose needed average Coming up already shows. */
  gradeShown: ReadonlySet<number>;
  /** The Now block leads with snapshot.lead (its item variant), so the unplanned-prep count leaves it out. */
  leadShown?: boolean;
  className?: string;
};

export function WorthALook({ snapshot, now, contentShown, gradeShown, leadShown = false, className }: WorthALookProps) {
  const router = useRouter();
  const offline = useAssistantOffline();
  const list = signals(snapshot, now, { content: contentShown, grades: gradeShown, lead: leadShown }, (href) => router.push(href), offline);
  if (!list.length) return null;
  return (
    <section aria-labelledby="worth-title" className={className}>
      <SectionHeader id="worth-title" title="Worth a look" />
      <div className="flex flex-col gap-0.5">
        {list.map((sig) => (
          <SignalRow key={sig.key} kind={sig.kind} title={sig.title} detail={sig.detail} actions={sig.actions} className="-mr-3 -ml-2" />
        ))}
      </div>
    </section>
  );
}

