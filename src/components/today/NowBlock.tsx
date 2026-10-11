"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  Ellipsis,
  ListChecks,
  ListTree,
  MessageSquare,
  PenLine,
  Play,
  Plus,
  RotateCw,
  SkipForward,
  Undo2,
  Upload,
} from "lucide-react";
import { OFFLINE_REASON, useAssistantOffline } from "@/components/assistant/store";
import { OFFLINE_HINT, useShell } from "@/components/shell/useShell";
import { DatePopover } from "@/components/task/DatePicker";
import type { AnyTask } from "@/components/task/options";
import { usePanel } from "@/components/shell/Inspector";
import { Button, DemotePrimary, IconButton, SplitButton, buttonClass } from "@/components/ui/Button";
import { Icon, StopFilled } from "@/components/ui/glyphs";
import { Menu, MenuItem, MenuNote, MenuSeparator } from "@/components/ui/Menu";
import { Skeleton } from "@/components/ui/States";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx, lastInput, quoted, raisedPlane } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import { coverSlot, hoursOf, normalizeHm, workdayOf, type WorkingHours } from "@/lib/day";
import { freeWindow as computeWindow, planCommitments, type TimedEvent } from "@/lib/freewindow";
import { fmtDuration, fmtRange, fmtTime, fmtTimer, monthDay, pluralize, positiveReasons, reasonSentence, weekdayMonthDay } from "@/lib/format";
import { ariaKeyShortcuts, useIsMac, useShortcut } from "@/lib/keys";
import type { LeadItem } from "@/lib/lead";
import { leadDueToday, leadOpenToday, leadOutranks } from "@/lib/lead-rule";
import { usePhone } from "@/lib/usePhone";
import type { Snapshot } from "@/lib/snapshot";
import { addDays, isoDate, parseDate } from "@/lib/time";
import type { PlanBlock, ScoredTask, ShellData } from "@/lib/types";
import { useTodayActions } from "./actions";
import { computeFit, dayPhrase, MIN_SLOT, nextEventAfter, rankedFor, rankingFree, whenPhrase, type Fit, type FocusInfo } from "./fit";
import { FitsPopover, tasksThatFit } from "./FitsPopover";
import { FitStrip } from "./FitStrip";
import { RankingPopover } from "./RankingPopover";

/*
 * NowBlock (docs/DESIGN.md §4.18): the one task to do now, why it ranks first, and whether it
 * fits before the next commitment. The page's only raised in-flow element and only display type.
 * Start, Done and Not today each take one action; Done holds "Undo" for 1.5s, then the block
 * crossfades (150ms) to the next task, and only when the Now task changes.
 */

/** The snapshot fields the Now block reads (GET /api/dashboard). */
export type NowSnapshot = Pick<
  Snapshot,
  | "next"
  | "topTasks"
  | "plan"
  | "events"
  | "freeWindow"
  | "availableMin"
  | "day"
  | "profile"
  | "deadlines"
  | "goals"
  | "openTaskCount"
  | "focus"
> &
  /**
   * Whether Load sample data applies (seed.ts sampleStatus); the graded item to lead with when no
   * task does (lib/lead); how far setup has got. Left out, none of them is offered.
   */
  Partial<Pick<Snapshot, "sample" | "lead" | "setup">>;

/** The shell fields it reads (GET /api/shell). Fresher than the snapshot for focus and the ranking's free window. */
export type NowShell = Pick<ShellData, "focus" | "doneToday" | "hasApiKey" | "freeWindow">;

export type NowBlockProps = {
  snapshot: NowSnapshot;
  /** Defaults to useShell(). Pass null to read focus from the snapshot only. */
  shell?: NowShell | null;
  /** A fixed clock (specimens). Defaults to the live clock: every 30s, every second while focusing. */
  now?: Date;
  /** "Review today" in the all-done state; the page owns that dialog. */
  onReviewToday?: () => void;
  /** Binds F, X, T and W on the page scope. Default true; specimens turn it off. */
  shortcuts?: boolean;
  className?: string;
};

const HOLD_MS = 1500;
const COMPLETE_KEYS = "mod+shift+enter";
const STOP_KEYS = "mod+shift+.";
const AVOIDANCE = 3;
/** The shortest session the block offers when the window is too short to trim to (FitsPopover's floor). */
const MIN_SESSION = 5;
const EMPTY: readonly number[] = [];

// ---------- Skip (client-side, cleared on refresh) ----------

let skipped: readonly number[] = EMPTY;
const skipListeners = new Set<() => void>();
const subscribeSkips = (l: () => void) => {
  skipListeners.add(l);
  return () => void skipListeners.delete(l);
};
function skip(id: number) {
  skipped = [...skipped, id];
  skipListeners.forEach((l) => l());
}

// ---------- Which task is Now ----------

type NowPick = { task: AnyTask; planned: PlanBlock | null; focus: FocusInfo | null };

const isOpen = (t: Pick<AnyTask, "status">) => t.status === "todo" || t.status === "in_progress";

/**
 * A focus session's task first (it is happening now), then a plan block spanning now whose task is
 * open (the plan wins), then the engine's top task. Skipped, deferred and blocked tasks never lead.
 */
function pickNow(s: NowSnapshot, focus: FocusInfo | null, focusTitle: string | null, skips: readonly number[], now: Date): NowPick | null {
  const today = isoDate(now);
  const open = [s.next, ...s.topTasks].filter((t): t is ScoredTask => !!t && isOpen(t));
  const byId = new Map(open.map((t) => [t.id, t]));
  if (focus?.task_id != null) {
    const task: AnyTask = byId.get(focus.task_id) ?? syntheticTask(focus.task_id, focusTitle, focus.planned_min);
    return { task, planned: null, focus };
  }
  const hm = fmtTime(now);
  // A planned task leads only when it could lead on its own: open, not blocked, not shelved (its
  // project archived or done since the plan was made), not skipped and not moved to a later day.
  const block = s.plan?.blocks.find((b) => {
    const bt = b.task_id != null ? byId.get(b.task_id) : undefined;
    return (
      !!bt &&
      b.start <= hm &&
      hm < b.end &&
      !bt.blocked &&
      !bt.shelved &&
      !skips.includes(bt.id) &&
      !(bt.scheduled_for && bt.scheduled_for.slice(0, 10) > today)
    );
  });
  if (block) return { task: byId.get(block.task_id!)!, planned: block, focus: null };
  // Never work from an archived or done project (shelved): it stays on its project and in Tasks.
  const task = open.find((t) => !t.blocked && !t.shelved && !skips.includes(t.id) && !(t.scheduled_for && t.scheduled_for.slice(0, 10) > today));
  // A graded item nothing on the list moves yet can matter more than the engine's top task, on its
  // due day too: then it leads (the item variant) and the task waits in Up next (lib/lead-rule, the
  // rule the free-window nudge reads). A running session or a plan slot never yields.
  if (task && leadOutranks(s.lead, task)) return null;
  return task ? { task, planned: null, focus: null } : null;
}

/**
 * True when the Now block shows the graded item rather than a task or an empty state: no task
 * leads, and the item still needs a plan, or nothing is done today yet (so "You're clear for today"
 * would say nothing), or it is due today with nothing on the list toward it (lib/lead-rule), so the
 * day isn't clear. Today's Worth a look and Coming up read it so the item shows once per page.
 */
export function showsLead(s: Pick<NowSnapshot, "lead">, nowTaskId: number | null, doneToday: number, now?: Date): boolean {
  const lead = s.lead;
  return nowTaskId == null && !!lead && (lead.plannable || doneToday === 0 || (!!now && leadOpenToday(lead, now)));
}

/**
 * The Now task's own later plan block when it shapes the free window: the window stops where the
 * block starts, or starts where it ends. The server's window holds the block (it ranks every task,
 * and for the others the slot is taken), while the Now block's fit frees it (starting now is its
 * slot), so the two would name different free times; the eyebrow names the slot instead (§4.18).
 */
function shapingSlot(
  s: NowSnapshot,
  taskId: number,
  commitments: readonly TimedEvent[],
  openIds: ReadonlySet<number>,
  now: Date,
  hours: WorkingHours,
): PlanBlock | null {
  const clock = fmtTime(now);
  const startOf = (b: PlanBlock) => normalizeHm(b.start) ?? "";
  const slot = (s.plan?.blocks ?? []).filter((b) => b.task_id === taskId && startOf(b) > clock).sort((a, b) => startOf(a).localeCompare(startOf(b)))[0];
  if (!slot) return null;
  const held = [...s.events, ...planCommitments(s.plan?.blocks, isoDate(now), now, (id) => !openIds.has(id))];
  const withSlot = computeWindow(held, now, hours);
  const freed = computeWindow(commitments, now, hours);
  return withSlot?.start === freed?.start && withSlot?.end === freed?.end ? null : slot;
}

/** A running session's task that is not among the ranked tasks: enough to show and complete it. */
function syntheticTask(id: number, title: string | null, planned: number | null): AnyTask {
  return {
    id,
    title: title ?? "Focus session",
    description: null,
    project_id: null,
    goal_id: null,
    course_id: null,
    assessment_id: null,
    category: null,
    priority: 3,
    deadline: null,
    scheduled_for: null,
    estimate_min: planned,
    difficulty: null,
    energy: null,
    status: "in_progress",
    depends_on: null,
    recurrence: null,
    ai_notes: null,
    reschedule_count: 0,
    started_at: null,
    completed_at: null,
    created_at: "",
    updated_at: "",
  };
}

// ---------- Small helpers ----------


/**
 * The weekend item of Not today's menu: on a weekday the coming Saturday ("This weekend"); on the
 * weekend itself the next one ("Next weekend", Saturday a week on), never tomorrow, which the main
 * click already is.
 */
export function weekendDefer(now: Date): { label: string; days: number } {
  const day = now.getDay();
  if (day === 6) return { label: "Next weekend", days: 7 };
  if (day === 0) return { label: "Next weekend", days: 6 };
  return { label: "This weekend", days: 6 - day };
}
/** Days from today to next Monday. */
const toNextWeek = (now: Date) => (8 - now.getDay()) % 7 || 7;
/** "Sat Oct 17": the day a menu item would move the task to. */
const dayAhead = (now: Date, days: number) => weekdayMonthDay(addDays(now, days));

/** "Quiz 3" from the snapshot's "Quiz: Quiz 3" (§5.1: titles are cleaned). */
const cleanTitle = (title: string) => title.replace(/^(?:Exam|Quiz|Assignment|Project|Presentation|Lab|Test|Midterm|Final):\s*/i, "");

/**
 * The id of the task the Now block shows, for the page: DaySpine's `nowTaskId` and Up next's
 * exclusion use it so the Now task appears once per page. Same rules and skips as the block.
 */
export function useNowTaskId(snapshot: NowSnapshot, shell?: NowShell | null): number | null {
  const liveShell = useShell();
  const sh = shell === undefined ? liveShell : shell;
  const focus = sh ? sh.focus : snapshot.focus;
  const now = useNow();
  const skips = useSyncExternalStore(subscribeSkips, () => skipped, () => EMPTY);
  if (!now) return snapshot.next?.id ?? null;
  const info = focus ? { task_id: focus.task_id, started_at: focus.started_at, planned_min: focus.planned_min } : null;
  return pickNow(snapshot, info, focus?.task_title ?? null, skips, now)?.task.id ?? null;
}

// ---------- The block ----------

/** The Now block for Today. Every variant in §4.18 is chosen from the snapshot, the shell and the clock. */
export function NowBlock({ snapshot: s, shell: shellProp, now: fixedNow, onReviewToday, shortcuts = true, className }: NowBlockProps) {
  const liveShell = useShell();
  const shell = shellProp === undefined ? liveShell : shellProp;
  const focusSession = shell ? shell.focus : s.focus;
  const live = useNow(focusSession ? 1000 : 30_000);
  const now = fixedNow ?? live;
  const actions = useTodayActions();
  const offline = useAssistantOffline();
  // Below 768px the primary becomes the 48px full-width xl.
  const mobile = usePhone();
  const mac = useIsMac();
  const skips = useSyncExternalStore(subscribeSkips, () => skipped, () => EMPTY);
  const titleId = useId();
  const noteId = useId();
  // Law 3: an open Inspector carries its own primary (Start focus), so the block's steps down.
  const panelOpen = usePanel().kind != null;

  // Done: strike the title and hold "Undo" for 1.5s, then complete. Leaving the page completes at once.
  const [holding, setHolding] = useState<AnyTask | null>(null);
  const hold = useRef<{ task: AnyTask; timer: number } | null>(null);
  const latestActions = useRef(actions);
  useEffect(() => {
    latestActions.current = actions;
  });
  useEffect(
    () => () => {
      if (!hold.current) return;
      window.clearTimeout(hold.current.timer);
      latestActions.current.complete(hold.current.task);
    },
    [],
  );
  const markDone = (t: AnyTask) => {
    const timer = window.setTimeout(() => {
      hold.current = null;
      setHolding(null);
      latestActions.current.complete(t);
    }, HOLD_MS);
    hold.current = { task: t, timer };
    setHolding(t);
  };
  const undoDone = () => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
    setHolding(null);
  };

  const [fitsOpen, setFitsOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const stripRef = useRef<HTMLDivElement>(null);
  const deferRef = useRef<HTMLButtonElement>(null);

  // ----- The model -----
  const hours = hoursOf(s.profile);
  const focusInfo: FocusInfo | null = focusSession
    ? { task_id: focusSession.task_id, started_at: focusSession.started_at, planned_min: focusSession.planned_min }
    : null;
  const pick = now ? pickNow(s, focusInfo, focusSession?.task_title ?? null, skips, now) : null;
  const task = holding ?? pick?.task ?? null;
  const ownPick = pick && task && pick.task.id === task.id ? pick : null;
  // A planned block proposes no more than the time left in its slot. With under 15 minutes left the
  // slot no longer leads: the eyebrow falls back to "Ranked for …" and the fit trims the session to
  // the free time (down to 10 minutes); in a shorter window the primary offers what fits instead.
  const slotLeft = now && ownPick?.planned ? minutesUntil(ownPick.planned.end, now) : null;
  const planned = slotLeft != null && slotLeft < MIN_SLOT ? null : (ownPick?.planned ?? null);
  const focus = ownPick?.focus ?? null;
  // Outside working hours (lib/day): after the workday until the day rolls over (03:00 is still the
  // evening before), and before the next one starts. Neither has a fit to draw: the night is not free.
  // A plan slot running now is working time even outside them (an 08:00 block before a 09:00 start):
  // the hours stretch to cover it, so the block proposes the slot as it would at 10:00.
  const dayHours = now && planned ? coverSlot(hours, planned, now) : hours;
  const workday = now ? workdayOf(now, dayHours) : null;
  const after = !!workday && !focus && workday.phase === "after";
  const before = !!workday && !focus && workday.phase === "before";
  const offHours = after || before;
  // What holds time, as on the server (planCommitments): a lunch break or a planned class, and the
  // plan's later task blocks, so the fit stops at "Lunch at 12:00" or "Script first YouTube video
  // at 19:00" instead of running the proposed block through it. The Now task's own later block is
  // left out (starting it now is its slot), and so is a block whose task is no longer open here.
  const openIds = new Set([s.next, ...s.topTasks].flatMap((t) => (t && isOpen(t) ? [t.id] : [])));
  const holdsNot = (id: number) => id === task?.id || !openIds.has(id);
  const commitments = now ? [...s.events, ...planCommitments(s.plan?.blocks, isoDate(now), now, holdsNot)] : s.events;
  const ownSlot = now && task ? shapingSlot(s, task.id, commitments, openIds, now, dayHours) : null;
  const freeWin =
    !now || offHours
      ? null
      : dayHours === hours && s.freeWindow && (parseDate(s.freeWindow.end) ?? now) > now && !ownSlot
        ? s.freeWindow
        : computeWindow(commitments, now, dayHours);
  const estimate = planned && slotLeft != null && task ? Math.min(task.estimate_min ?? Infinity, slotLeft) : (task?.estimate_min ?? null);
  // A slot past the workday's end ends the window itself: "Free until 23:15, when this slot ends".
  const endsWith = dayHours.workday_end !== hours.workday_end ? "slot" : "workday";
  const fit: Fit | null =
    now && task ? computeFit({ now, title: task.title, estimate, window: freeWin, events: commitments, hours: dayHours, focus, endsWith }) : null;

  const avoidance = !!task && !focus && task.reschedule_count >= AVOIDANCE;
  // The task overruns and the window is too short to trim it to 10 minutes (under 12 free): the
  // primary never falls back to the full length. It starts the first task that fits the window, as
  // What fits now lists it, for the session that row would start; with nothing that fits, it offers
  // 5 minutes of this one. ⋯ keeps "Start full 30 min".
  const short = !!fit && !focus && fit.overrun > 0 && fit.trimmed == null;
  const free = fit?.free ?? 0;
  const others = task ? s.topTasks.filter((t) => t.id !== task.id && !skips.includes(t.id)) : [];
  const instead = short && !avoidance ? (tasksThatFit(others, free, now ?? undefined)[0] ?? null) : null;
  // The session the strip proposes: trimmed to the free time, or to what is left of a plan slot.
  const sessionMin = avoidance
    ? 10
    : instead
      ? Math.max(MIN_SESSION, Math.min(instead.estimate_min ?? free, free - 2))
      : short
        ? MIN_SESSION
        : (fit?.trimmed ?? estimate ?? null);
  const startVerb = (instead ?? task)?.status === "in_progress" ? "Resume" : "Start";
  const startLabel = avoidance
    ? "Start 10 min"
    : sessionMin
      ? `${startVerb} ${instead ? `${instead.title} ` : ""}${fmtDuration(sessionMin, "sentence")}`
      : `${startVerb} focus`;
  const doneToday = shell?.doneToday ?? 0;
  const lead = s.lead ?? null;
  const variant: "task" | "item" | "done" | "first" = task
    ? "task"
    : showsLead(s, null, doneToday, now ?? undefined)
      ? "item"
      : doneToday > 0 || s.openTaskCount > 0
        ? "done"
        : "first";

  // Crossfade (150ms) only when the Now task changes, never on first paint or a refresh.
  const shownKey = task ? `task:${task.id}` : variant === "item" && lead ? `item:${lead.id}` : variant;
  const [fade, setFade] = useState({ key: shownKey, n: 0 });
  if (fade.key !== shownKey) setFade({ key: shownKey, n: fade.n + 1 });

  // After start, stop, done or defer the block's controls change under focus: put focus back on
  // its primary (or the block), and say what it shows now in the sr-only status line.
  const sectionRef = useRef<HTMLElement>(null);
  const refocusUntil = useRef(0);
  const [acted, setActed] = useState(false);
  const act = (run: () => void) => {
    const active = document.activeElement;
    const inBlock = !active || active === document.body || !!sectionRef.current?.contains(active);
    refocusUntil.current = inBlock ? Date.now() + 3000 : 0;
    setActed(true);
    run();
  };
  useEffect(() => {
    if (!refocusUntil.current) return;
    const section = sectionRef.current;
    const active = document.activeElement;
    if (Date.now() > refocusUntil.current || (active && active !== document.body && !section?.contains(active))) {
      refocusUntil.current = 0;
      return;
    }
    // Focus survived (Done became Undo): leave it until the controls change again.
    if (active && active !== document.body) return;
    // Keys land on the new primary; after a tap the block itself takes focus, so no ring or
    // tooltip appears on a control they didn't move to.
    const primary = lastInput() === "keyboard" ? section?.querySelector<HTMLElement>("[data-now-primary]:not(:disabled)") : null;
    (primary ?? section)?.focus({ preventScroll: true });
  });

  // The task that fits is looked up by id when Start runs: capturing the object from tasksThatFit
  // makes the React compiler treat the handler (and act's clock read) as render-time code.
  const insteadId = instead?.id ?? null;
  const start = () => {
    if (!task || holding) return;
    const target = (insteadId != null && s.topTasks.find((t) => t.id === insteadId)) || task;
    act(() => actions.startFocus(target, sessionMin));
  };
  const complete = () => {
    if (!task) return;
    if (holding) undoDone();
    else if (focus) act(() => actions.completeFocus(task));
    else act(() => markDone(task));
  };
  const stop = () => {
    if (task && focus) act(() => actions.stopFocus(task));
  };
  const defer = () => {
    if (task && !holding && !focus) act(() => actions.defer(task, 1));
  };
  const deferBy = (when: number | string) => {
    if (task) act(() => actions.defer(task, when));
  };
  const openFits = () => {
    if (fit && !focus) setFitsOpen(true);
  };

  useShortcut("page", "f", start, { label: "Start focus on the Now task", enabled: shortcuts && !!task && !focus && !holding });
  useShortcut("page", "x", complete, { label: "Complete the Now task", enabled: shortcuts && !!task });
  useShortcut("page", "t", defer, { label: "Not today", enabled: shortcuts && !!task && !focus && !holding });
  useShortcut("page", "w", openFits, { label: "What fits now", enabled: shortcuts && !!fit && !focus });

  // ----- Rendering -----
  // px-8 on desktop puts the eyebrow and title at the spine's text edge (content edge + 32px), the
  // same x as every spine title and Up next title below: one left text edge (§4.18).
  const shellClass = cx("rounded-xl p-5 shadow-now ring-1 ring-line outline-none md:px-8", raisedPlane, className);
  if (!now) return <NowBlockSkeleton className={className} />;

  // Graded work of 5% or more still due today (one the item variant doesn't name: planned, or
  // another item leads) means the list is clear, not the day: the block never says "clear for today".
  const stillDue =
    variant === "done"
      ? s.deadlines
          .map((d) => ({ d, at: parseDate(d.due) }))
          .find((x) => x.d.kind === "assessment" && !x.d.window && (x.d.weight ?? 0) >= 5 && !!x.at && x.at > now && isoDate(x.at) === isoDate(now))
      : undefined;
  const doneTitle = stillDue ? "Nothing left on your list today." : "You're clear for today.";

  // Silent until they act, so a refresh or the first paint never speaks.
  const statusText = !acted
    ? ""
    : !task
      ? variant === "done"
        ? doneTitle
        : ""
      : holding?.id === task.id
        ? `Marked ${quoted(task.title)} done.`
        : focus
          ? `Focusing on ${quoted(task.title)}.`
          : `Now: ${task.title}.`;
  const status = (
    <p key="now-status" role="status" className="sr-only">
      {statusText}
    </p>
  );

  if (variant === "item" && lead) {
    return (
      <section ref={sectionRef} data-raised data-now-item={lead.id} tabIndex={-1} aria-labelledby={titleId} className={shellClass}>
        <div key={fade.n} className={cx(fade.n > 0 && "transition-opacity duration-150 ease-out starting:opacity-0")}>
          <LeadBody lead={lead} now={now} titleId={titleId} mobile={mobile} offline={offline} panelOpen={panelOpen} />
        </div>
        {status}
      </section>
    );
  }

  if (variant !== "task" || !task) {
    const nextHard = s.deadlines
      .map((d) => ({ d, at: parseDate(d.due) }))
      .find((x) => x.at && x.at > now);
    // Goals but nothing to do toward them (a finished setup that filed no task): break the top one down.
    const goal = variant === "first" ? (s.goals[0] ?? null) : null;
    // Breaking it down needs the assistant: offline, Add task leads and the ask follows it, disabled.
    const breakable = !!goal && !offline;
    const breakButton = goal && (
      <Button
        data-now-primary={breakable ? "" : undefined}
        data-ask=""
        variant={breakable ? "primary" : "secondary"}
        icon={ListTree}
        size={mobile && breakable ? "xl" : undefined}
        className={cx(breakable && "max-md:w-full")}
        disabled={offline}
        title={offline ? OFFLINE_REASON : undefined}
        onClick={() =>
          actions.ask({
            label: "Break into next actions",
            message: `Break my goal ${quoted(goal.title)} into next actions I can start today, and add the first one as a task.`,
            mode: "chat",
          })
        }
      >
        Break into next actions
      </Button>
    );
    // Import syllabus until there's dated work (an import, or items added by hand); Add course by
    // hand without the assistant, until there's a course. Sample data only into a truly empty database.
    const importable = !offline && (s.setup?.assessments ?? 0) === 0;
    const addCourse = offline && (s.setup?.courses ?? 0) === 0;
    return (
      <section ref={sectionRef} data-raised tabIndex={-1} aria-labelledby={titleId} className={shellClass}>
        <div key={fade.n} className={cx(fade.n > 0 && "transition-opacity duration-150 ease-out starting:opacity-0")}>
          <h2 id={titleId} className="text-title text-fg">
            {variant === "done" ? doneTitle : "Nothing on your list yet."}
          </h2>
          <p className="mt-2 text-ui text-fg-2">
            {variant === "done"
              ? stillDue
                ? `Still due today: ${cleanTitle(stillDue.d.title)}${stillDue.d.due.length > 10 ? ` at ${fmtTime(stillDue.at!)}` : ""}, ${stillDue.d.weight}% of your ${stillDue.d.context ?? "course"} grade.`
                : nextHard && `Next hard date: ${whenPhrase(cleanTitle(nextHard.d.title), nextHard.d.due, now)}.`
              : goal
                ? `${quoted(goal.title)} has no next actions yet.`
                : importable
                  ? "Add a task, import a syllabus, or connect your calendar."
                  : addCourse
                    ? "Add a task or a course, or connect your calendar."
                    : "Add a task or connect your calendar."}
          </p>
          {(variant === "first" || onReviewToday) && (
            <DemotePrimary when={panelOpen}>
              <div className="mt-5 flex flex-wrap items-center gap-2">
                {variant === "done" ? (
                  <Button data-now-primary="" onClick={onReviewToday}>
                    Review today
                  </Button>
                ) : (
                  <>
                    {breakable && breakButton}
                    <Button
                      data-now-primary={breakable ? undefined : ""}
                      variant={breakable ? "secondary" : "primary"}
                      icon={Plus}
                      kbd="c"
                      size={mobile && !breakable ? "xl" : undefined}
                      className={cx(!breakable && "max-md:w-full")}
                      onClick={() => actions.newTask()}
                    >
                      Add task
                    </Button>
                    {!breakable && breakButton}
                    {/* Reading a syllabus needs the assistant: without it, the course goes in by hand. */}
                    {addCourse && (
                      <Link href="/university?new=course" data-touch="" className={buttonClass({ variant: "secondary" })}>
                        Add course
                      </Link>
                    )}
                    {importable && (
                      <Link href="/university?import=1" data-touch="" className={buttonClass({ variant: "secondary" })}>
                        <Icon icon={Upload} />
                        Import syllabus
                      </Link>
                    )}
                    <Link href="/calendar?new=calendar" data-touch="" className={buttonClass({ variant: "ghost" })}>
                      Connect calendar
                    </Link>
                    {s.sample?.empty && (
                      <Tooltip label="Fake data for exploring">
                        <Button variant="ghost" onClick={actions.loadSample}>
                          Load sample data
                        </Button>
                      </Tooltip>
                    )}
                  </>
                )}
              </div>
            </DemotePrimary>
          )}
        </div>
        {status}
      </section>
    );
  }

  const done = holding?.id === task.id;
  // The WHY line holds positive reasons only; the fit line below already says when the task runs
  // past the free time, so that caveat never doubles as a reason.
  const all = positiveReasons((task as Partial<ScoredTask>).reasons ?? []);
  const reasons = avoidance ? all.filter((r) => !/^deferred \d+×$/.test(r)) : all;
  const reason = reasons?.length
    ? reasonSentence(reasons, { deadline: (task as Partial<ScoredTask>).ranked_due ?? task.deadline, now: now ?? undefined })
    : "";
  // The free time the ranking assumed: the server's window (the shell's, fresher, else the
  // snapshot's), counted live by the one function the Tasks page's ranking line uses, so both say
  // the same. Before the workday it names when the window starts: "Ranked for 1 h free from 09:00".
  const rankWindow = shell?.freeWindow !== undefined ? shell.freeWindow : s.freeWindow;
  const ranking = rankingFree(rankWindow, now, hours);
  const freeNow = ranking?.minutes ?? null;
  const nextEvent = offHours ? nextEventAfter(s.events, now) : null;
  const elapsedMs = focus ? now.getTime() - new Date(focus.started_at).getTime() : 0;
  const plannedMin = focus ? (focus.planned_min ?? task.estimate_min) : null;
  const overBy = plannedMin != null ? Math.floor(elapsedMs / 60_000) - plannedMin : null;
  const deferrals = task.reschedule_count + 1;
  const weekend = weekendDefer(now);

  const eyebrowClass = "inline-flex items-center gap-1 rounded-sm text-meta font-medium text-fg-3";
  const eyebrow = focus ? (
    <p className={eyebrowClass}>Focusing, started {fmtTime(focus.started_at)}</p>
  ) : planned ? (
    <p className={eyebrowClass}>Planned for {fmtRange(planned.start, planned.end)}</p>
  ) : ownSlot ? (
    // Its own later slot shapes the ranking's window: one free-time figure on the card, the fit's.
    <p className={eyebrowClass}>Planned for {fmtRange(ownSlot.start, ownSlot.end)}</p>
  ) : (
    <RankingPopover
      day={s.day}
      calendarMin={freeNow}
      windowEnd={rankWindow?.end ?? null}
      hours={hours}
      deepWork={s.profile.deep_work}
      trigger={
        <button
          type="button"
          // 44px tall on touch without moving anything: the padding is taken back by the margin.
          className={cx(
            eyebrowClass,
            "transition-colors duration-150 hover:text-fg-2 hover:duration-0 focus-ring max-md:-my-3.5 max-md:py-3.5",
          )}
        >
          {rankedFor(s.day, freeNow, ranking?.from)}
          <Icon icon={ChevronDown} size={12} />
        </button>
      }
    />
  );

  return (
    // tabIndex -1: the collapsed focus player's "Focusing 23:14" row moves focus here (§3.7).
    <section ref={sectionRef} data-raised data-now-task={task.id} tabIndex={-1} aria-labelledby={titleId} className={shellClass}>
      {/* Outside the crossfade's keyed wrapper: when a change in the Ranking popover moves the Now
          task, the popover stays open beside the result instead of remounting shut. */}
      {eyebrow}
      <div key={fade.n} className={cx(fade.n > 0 && "transition-opacity duration-150 ease-out starting:opacity-0")}>
        <h2 id={titleId} className="mt-1">
          <button
            type="button"
            onClick={() => actions.openTask(task.id)}
            className={cx(
              "block w-full rounded-sm text-left text-display focus-ring max-md:text-title",
              "transition-colors duration-150",
              done ? "text-fg-3 line-through" : "text-fg hover:underline hover:decoration-fg-4 hover:underline-offset-4",
            )}
          >
            <span className="line-clamp-2">{task.title}</span>
          </button>
        </h2>
        {reason && <p className="mt-2 line-clamp-2 text-ui text-fg-2">{reason}</p>}
        {avoidance && (
          <p className="mt-2 flex items-start gap-1.5 text-ui text-fg-2">
            <Icon icon={RotateCw} size={14} className="mt-0.5 text-fg-3" />
            Deferred {task.reschedule_count} times. Skip the planning and do 10 minutes.
          </p>
        )}

        {focus ? (
          <div className="mt-4 flex items-baseline gap-2">
            <time className="text-stat text-fg tabular">{fmtTimer(elapsedMs)}</time>
            {plannedMin != null && <span className="text-ui text-fg-3">of {fmtDuration(plannedMin, "sentence")}</span>}
            {overBy != null && (
              <span className={cx("ml-auto text-ui tabular", overBy > 0 ? "text-warn" : "text-fg-2")}>
                {overBy > 0 ? `Over by ${fmtDuration(overBy, "sentence")}` : `${fmtDuration(-overBy, "sentence")} left`}
              </span>
            )}
          </div>
        ) : after ? (
          <p className="mt-4 text-ui text-fg-2">
            After your workday.
            {nextEvent && ` Next: ${whenPhrase(nextEvent.e.title, nextEvent.e.start_at, now)}.`}
          </p>
        ) : before && workday ? (
          // The task is the first pick for when the day starts; nothing proposes a session now.
          <p className="mt-4 text-ui text-fg-2">
            Before your workday. It starts at <span className="tabular">{fmtTime(workday.start)}</span>.
            {nextEvent && ` Next: ${whenPhrase(nextEvent.e.title, nextEvent.e.start_at, now)}.`}
          </p>
        ) : fit ? (
          <p className="mt-4 text-ui text-fg-2">
            {fit.label.strong && <span className="font-semibold text-fg tabular">{fit.label.strong}</span>}
            {fit.label.text}
          </p>
        ) : (
          <p className="mt-4 text-ui text-fg-2">No free time before your workday ends.</p>
        )}
        {fit && (
          <div ref={stripRef} className="mt-2">
            <FitStrip fit={fit} onOpen={focus ? undefined : openFits} expanded={fitsOpen} />
          </div>
        )}
        {fit?.warning && <p className="mt-1.5 text-meta text-warn">{fit.warning}</p>}

        <DemotePrimary when={panelOpen}>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {focus ? (
              <>
                {/* Three-key shortcuts live in the tooltip; inline caps are for the single keys F, X and T. */}
                <Tooltip label={`Mark ${quoted(task.title)} done and end the session`} kbd={COMPLETE_KEYS}>
                  <Button
                    data-now-primary=""
                    variant="primary"
                    icon={Check}
                    aria-keyshortcuts={ariaKeyShortcuts(COMPLETE_KEYS, mac)}
                    size={mobile ? "xl" : undefined}
                    className="max-md:w-full"
                    onClick={complete}
                  >
                    Done
                  </Button>
                </Tooltip>
                <Tooltip label="End session" kbd={STOP_KEYS}>
                  <Button icon={StopFilled} aria-keyshortcuts={ariaKeyShortcuts(STOP_KEYS, mac)} onClick={stop}>
                    End session
                  </Button>
                </Tooltip>
              </>
            ) : (
              <>
                {/* Outside working hours Start stays, as a secondary: nothing pushes a session at night. */}
                <Button
                  data-now-primary=""
                  variant={offHours ? "secondary" : "primary"}
                  icon={Play}
                  kbd="f"
                  size={mobile && !offHours ? "xl" : undefined}
                  fluid={!!instead}
                  className={cx(!offHours && "max-md:w-full")}
                  disabled={done}
                  onClick={start}
                >
                  {instead && sessionMin ? (
                    // Another task's title can be long: it truncates, its length never does.
                    <>
                      <span className="min-w-0 truncate md:max-w-56">
                        {startVerb} {instead.title}
                      </span>
                      <span className="shrink-0 tabular">{fmtDuration(sessionMin, "sentence")}</span>
                    </>
                  ) : (
                    startLabel
                  )}
                </Button>
                <Button icon={done ? Undo2 : Check} kbd="x" onClick={complete}>
                  {done ? "Undo" : "Done"}
                </Button>
                <SplitButton
                  ref={deferRef}
                  kbd="t"
                  disabled={done}
                  onClick={defer}
                  menuLabel="More ways to defer"
                  aria-describedby={task.reschedule_count >= 2 ? noteId : undefined}
                  menu={
                    <>
                      <MenuItem hint={dayAhead(now, weekend.days)} onSelect={() => deferBy(weekend.days)}>
                        {weekend.label}
                      </MenuItem>
                      <MenuItem hint={dayAhead(now, toNextWeek(now))} onSelect={() => deferBy(toNextWeek(now))}>
                        Next week
                      </MenuItem>
                      <MenuItem onSelect={() => setDateOpen(true)}>Pick a date…</MenuItem>
                      {task.reschedule_count >= 2 && (
                        <>
                          <MenuSeparator />
                          <MenuNote>This will be deferral {deferrals}.</MenuNote>
                        </>
                      )}
                    </>
                  }
                >
                  Not today
                </SplitButton>
                {task.reschedule_count >= 2 && (
                  <span id={noteId} hidden>
                    This will be deferral {deferrals}.
                  </span>
                )}
              </>
            )}
            <span className="ml-auto">
              <Menu
                label="Now task actions"
                placement="bottom-end"
                trigger={<IconButton icon={Ellipsis} label="More actions" size="md" disabled={done} />}
              >
                <MenuItem icon={PenLine} onSelect={() => actions.openTask(task.id)}>
                  Edit
                </MenuItem>
                <MenuItem
                  icon={ListTree}
                  data-ask=""
                  disabled={offline}
                  hint={offline ? OFFLINE_HINT : undefined}
                  onSelect={() => actions.breakDown(task)}
                >
                  Break it down
                </MenuItem>
                <MenuItem
                  icon={MessageSquare}
                  data-ask=""
                  disabled={offline}
                  hint={offline ? OFFLINE_HINT : undefined}
                  onSelect={() =>
                    // Mode explain: the engine's reasons for this pick, not a fresh recommendation.
                    actions.ask({
                      label: "Why this one?",
                      message: `Why is ${quoted(task.title)} the best thing for me to do right now?`,
                      mode: "explain",
                    })
                  }
                >
                  Why this one?
                </MenuItem>
                {!focus && (
                  <MenuItem icon={SkipForward} onSelect={() => act(() => skip(task.id))}>
                    Skip and show the next one
                  </MenuItem>
                )}
                {!focus && (fit?.trimmed || short) && task.estimate_min && !avoidance && (
                  <MenuItem icon={Play} onSelect={() => act(() => actions.startFocus(task, task.estimate_min))}>
                    Start full {fmtDuration(task.estimate_min, "sentence")}
                  </MenuItem>
                )}
              </Menu>
            </span>
          </div>
        </DemotePrimary>
      </div>

      {fit && freeWin && (
        <FitsPopover
          open={fitsOpen}
          onOpenChange={setFitsOpen}
          anchor={stripRef}
          window={{ start: fit.startsIn > 0 ? freeWin.start : isoLocal(now), end: freeWin.end }}
          tasks={s.topTasks}
          now={now}
        />
      )}
      <DatePopover
        open={dateOpen}
        onOpenChange={setDateOpen}
        anchor={deferRef}
        placement="bottom-start"
        label="Not until"
        value={task.scheduled_for}
        onChange={(day) => {
          if (day && day > isoDate(now)) deferBy(day);
        }}
      />
      {status}
    </section>
  );
}

/** Half hours, for estimates that can't be read closer than that ("About 17 h 30 min"). */
const halfHours = (min: number) => Math.round(min / 30) * 30;

/** "Due on Tuesday at 23:59, 20% of your CCT211 grade." A provisional date says it isn't confirmed. */
function leadSentence(lead: LeadItem, now: Date): string {
  const range = lead.window ? /^(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/.exec(lead.window) : null;
  const due = parseDate(lead.due);
  const when = range
    ? `Due between ${monthDay(range[1], now)} and ${monthDay(range[2], now)}, date not confirmed`
    : due
      ? `Due ${dayPhrase(due, now)}${lead.due.length > 10 ? ` at ${fmtTime(due)}` : ""}`
      : "";
  const stake = lead.weight != null ? `${lead.weight}% of your ${lead.course} grade` : `in ${lead.course}`;
  return `${[when, stake].filter(Boolean).join(", ")}.`;
}

/** Where its prep stands: "No prep plan yet.", "Prep planned: 2 steps done, 1 on your list, 3 more to come, the next on Wednesday." */
function prepSentence(lead: LeadItem, now: Date): string {
  const { planned, open, done, waiting, next } = lead.prep;
  // On its due day Plan prep no longer takes it (prep plans up to the day before): what's left goes on the list by hand.
  if (!planned && leadDueToday(lead, now))
    return open ? `${pluralize(open, "task")} toward it on your list.` : "Too late for a prep plan. Add what's left as a task.";
  if (!planned) return open ? `${pluralize(open, "task")} toward it on your list, no prep plan yet.` : "No prep plan yet.";
  const nextDay = next ? parseDate(next) : null;
  const parts = [
    done ? `${pluralize(done, "step")} done` : "",
    open ? `${open} on your list` : "",
    waiting ? `${waiting} more to come${nextDay ? `, the next ${dayPhrase(nextDay, now)}` : ""}` : "",
  ].filter(Boolean);
  return parts.length ? `Prep planned: ${parts.join(", ")}.` : "Prep planned: none needed.";
}

/**
 * The Next graded item variant (§4.18): no task leads, so the block names the upcoming item with the
 * most at stake (lib/lead: weight × urgency), the work it still needs against the free time in
 * working hours before it's due, where its prep stands, and one primary: Plan prep for its course
 * (the University action, POST /api/prep), or Add task toward it once it has a plan or offline.
 */
function LeadBody({
  lead,
  now,
  titleId,
  mobile,
  offline,
  panelOpen,
}: {
  lead: LeadItem;
  now: Date;
  titleId: string;
  mobile: boolean;
  offline: boolean;
  panelOpen: boolean;
}) {
  const actions = useTodayActions();
  const [planning, setPlanning] = useState(false);
  const need = halfHours(lead.need_min);
  const free = halfHours(lead.free_min);
  const canPlan = lead.plannable && !offline;
  const plan = () => {
    if (planning) return;
    setPlanning(true);
    void actions.planPrep(lead.course_id, lead.course_title).finally(() => setPlanning(false));
  };
  const strong = (text: string) => <span className="font-semibold text-fg tabular">{text}</span>;
  const planButton = lead.plannable && (
    <Button
      data-now-primary={canPlan ? "" : undefined}
      data-ask=""
      variant={canPlan ? "primary" : "secondary"}
      icon={ListChecks}
      size={mobile && canPlan ? "xl" : undefined}
      className={cx(canPlan && "max-md:w-full")}
      loading={planning}
      disabled={offline}
      title={offline ? OFFLINE_REASON : undefined}
      onClick={plan}
    >
      Plan prep
    </Button>
  );
  const addButton = (
    <Button
      data-now-primary={canPlan ? undefined : ""}
      variant={canPlan ? "secondary" : "primary"}
      icon={Plus}
      size={mobile && !canPlan ? "xl" : undefined}
      className={cx(!canPlan && "max-md:w-full")}
      onClick={() => actions.newTask({ course_id: lead.course_id, assessment_id: lead.id })}
    >
      Add task
    </Button>
  );
  // On its due day it may be handed in already: Mark done lets it go (University's Done, so it
  // waits for a grade there) instead of leading the block until midnight.
  const doneButton = leadDueToday(lead, now) && (
    <Button variant="ghost" icon={Check} onClick={() => actions.markItemDone({ id: lead.id, title: lead.title })}>
      Mark done
    </Button>
  );
  return (
    <>
      <p className="text-meta font-medium text-fg-3">Ranked by grade weight and due date</p>
      <h2 id={titleId} className="mt-1">
        <Link
          href={`/university?panel=course:${lead.course_id}`}
          className={cx(
            "block w-full rounded-sm text-left text-display text-fg focus-ring max-md:text-title",
            "transition-colors duration-150 hover:underline hover:decoration-fg-4 hover:underline-offset-4",
          )}
        >
          <span className="line-clamp-2">{lead.title}</span>
        </Link>
      </h2>
      <p className="mt-2 line-clamp-2 text-ui text-fg-2">{leadSentence(lead, now)}</p>
      {need > 0 && (
        <p className="mt-4 text-ui text-fg-2">
          About {strong(fmtDuration(need, "sentence"))} of {lead.prep.planned ? "prep left" : "work"}.{" "}
          {free > 0 ? (
            <>
              {strong(fmtDuration(free, "sentence"))} free in your working hours before it’s due.
            </>
          ) : (
            "No free time in your working hours before it’s due."
          )}
        </p>
      )}
      {need > free && <p className="mt-1.5 text-meta text-warn">That’s more than the free time before it’s due.</p>}
      <p className={cx(need > 0 ? "mt-1.5" : "mt-4", "text-ui text-fg-2")}>{prepSentence(lead, now)}</p>
      <DemotePrimary when={panelOpen}>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {canPlan ? (
            <>
              {planButton}
              {addButton}
            </>
          ) : (
            <>
              {addButton}
              {planButton}
            </>
          )}
          {doneButton}
        </div>
      </DemotePrimary>
    </>
  );
}

/** Whole minutes from now until today's "HH:MM" (0 once it has passed). */
function minutesUntil(hm: string, now: Date): number {
  const [h, m] = hm.split(":").map(Number);
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
  return Math.max(0, Math.floor((at.getTime() - now.getTime()) / 60_000));
}

/** Local "YYYY-MM-DDTHH:MM" for a Date. */
const isoLocal = (d: Date) => `${isoDate(d)}T${fmtTime(d)}`;

/**
 * First load (§4.14, §5.1 States): the default block's rows at their final line-box heights, so
 * nothing below moves when data arrives. Desktop: eyebrow 18, title 34, reason 18, fit label 18,
 * strip 8 and ticks 16, buttons 32, for 244px. Phones: the title on two 26px lines (a 20px title
 * in a 318px column usually wraps, and it clamps at two) and the stacked 48px Start over a 44px
 * row, for 330px.
 */
export function NowBlockSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden data-now-skeleton="" className={cx("rounded-xl p-5 ring-1 ring-line md:px-8", className)}>
      <Skeleton className="h-4.5 w-40" />
      <Skeleton className="mt-1 h-8.5 w-3/4 max-md:h-6.5" />
      <Skeleton className="hidden h-6.5 w-1/2 max-md:block" />
      <Skeleton className="mt-2 h-4.5 w-2/3" />
      <Skeleton className="mt-4 h-4.5 w-1/2" />
      <Skeleton className="mt-2 h-2 w-full rounded-xs" />
      <Skeleton className="mt-1 h-4 w-10" />
      <div className="mt-5 flex gap-2 max-md:flex-col">
        <Skeleton className="h-8 w-32 rounded-md max-md:h-12 max-md:w-full" />
        <Skeleton className="h-8 w-20 rounded-md max-md:h-11 max-md:w-1/2" />
      </div>
    </div>
  );
}

