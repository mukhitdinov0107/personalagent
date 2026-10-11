"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { ArrowRight, CalendarDays, Check, Ellipsis, Flag, Lock, Play, RotateCw, Timer, type LucideIcon } from "lucide-react";
import { Button, IconButton } from "@/components/ui/Button";
import { AreaDot, Icon, StatusCircle } from "@/components/ui/glyphs";
import { Dialog } from "@/components/ui/Dialog";
import { Menu, MenuSheet } from "@/components/ui/Menu";
import { cx, lastInput, quoted } from "@/components/ui/utils";
import { readCache, readCaches, useNow } from "@/lib/client";
import {
  dueLabel,
  fmtDuration,
  fmtTime,
  fmtTimer,
  focusElapsed,
  positiveReasons,
  reasonLabel,
  SKIP_REASONS,
  weekdayTime,
  type DueTone,
} from "@/lib/format";
import { useShortcut } from "@/lib/keys";
import { TASKS_URL } from "@/lib/task-cache";
import type { ScoredTask, Task } from "@/lib/types";
import { COLLAPSE_AT_MS, COMMIT_AT_MS, deferredLabel, taskActions, waitsPastToday, type CompleteHandle } from "./actions";
import { usePageCommands, usePanel, useShell, type PaletteCommand } from "./bridge";
import { isShelved, TaskLookupsProvider, taskContext, useTaskLookups, type AnyTask, type TaskLookups } from "./options";
import { refocusIfLost, TASK_VERB_ICON, TaskMenuItems, TaskPicker, type PickerKind } from "./TaskMenu";

/*
 * TaskRow (docs/DESIGN.md §4.7): compact (36px, fixed columns) and comfortable (two lines)
 * densities, plus an automatic mobile layout below 768px with a visible ⋯ and swipes. TaskList is
 * the role=list wrapper: an @container for column hiding, the keyboard cursor (J/K, ↵, X, F, T,
 * S, P, M, ⌘⌫) and "This task" palette commands for the focused row.
 */

export type TaskActions = typeof taskActions;

const isOpen = (t: Pick<Task, "status">) => t.status === "todo" || t.status === "in_progress";

// ---------- List context ----------

type ListContextValue = {
  open: (t: AnyTask) => void;
  /** The task open in the Inspector, highlighted like the cursor. */
  openId: number | null;
  focus: { taskId: number; startedAt: string } | null;
  assistantOnline: boolean;
  lookups: TaskLookups;
  actions: TaskActions;
  collapseDone: boolean;
  /** Rows offer Start focus (TaskListProps.startable). */
  startable: boolean;
};

const ListContext = createContext<ListContextValue | null>(null);

/** Keyboard and palette access to each mounted row, keyed by its element. */
type RowApi = {
  task: AnyTask;
  open: () => void;
  toggle: () => void;
  focus: () => void;
  defer: () => void;
  pick: (kind: PickerKind) => void;
  remove: () => void;
  breakDown: () => void;
};
const rowApis = new WeakMap<Element, RowApi>();

const ROW = "[data-task-row]";

function focusedRow(): HTMLElement | null {
  const el = document.activeElement;
  return el instanceof HTMLElement ? el.closest<HTMLElement>(ROW) : null;
}

/** Rows a cursor can land on, in document order: visible, not leaving, not behind a modal. */
function cursorRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(ROW)].filter(
    (r) => r.dataset.leaving === undefined && r.getClientRects().length > 0 && !r.closest("[inert]"),
  );
}

/** Lists that hold rows back behind "Show more" (TaskList `more`): J past their last row shows the next batch. */
const listMores = new WeakMap<Element, () => void>();

// The list that last held focus contributes "This task" commands; others stay quiet.
let activeList: string | null = null;
const activeListeners = new Set<() => void>();
const setActiveList = (id: string) => {
  if (activeList === id) return;
  activeList = id;
  activeListeners.forEach((l) => l());
};
const subscribeActive = (l: () => void) => {
  activeListeners.add(l);
  return () => void activeListeners.delete(l);
};

/** J/K and the item keys (§3.10), bound once per list; every list acts on the focused row. */
function useListKeys(enabled: boolean) {
  const withRow = (run: (api: RowApi) => void) => () => {
    const row = focusedRow();
    const api = row && rowApis.get(row);
    if (!api) return false;
    run(api);
  };
  const move = (by: 1 | -1, fromNothing: boolean) => () => {
    let rows = cursorRows();
    const current = focusedRow();
    let at = rows.indexOf(current as HTMLElement);
    if (at < 0 && !fromNothing) return false;
    // Down from the last row a list shows while it holds more back: show the next batch first, so
    // the cursor walks the whole ranked list instead of jumping to the next group.
    const list = by > 0 && at >= 0 ? current!.closest('[role="list"]') : null;
    const more = list ? listMores.get(list) : undefined;
    if (list && more && rows.findLast((r) => list.contains(r)) === current) {
      flushSync(more);
      rows = cursorRows();
      at = rows.indexOf(current!);
    }
    const next = rows[at < 0 ? (by > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, at + by))];
    if (!next) return false;
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "nearest" });
  };
  const opts = { enabled } as const;
  useShortcut("list", "j", move(1, true), { ...opts, label: "Next task", repeat: true });
  useShortcut("list", "k", move(-1, true), { ...opts, label: "Previous task", repeat: true });
  // Arrows only move once a row has the cursor, so they still scroll the page otherwise.
  useShortcut("list", "down", move(1, false), { ...opts, label: "Next task", repeat: true });
  useShortcut("list", "up", move(-1, false), { ...opts, label: "Previous task", repeat: true });
  useShortcut(
    "list",
    "enter",
    () => {
      const row = focusedRow();
      if (!row || document.activeElement !== row) return false;
      rowApis.get(row)?.open();
    },
    { ...opts, label: "Open" },
  );
  useShortcut("list", "x", withRow((r) => r.toggle()), { ...opts, label: "Complete or reopen" });
  useShortcut("list", "f", withRow((r) => r.focus()), { ...opts, label: "Start focus" });
  useShortcut("list", "t", withRow((r) => r.defer()), { ...opts, label: "Not today" });
  useShortcut("list", "s", withRow((r) => r.pick("schedule")), { ...opts, label: "Schedule…" });
  useShortcut("list", "p", withRow((r) => r.pick("priority")), { ...opts, label: "Priority…" });
  useShortcut("list", "m", withRow((r) => r.pick("project")), { ...opts, label: "Move to project…" });
  useShortcut("list", "mod+backspace", withRow((r) => r.remove()), { ...opts, label: "Delete" });
}

export type TaskListProps = {
  children: ReactNode;
  /** Names the list for screen readers ("Up next"). */
  label?: string;
  className?: string;
  /** Projects, courses and goals the page already has; rows fetch the shared lists otherwise. */
  lookups?: TaskLookups;
  /** Swap the actions (dev specimens use inert ones). Defaults to taskActions. */
  actions?: TaskActions;
  /**
   * Completed rows collapse out of the list after their choreography (default). Lists that keep
   * done tasks (a project's Done section) pass false and the row stays, struck through.
   */
  collapseDone?: boolean;
  /**
   * Rows offer Start focus: the hover Play, F, the palette and the ⋯ menu's Start focus and Start
   * 10 min (default on). A list of shelved work passes false: what a done or archived project left
   * open (its peek on /projects, §5.5, and its own page, §5.6) is not up next, so it is never a focus
   * session from there. A shelved row in any other list (Tasks, a goal) drops them too (isShelved).
   */
  startable?: boolean;
  /** The keyboard cursor and item keys (default on). */
  keys?: boolean;
  /** What opening a row does, for every row in the list. Defaults to the task Inspector. */
  onOpen?: (t: AnyTask) => void;
  /**
   * The list shows only its first rows: a ghost button under it ("Show 50 more") runs `run`, and so
   * does J (or ↓) past the last row shown, so the keyboard cursor never skips the rest.
   */
  more?: { label: string; run: () => void };
};

/**
 * The role=list wrapper for TaskRows. It is an @container: below 1080px of list width (the spec
 * says 1180, which would hide it at 1440) compact rows move the reason and context columns onto a
 * second line, as phones do, so no row loses why it ranks where it does. It owns the keyboard cursor.
 */
export function TaskList({ lookups, ...props }: TaskListProps) {
  return lookups ? (
    <TaskLookupsProvider value={lookups}>
      <ListBody {...props} />
    </TaskLookupsProvider>
  ) : (
    <ListBody {...props} />
  );
}

function ListBody({
  children,
  label,
  className,
  actions = taskActions,
  collapseDone = true,
  startable = true,
  keys = true,
  onOpen,
  more,
}: Omit<TaskListProps, "lookups">) {
  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const panel = usePanel();
  const shell = useShell();
  const lookups = useTaskLookups();
  const [current, setCurrent] = useState<RowApi | null>(null);
  const active = useSyncExternalStore(subscribeActive, () => activeList === id, () => false);

  const openId = panel.kind === "task" ? panel.id : null;
  const openPanel = panel.open;
  const focusTaskId = shell?.focus?.task_id ?? null;
  const focusStartedAt = shell?.focus?.started_at ?? null;
  const assistantOnline = shell?.hasApiKey !== false;
  const value = useMemo<ListContextValue>(
    () => ({
      open: onOpen ?? ((t) => openPanel("task", t.id)),
      openId,
      focus: focusTaskId && focusStartedAt ? { taskId: focusTaskId, startedAt: focusStartedAt } : null,
      assistantOnline,
      lookups,
      actions,
      collapseDone,
      startable,
    }),
    [onOpen, openPanel, openId, focusTaskId, focusStartedAt, assistantOnline, lookups, actions, collapseDone, startable],
  );

  useListKeys(keys);

  // "This task" in the palette for the row with the cursor, unless the Inspector already has it open.
  const task = active && current && current.task.id !== openId ? current.task : null;
  const commands = useMemo<PaletteCommand[]>(() => {
    if (!task || !current) return [];
    const group = "This task" as const;
    const open = isOpen(task);
    return [
      ...(open
        ? [
            ...(startable && !isShelved(task, lookups) ? [{ id: "task-focus", group, label: "Start focus", icon: Play, kbd: "f", run: current.focus }] : []),
            { id: "task-complete", group, label: "Complete", icon: Check, kbd: "x", run: current.toggle },
            { id: "task-defer", group, label: "Not today", icon: ArrowRight, kbd: "t", run: current.defer },
            { id: "task-schedule", group, label: "Schedule…", icon: CalendarDays, kbd: "s", run: () => current.pick("schedule") },
            { id: "task-priority", group, label: "Priority…", icon: TASK_VERB_ICON.priority, kbd: "p", run: () => current.pick("priority") },
            { id: "task-move", group, label: "Move to project…", icon: TASK_VERB_ICON.project, kbd: "m", run: () => current.pick("project") },
            // ask: the palette and the phone's ⋯ menu disable it offline with "Assistant offline" (§3.12).
            { id: "task-break", group, label: "Break it down", icon: TASK_VERB_ICON.breakDown, ask: true, run: current.breakDown },
          ]
        : [{ id: "task-reopen", group, label: "Reopen", icon: TASK_VERB_ICON.reopen, kbd: "x", run: current.toggle }]),
      { id: "task-delete", group, label: "Delete", icon: TASK_VERB_ICON.remove, kbd: "mod+backspace", run: current.remove },
    ] satisfies PaletteCommand[];
  }, [task, current, startable, lookups]);
  usePageCommands(commands, { context: task ? `Task: ${task.title}` : undefined });

  const showMore = more?.run;
  useEffect(() => {
    const el = listRef.current;
    if (!el || !showMore) return;
    listMores.set(el, showMore);
    return () => void listMores.delete(el);
  }, [showMore]);

  return (
    <ListContext.Provider value={value}>
      <div
        ref={listRef}
        role="list"
        aria-label={label}
        onFocus={(e) => {
          setActiveList(id);
          const row = e.target instanceof HTMLElement ? e.target.closest(ROW) : null;
          const api = row && rowApis.get(row);
          if (api) setCurrent(api);
        }}
        className={cx("@container flex flex-col gap-0.5", className)}
      >
        {children}
      </div>
      {more && (
        <Button variant="ghost" size="sm" flush="start" onClick={more.run} className="mt-1 self-start">
          {more.label}
        </Button>
      )}
    </ListContext.Provider>
  );
}

// ---------- Row ----------

export type TaskRowProps = {
  task: AnyTask;
  density: "compact" | "comfortable";
  /** The area dot and course or project (c4). Hide it when grouped by that dimension or inside it. */
  showContext?: boolean;
  /**
   * The one trailing value on comfortable and mobile rows. auto: the deadline when overdue or within
   * 7 days, else the timebox start, else the estimate. completed: when a finished task was done (or
   * cancelled), "08:46", for the Logbook on phones (c6 shows it on desktop either way). scheduled:
   * the Do on day when it has one (a course's prep steps, in do order), else as auto.
   */
  trailing?: "auto" | "deadline" | "scheduled" | "estimate" | "completed" | "none";
  /**
   * Done titles take the strikethrough (§4.6), default true. A list where every row is done (the
   * Logbook) passes false: the title stays readable in --fg-2 and the filled check says it is done.
   * Completing a row still strikes it in either case.
   */
  strike?: boolean;
  /** A focus session running on this task. Omit to read it from the shell. */
  focusing?: { startedAt: string } | null;
  /** Defaults to opening the task in the Inspector (?panel=task:id). */
  onOpen?: (t: AnyTask) => void;
  /** Today's plan start for this task ("14:00"), a comfortable row's trailing value. */
  timebox?: string | null;
  /** Title of the task this one waits on; resolved from cached task lists when omitted. */
  blockedBy?: string | null;
  /**
   * Logbook: minutes spent, shown in c5 instead of the estimate. Null (no time tracked) leaves c5
   * blank on a finished row: an estimate is not time spent. Omit it to show the estimate.
   */
  spentMin?: number | null;
  /**
   * Logbook groups that span a week: when a finished task was finished reads with its weekday
   * ("Fri 16:20") in c6 and in the `trailing="completed"` value, since the group names no day.
   */
  finishedDay?: boolean;
  /** Marks Today's first Up next row for the fold check (data-fold). */
  fold?: boolean;
};

/** One task: status ring, title, why it ranks here, context, estimate and date (§4.7). */
export function TaskRow(props: TaskRowProps) {
  const list = useContext(ListContext);
  if (list) return <Row {...props} list={list} />;
  // A row outside a TaskList still needs a list around it (semantics, keys, lookups).
  return (
    <TaskList>
      <TaskRow {...props} />
    </TaskList>
  );
}

/** Title of the open task that `task` waits on, from whatever task lists are cached (ranked first, then any scoped list). */
function blockerTitle(task: AnyTask): string | null {
  if (!task.depends_on) return null;
  const lists = [readCache<Task[]>("/api/tasks/ranked"), ...readCaches<Task[]>((url) => url === TASKS_URL || url.startsWith(`${TASKS_URL}?`))];
  for (const list of lists) {
    const found = Array.isArray(list) ? list.find((t) => t.id === task.depends_on) : undefined;
    if (found) return isOpen(found) ? found.title : null;
  }
  return null;
}

/** `key` tells two picks apart: "focusing", "deferred", "blocked" or the engine's reason. */
type Signal = { key: string; icon?: LucideIcon; text: ReactNode; tone: "accent" | "muted" };

/**
 * How much a reason says about this one task, most specific first: its grade weight, what it
 * unblocks, its deadline, then the rest (top priority, scheduled for today). The engine's own order
 * is by score, which nearly always puts the same goal first on every row.
 */
const SPECIFIC: [RegExp, number][] = [
  [/% of .+ grade$/i, 0],
  [/^unblocks /i, 1],
  // Its deadline, or for a task with none its item's date ('for "Midterm" in 4 days', which the row's date never shows).
  [/^(due |overdue|for ")/i, 2],
];
const specificity = (r: string) => SPECIFIC.find(([re]) => re.test(r))?.[1] ?? 3;
/** "Moves “Graduate successfully”": true of most rows at once, so it tells one row from another on none. */
const MOVES_GOAL = /^moves "/i;
/** Reasons a shown date already says ("Overdue" beside "Oct 6", "Scheduled for today" beside "Today"). */
const DATE_REASON = /^(?:due |overdue|scheduled for today$)/i;

/**
 * The reason override order (§4.7): focusing, deferred 3×+, blocked, then the engine's most specific
 * reason. c3 (compact) reads "30% of CSC 263 grade", "Due tomorrow", "Unblocks 1 task", "Top
 * priority". Line 2 (comfortable and mobile) sits beside the area and the trailing date, so it adds
 * only a grade weight or an unblocks count. c3 prefers a reason that adds something: never "Moves …"
 * while anything else is left (nearly every row moves the same goal, and inside a project or goal it
 * is the page's own), and not the date the row's date cell already shows (`dateShown`). Every row
 * the engine gave a reason still shows one (§5.2, why each task sits where it does): with nothing
 * else left, c3 falls back to the date reason, then to the goal.
 */
export function signalOf(
  task: AnyTask,
  focusing: { startedAt: string } | null,
  blockedTitle: string | null,
  blocked: boolean,
  kind: "c3" | "line2",
  dateShown = false,
): Signal | null {
  if (focusing) return { key: "focusing", icon: Timer, text: <FocusingLabel startedAt={focusing.startedAt} />, tone: "accent" };
  if (task.reschedule_count >= 3) return { key: "deferred", icon: RotateCw, text: deferredLabel(task.reschedule_count), tone: "muted" };
  if (blocked)
    return { key: "blocked", icon: Lock, text: blockedTitle ? `Waiting on ${quoted(blockedTitle)}` : "Waiting on another task", tone: "muted" };
  // The reason column says why to do it: never a caveat ("Longer than your free time").
  const pool = positiveReasons((task as Partial<ScoredTask>).reasons ?? []).filter((r) => !SKIP_REASONS.has(r) && !r.startsWith("deferred "));
  const fresh = pool.filter((r) => !MOVES_GOAL.test(r) && !(dateShown && DATE_REASON.test(r)));
  const best = (list: string[]) => [...list].sort((a, b) => specificity(a) - specificity(b))[0];
  const reason =
    kind === "line2"
      ? best(fresh.filter((r) => specificity(r) <= 1))
      : (best(fresh) ?? best(pool.filter((r) => DATE_REASON.test(r))) ?? pool.find((r) => MOVES_GOAL.test(r)));
  return reason ? { key: reason, text: reasonLabel(reason), tone: "muted" } : null;
}

function FocusingLabel({ startedAt }: { startedAt: string }) {
  const now = useNow(1000);
  return <>Focusing {now ? fmtTimer(focusElapsed(startedAt, now)) : "--:--"}</>;
}

const TONE: Record<DueTone, string> = { bad: "text-bad", warn: "text-warn", muted: "text-fg-3" };

/**
 * A date with its icon: the deadline (Flag, toned) or the Do on day (CalendarDays, always fg-3).
 * Blank until the clock is known (never while prerendering).
 */
function DateValue({ iso, kind, now }: { iso: string; kind: "deadline" | "scheduled"; now: Date | null }) {
  const label = now ? dueLabel(iso, now) : null;
  if (!label) return null;
  return (
    <span className={cx("inline-flex min-w-0 items-center justify-end gap-1", kind === "deadline" ? TONE[label.tone] : "text-fg-3")}>
      <Icon icon={kind === "deadline" ? Flag : CalendarDays} size={12} />
      {/* The icon tells the two dates apart on screen; this says it to a screen reader. */}
      <span className="truncate">
        <span className="sr-only">{kind === "deadline" ? "Due " : "Do on "}</span>
        {label.text}
      </span>
    </span>
  );
}

/** Days from today to a stored date, by calendar day; null until the clock is known. */
function daysUntil(iso: string, now: Date | null): number | null {
  if (!now) return null;
  const d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  return Math.round((d.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
}

const SWIPE_AT = 72;
const SWIPE_MAX = 96;

type Phase = "done" | "collapse" | null;

function Row({
  task,
  density,
  showContext = true,
  trailing = "auto",
  strike = true,
  focusing: focusingProp,
  onOpen,
  timebox,
  blockedBy,
  spentMin,
  fold,
  finishedDay = false,
  list,
}: TaskRowProps & { list: ListContextValue }) {
  const { actions, lookups } = list;
  const rowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const mobileMoreRef = useRef<HTMLButtonElement>(null);
  const handle = useRef<CompleteHandle | null>(null);
  const [phase, setPhase] = useState<Phase>(null);
  const [picker, setPicker] = useState<{ kind: PickerKind; from: "row" | "menu" | "mobile" } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [swipe, setSwipe] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; y: number; id: number; active: boolean } | null>(null);
  const now = useNow(60_000);

  const open = onOpen ?? list.open;
  const focusing =
    focusingProp !== undefined ? focusingProp : list.focus?.taskId === task.id ? { startedAt: list.focus.startedAt } : null;
  const status = phase ? "done" : task.status;
  const done = status === "done";
  const cancelled = status === "cancelled";
  const live = !done && !cancelled;
  // Shelved work (its project done or archived) is never a focus session, in any list (§4.7).
  const startable = list.startable && !isShelved(task, lookups);
  // Through the completion choreography the row keeps its reason (recoloured to fg-3 as the title
  // strikes) and lets it go with the row's collapse.
  const reasoned = live || phase !== null;
  const blockedTitle = blockedBy ?? blockerTitle(task);
  const waiting = (task as Partial<ScoredTask>).blocked ?? Boolean(blockedTitle);
  const blocked = live && waiting;
  const deadlineDays = task.deadline ? daysUntil(task.deadline, now) : null;
  // c6 shows the deadline, else the Do on day, on every live compact row.
  const dateShown = live && Boolean(task.deadline || task.scheduled_for);
  const signalFor = (kind: "c3" | "line2") =>
    reasoned ? signalOf(task, focusing, blockedTitle, waiting, kind, kind === "c3" && dateShown) : null;
  // Line 2 (comfortable, and every row on phones) and c3 (compact) pick their reason differently.
  const signal = signalFor("line2");
  const c3Signal = density === "compact" ? signalFor("c3") : null;
  const context = showContext ? taskContext(task, lookups) : null;

  // The choreography: hold "Undo" for 1.5s after the strike, then collapse (§2.9).
  useEffect(() => {
    if (!phase) return;
    if (phase === "done") {
      const t = window.setTimeout(() => setPhase(list.collapseDone ? "collapse" : null), COLLAPSE_AT_MS);
      return () => window.clearTimeout(t);
    }
    // Still here well after the commit: this list keeps done tasks, so show it as one.
    const t = window.setTimeout(() => setPhase(null), COMMIT_AT_MS - COLLAPSE_AT_MS + 1500);
    return () => window.clearTimeout(t);
  }, [phase, list.collapseDone]);
  // Undone from the toast: the cached task went done, then open again.
  const [seenStatus, setSeenStatus] = useState(task.status);
  if (task.status !== seenStatus) {
    setSeenStatus(task.status);
    if (phase && seenStatus === "done" && isOpen(task)) setPhase(null);
  }

  const toggle = () => {
    if (phase === "done") return undoComplete();
    if (live) {
      handle.current = actions.complete(task, { hold: COMMIT_AT_MS });
      setPhase("done");
    } else void actions.reopen(task);
  };
  const undoComplete = () => {
    handle.current?.undo();
    handle.current = null;
    setPhase(null);
    rowRef.current?.focus({ preventScroll: true });
  };

  // When the row collapses with the keyboard cursor on it, the cursor moves to the next row. A
  // completion by pointer or touch (the circle, a swipe) leaves focus alone: handing it on would
  // paint the next row as the keyboard cursor after every tap.
  useEffect(() => {
    const row = rowRef.current;
    if (phase !== "collapse" || !row?.contains(document.activeElement)) return;
    if (lastInput() !== "keyboard") return;
    // The leaving row is out of the cursor list, so find its neighbours by document order.
    const rows = cursorRows();
    const after = rows.find((r) => row.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING);
    const before = rows.findLast((r) => row.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_PRECEDING);
    (after ?? before)?.focus({ preventScroll: true });
  }, [phase]);

  const api: RowApi = {
    task,
    open: () => open(task),
    toggle,
    focus: () => {
      if (live && !focusing && startable) void actions.startFocus(task);
    },
    defer: () => {
      if (live) void actions.defer(task, 1);
    },
    pick: (kind) => {
      if (!live) return;
      rowRef.current?.scrollIntoView({ block: "nearest" });
      setPicker({ kind, from: "row" });
    },
    remove: () => actions.remove(task),
    breakDown: () => actions.breakDown(task),
  };
  const apiRef = useRef(api);
  useEffect(() => {
    apiRef.current = api;
  });
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const proxy: RowApi = {
      get task() {
        return apiRef.current.task;
      },
      open: () => apiRef.current.open(),
      toggle: () => apiRef.current.toggle(),
      focus: () => apiRef.current.focus(),
      defer: () => apiRef.current.defer(),
      pick: (k) => apiRef.current.pick(k),
      remove: () => apiRef.current.remove(),
      breakDown: () => apiRef.current.breakDown(),
    };
    rowApis.set(row, proxy);
    return () => void rowApis.delete(row);
  }, []);

  // ---------- Swipe (touch only): right completes, left is Not today ----------
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "touch" || !live || phase) return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, active: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.active) {
      if (Math.abs(dy) > 10) drag.current = null;
      else if (Math.abs(dx) > 10) {
        d.active = true;
        setDragging(true);
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      return;
    }
    setSwipe(Math.max(-SWIPE_MAX, Math.min(SWIPE_MAX, dx)));
  };
  const endSwipe = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.active) return;
    setDragging(false);
    if (swipe >= SWIPE_AT) toggle();
    else if (swipe <= -SWIPE_AT) void actions.defer(task, 1);
    setSwipe(0);
  };

  // ---------- Values ----------
  const estimate = task.estimate_min ? fmtDuration(task.estimate_min) : null;
  const undoButton = (
    <Button variant="ghost" size="sm" onClick={undoComplete} className="-mr-2.5 max-md:mr-0">
      Undo
    </Button>
  );
  // When a finished row was finished: completed_at, or its last change for a cancelled one. In a
  // week-long Logbook group the time carries its weekday ("Fri 16:20").
  const finishedAt = done ? task.completed_at : cancelled ? task.updated_at : null;
  const finishedText = finishedAt ? (finishedDay ? weekdayTime(finishedAt) : fmtTime(finishedAt)) : null;
  /** Comfortable and mobile rows: exactly one trailing value. */
  const trailingValue: ReactNode = (() => {
    if (phase === "done") return undoButton;
    if (trailing === "completed") return finishedText ? <span className="text-fg-3">{finishedText}</span> : null;
    if (!live || trailing === "none") return null;
    if (trailing === "estimate") return estimate && <span className="text-fg-3">{estimate}</span>;
    if (trailing === "scheduled" && task.scheduled_for) return <DateValue iso={task.scheduled_for} kind="scheduled" now={now} />;
    if (task.deadline && (trailing === "deadline" || (deadlineDays !== null && deadlineDays <= 7)))
      return <DateValue iso={task.deadline} kind="deadline" now={now} />;
    if (trailing === "deadline") return null;
    if (timebox) return <span className="text-fg-2">{fmtTime(timebox)}</span>;
    return estimate && <span className="text-fg-3">{estimate}</span>;
  })();
  /** Compact c6: the deadline, else the Do on day, else blank; a finished task shows when it was finished. */
  const dateCell: ReactNode =
    phase === "done" ? (
      undoButton
    ) : !live ? (
      finishedText ? <span className="text-fg-3">{finishedText}</span> : null
    ) : task.deadline ? (
      <DateValue iso={task.deadline} kind="deadline" now={now} />
    ) : task.scheduled_for ? (
      <DateValue iso={task.scheduled_for} kind="scheduled" now={now} />
    ) : null;
  // The Logbook's c5 is time spent (§5.2): a finished task with none tracked leaves it blank, since
  // its estimate there would read as the time it took.
  const estimateCell = !live && spentMin !== undefined ? (spentMin != null ? fmtDuration(spentMin) : null) : estimate;

  const compact = density === "compact";
  // Compact rows show line 2 on phones and, once the list is too narrow for the reason and context
  // columns (the @container band under 1080px), on desktop too, carrying c3's reason there (§4.7).
  const bandSignal = compact ? c3Signal : null;
  const oneSignal = !compact || bandSignal?.key === signal?.key;
  const line2 = (context?.label || signal || bandSignal) && (
    <span className="flex w-full min-w-0 items-center gap-3 text-meta text-fg-3">
      {context?.label && (
        <span
          className={cx(
            "flex min-w-0 items-center gap-1.5",
            compact
              ? cx(signal && "max-md:max-w-[60%] max-md:shrink-0", bandSignal && "md:max-w-[60%] md:shrink-0")
              : signal && "max-w-[60%] shrink-0",
          )}
        >
          <AreaDot area={context.area} />
          <span className="truncate">{context.label}</span>
        </span>
      )}
      {signal && <SignalText signal={signal} settling={phase !== null} className={oneSignal ? undefined : "md:hidden"} />}
      {bandSignal && !oneSignal && <SignalText signal={bandSignal} settling={phase !== null} className="max-md:hidden" />}
    </span>
  );
  /** Compact rows that turn two-line in the narrow band. */
  const band2 = compact && Boolean(line2);
  const menuItems = (from: "menu" | "mobile") => (
    <TaskMenuItems
      task={task}
      actions={actions}
      focusing={Boolean(focusing)}
      startable={startable}
      assistantOnline={list.assistantOnline}
      onOpen={() => open(task)}
      onToggle={toggle}
      onPick={(kind) => setPicker({ kind, from })}
    />
  );

  return (
    <div
      ref={rowRef}
      role="listitem"
      tabIndex={-1}
      data-task-row=""
      data-task-id={task.id}
      data-leaving={phase === "collapse" ? "" : undefined}
      data-fold={fold ? "" : undefined}
      aria-current={list.openId === task.id || undefined}
      className={cx(
        "group/row relative grid rounded-md outline-none",
        compact ? "-mx-3" : "-mx-2",
        "max-md:-mx-3",
        // The row paints its plane so the action cluster's bg-inherit is solid (§4.7).
        "bg-[var(--row-bg,var(--surface))] transition-[background-color,grid-template-rows,opacity] duration-150 hover:duration-0",
        "hover:bg-[var(--plane-hover,var(--hover))] focus:bg-selected aria-[current=true]:bg-selected",
        // Keyboard focus on the row (J/K) or its title (Tab) draws the inset accent ring on the whole
        // row (§4.7). It lives on an overlay above the row's content, whose solid, positioned plane
        // would otherwise paint over an outline on the row itself; isolate keeps that overlay under
        // sticky group headers. bg-selected stays as the second cue.
        "isolate after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-md",
        "has-[[data-row-title]:focus-visible]:after:outline-solid has-[[data-row-title]:focus-visible]:after:outline-2",
        "has-[[data-row-title]:focus-visible]:after:-outline-offset-2 has-[[data-row-title]:focus-visible]:after:outline-accent",
        "focus-visible:after:outline-solid focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent",
        phase === "collapse"
          ? "pointer-events-none grid-rows-[0fr] opacity-0 motion-safe:duration-180 motion-safe:ease-in-out motion-reduce:transition-opacity"
          : "grid-rows-[1fr]",
      )}
    >
      {/* Swipe reveals: Check on --good-subtle (right), ArrowRight on --selected (left). */}
      {swipe !== 0 && (
        <div aria-hidden className="absolute inset-0 flex items-center justify-between overflow-hidden rounded-md">
          {swipe > 0 ? (
            <span className="flex h-full flex-1 items-center bg-good-subtle px-4 text-good">
              <Icon icon={Check} size={20} />
            </span>
          ) : (
            <span className="flex h-full flex-1 items-center justify-end bg-selected px-4 text-fg-2">
              <Icon icon={ArrowRight} size={20} />
            </span>
          )}
        </div>
      )}
      <div className="min-h-0 overflow-hidden rounded-md bg-inherit">
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endSwipe}
          onPointerCancel={endSwipe}
          style={swipe ? { translate: `${swipe}px 0` } : undefined}
          className={cx(
            "relative grid gap-x-3 bg-inherit max-md:touch-pan-y",
            !dragging && "motion-safe:transition-[translate] motion-safe:duration-200 motion-safe:ease-out",
            compact
              ? cx(
                  "h-9 items-center px-3",
                  showContext
                    ? "grid-cols-[20px_minmax(0,1fr)_minmax(0,240px)_120px_48px_96px]"
                    : "grid-cols-[20px_minmax(0,1fr)_minmax(0,240px)_48px_96px]",
                  // Under 1080px of list the reason and context columns give way to line 2.
                  "md:@max-[1080px]:grid-cols-[20px_minmax(0,1fr)_48px_96px]",
                  band2 && "md:@max-[1080px]:h-auto md:@max-[1080px]:min-h-13 md:@max-[1080px]:items-start md:@max-[1080px]:py-1.5",
                )
              : cx("grid-cols-[20px_minmax(0,1fr)_88px] items-start px-2 py-1.5", line2 ? "min-h-13" : "min-h-11"),
            // Mobile (§4.7): two lines, a top-right trailing value and a visible ⋯. One line is 44px.
            "max-md:h-auto max-md:grid-cols-[20px_minmax(0,1fr)_auto_32px] max-md:items-start max-md:px-3 max-md:py-2",
            line2 ? "max-md:min-h-13" : "max-md:min-h-11",
          )}
        >
          {/* c1 (above the title's phone hit area) */}
          <span
            className={cx(
              "flex h-5 items-center",
              !compact && "mt-px",
              band2 && "md:@max-[1080px]:mt-px",
              "max-md:relative max-md:z-1 max-md:mt-0.5 max-md:h-5.5",
            )}
          >
            <StatusCircle
              status={status}
              title={task.title}
              priority={task.priority}
              blocked={blocked}
              focusing={Boolean(focusing)}
              onToggle={toggle}
            />
          </span>

          {/* c2: title (+ line 2 on comfortable and mobile rows) */}
          <span className="flex min-w-0 flex-col justify-center gap-0.5">
            <button
              type="button"
              data-row-title=""
              title={task.title}
              onClick={() => open(task)}
              className={cx(
                "min-w-0 truncate text-left text-body outline-none transition-[color,text-decoration-color] duration-150",
                "max-md:line-clamp-2 max-md:whitespace-normal max-md:text-touch",
                // Phones: the whole row opens the task, not only the title's own box.
                "max-md:after:absolute max-md:after:inset-0 max-md:after:content-['']",
                // Only a struck title carries the line: forced colors repaint a transparent
                // decoration in the text color, which would strike every open task. Unstruck
                // titles keep a transparent decoration color, so on completing the line still
                // fades in from transparent to fg-3 behind the check.
                done && (strike || phase !== null)
                  ? "text-fg-3 line-through decoration-fg-3"
                  : done
                    ? "text-fg-2 decoration-transparent"
                    : cancelled
                      ? "text-fg-3 decoration-transparent"
                      : "text-fg decoration-transparent",
                // The strike follows the check (STRIKE_AT_MS in actions.ts).
                phase === "done" && "delay-360",
              )}
            >
              {task.title}
            </button>
            {line2 && <span className={cx("min-w-0", compact ? "hidden max-md:flex md:@max-[1080px]:flex" : "flex")}>{line2}</span>}
          </span>

          {compact && (
            <>
              {/* c3: reason */}
              <span className="min-w-0 text-meta max-md:hidden md:@max-[1080px]:hidden">
                {c3Signal && <SignalText signal={c3Signal} settling={phase !== null} />}
              </span>
              {/* c4: context */}
              {showContext && (
                <span className="flex min-w-0 items-center gap-1.5 text-meta text-fg-3 max-md:hidden md:@max-[1080px]:hidden">
                  {context?.label && (
                    <>
                      <AreaDot area={context.area} />
                      <span className="truncate">{context.label}</span>
                    </>
                  )}
                </span>
              )}
              {/* c5: estimate (on the title's line when the row takes two) */}
              <span className={cx("text-right text-meta text-fg-3 tabular max-md:hidden", band2 && "md:@max-[1080px]:leading-5")}>{estimateCell}</span>
              {/* c6: date */}
              <span className={cx("flex min-w-0 justify-end text-meta tabular max-md:hidden", band2 && "md:@max-[1080px]:h-5 md:@max-[1080px]:items-center")}>
                {dateCell}
              </span>
            </>
          )}

          {/* Comfortable trailing (desktop) and the mobile trailing value */}
          <span
            className={cx(
              // On phones it sits above the title's row-wide hit area; on desktop the hover cluster covers it.
              "min-w-0 justify-end text-meta tabular max-md:relative max-md:z-1",
              // Compact rows show it only on mobile; a bare base `flex` beside `hidden` would race it.
              compact ? "hidden max-md:flex" : "mt-0.5 flex h-5 items-center max-md:mt-0",
              "max-md:h-5.5 max-md:items-center max-md:text-ui",
            )}
          >
            {trailingValue}
          </span>

          {/* Mobile: the visible ⋯ (44px target over a 32px column) opens the action sheet (§4.7). */}
          <span className="relative z-1 hidden justify-end max-md:-mt-2.5 max-md:-mr-3 max-md:flex">
            <IconButton
              ref={mobileMoreRef}
              icon={Ellipsis}
              label="Task actions"
              // It opens a modal sheet (a Dialog holding the menu), so it announces a dialog.
              aria-haspopup="dialog"
              aria-expanded={sheetOpen}
              onClick={() => setSheetOpen(true)}
            />
          </span>

          {/* Hover and focus-within actions (§4.7): solid, over c4–c6, reserving no width. */}
          {live && !phase && (
            <span
              className={cx(
                "absolute inset-y-0 right-0 flex gap-1 rounded-r-md bg-inherit pr-1 pl-2",
                // Comfortable rows keep the buttons on the title's line, not centred on a two-line row.
                compact ? cx("items-center", band2 && "md:@max-[1080px]:items-start md:@max-[1080px]:pt-1") : "items-start pt-1",
                "max-md:hidden [@media(hover:none)]:hidden",
                menuOpen || (picker && picker.from === "menu")
                  ? "opacity-100"
                  : "pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100",
              )}
            >
              {!focusing && startable && <IconButton icon={Play} label="Start focus" kbd="f" onClick={api.focus} />}
              {/* A task that waits past today has nothing for Not today to move. */}
              {!waitsPastToday(task) && <IconButton icon={ArrowRight} label="Not today" kbd="t" onClick={api.defer} />}
              <Menu
                label="Task actions"
                placement="bottom-end"
                onOpenChange={setMenuOpen}
                trigger={<IconButton ref={moreRef} icon={Ellipsis} label="Task actions" />}
              >
                {menuItems("menu")}
              </Menu>
            </span>
          )}
        </div>
      </div>

      {/* The phone's action sheet: every action at the thumb, titled by the task, never clipped by
          where the row sits (§4.7). Outside the swipe surface, so a drag on it moves only the sheet. */}
      <Dialog open={sheetOpen} onClose={() => setSheetOpen(false)} title={task.title} width="confirm">
        <MenuSheet label="Task actions" onClose={() => setSheetOpen(false)}>
          {menuItems("mobile")}
        </MenuSheet>
      </Dialog>

      {picker && (
        <TaskPicker
          task={task}
          kind={picker.kind}
          anchor={picker.from === "row" ? rowRef : picker.from === "menu" ? moreRef : mobileMoreRef}
          placement={picker.from === "row" ? "bottom-start" : "bottom-end"}
          lookups={lookups}
          actions={actions}
          onClose={() => {
            refocusIfLost(picker.from === "row" ? rowRef.current : picker.from === "menu" ? moreRef.current : mobileMoreRef.current);
            setPicker(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * A reason. While the row completes it settles to fg-3 with the title's strike (same 150ms, same
 * delay). data-reason lets the rendered audit check every reason a row has is on screen (§7.3).
 */
function SignalText({ signal, settling = false, className }: { signal: Signal; settling?: boolean; className?: string }) {
  return (
    <span
      data-reason=""
      className={cx(
        "flex min-w-0 items-center gap-1 transition-colors duration-150",
        signal.tone === "accent" && !settling ? "text-accent" : "text-fg-3",
        settling && "delay-360",
        className,
      )}
    >
      {signal.icon && <Icon icon={signal.icon} size={12} />}
      <span className="truncate tabular">{signal.text}</span>
    </span>
  );
}


