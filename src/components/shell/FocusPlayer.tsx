"use client";

import { Suspense, useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { Check } from "lucide-react";
import { mutate, readCache, useData, useNow, type CacheDraft } from "@/lib/client";
import { fmtDuration, fmtTimer, focusElapsed } from "@/lib/format";
import { useShortcut } from "@/lib/keys";
import { patchShell, patchTask } from "@/lib/task-cache";
import type { Project, ShellData } from "@/lib/types";
import { Button, IconButton } from "@/components/ui/Button";
import { StopFilled } from "@/components/ui/glyphs";
import { toast } from "@/components/ui/Toast";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx, focusRing, quoted, scrollBehavior, shownElement } from "@/components/ui/utils";
import { openPanel } from "./Inspector";
import { SHELL_URL, useShell } from "./useShell";

/*
 * The running focus session (docs/DESIGN.md §3.7): a block in the sidebar footer, a small timer
 * block in the rail, a 52px mini-player above the mobile tab bar, and the document title. Elapsed time
 * comes from started_at, so the first paint shows the real time and never 00:00; before data it
 * reads --:--. Accent here is item 3 of the accent budget (§2.2).
 */

export type Session = NonNullable<ShellData["focus"]>;
/** What the session actions need: its task and its name. Any surface can build one from a task. */
export type FocusRef = Pick<Session, "task_id" | "task_title" | "label">;

const sessionTitle = (s: FocusRef) => s.task_title ?? s.label ?? "Focus session";

/** The complete action's tooltip and icon name: "Mark “Study CSC” done and end the session". */
export const doneLabel = (s: FocusRef) => `Mark ${quoted(sessionTitle(s))} done and end the session`;

/** The timer text, or --:-- before the clock is known (prerender). Never 0:00 (format.focusElapsed). */
function useTimer(s: Session | null) {
  const now = useNow(1000);
  if (!s || !now) return { text: "--:--", elapsed: null as number | null };
  const elapsed = focusElapsed(s.started_at, now);
  return { text: fmtTimer(elapsed), elapsed };
}

/** Progress toward the planned length, and whether the session has run over. */
function plan(s: Session, elapsed: number | null) {
  const plannedMs = s.planned_min ? s.planned_min * 60_000 : null;
  if (!plannedMs || elapsed === null) return { fraction: null as number | null, over: false, note: null as string | null };
  const over = elapsed > plannedMs;
  const note = over
    ? `Over by ${fmtDuration(Math.max(1, Math.floor((elapsed - plannedMs) / 60_000)), "sentence")}`
    : `${fmtDuration(Math.max(1, Math.ceil((plannedMs - elapsed) / 60_000)), "sentence")} left`;
  return { fraction: Math.min(1, elapsed / plannedMs), over, note };
}

// ---------- Actions (the one implementation: player, palette, shortcuts, Now block, Inspector) ----------

/** The session leaves the shell and the dashboard at once. */
function clearFocus(c: CacheDraft) {
  c.update<ShellData>(SHELL_URL, (d) => ({ ...d, focus: null }));
  c.update<Record<string, unknown>>("/api/dashboard", (snap) => ({ ...snap, focus: null }));
}

/** The session is back in the shell and the dashboard at once (Undo of End session or of Done). */
function restoreFocus(c: CacheDraft, session: Session) {
  c.update<ShellData>(SHELL_URL, (d) => ({ ...d, focus: session }));
  c.update<Record<string, unknown>>("/api/dashboard", (snap) => ({ ...snap, focus: session }));
}

/** The task counts as open again: one more open task, one fewer done today. */
const uncount = (c: CacheDraft) =>
  patchShell(c, (d) => ({ ...d, counts: { ...d.counts, tasks: d.counts.tasks + 1 }, doneToday: Math.max(0, d.doneToday - 1) }));

/**
 * Undo for a completed session when the session itself can't come back (the server didn't say
 * which it was): the task is open again everywhere at once, and the time stays logged.
 */
function reopenTask(id: number, title: string) {
  void mutate(`/api/tasks/${id}/action`, "POST", { action: "reopen" }, {
    optimistic: (c) => {
      patchTask(c, id, (t) => ({ ...t, status: "todo", completed_at: null }));
      uncount(c);
    },
    toast: `Couldn't reopen ${quoted(title)}.`,
  }).catch(() => undefined);
}

/**
 * Undo of a focus Done (POST /api/shell {action:"undo_focus_complete"}): the session runs again
 * from its original start and the task is back in progress, as it was a moment before; the server
 * takes the completion and its minutes back, and a recurring task's new copy with them.
 */
function undoCompleteFocus(sessionId: number, session: Session | null, taskId: number, title: string) {
  void mutate("/api/shell", "POST", { action: "undo_focus_complete", id: sessionId }, {
    optimistic: (c) => {
      if (session) restoreFocus(c, session);
      patchTask(c, taskId, (t) => ({ ...t, status: "in_progress", completed_at: null }));
      uncount(c);
    },
    toast: `Couldn't reopen ${quoted(title)}.`,
  }).catch(() => undefined);
}

/**
 * Ends the session and completes its task, with "Completed “X”" and Undo, which puts the session
 * and its in-progress task back. The task is done in every cached list at once, so no surface
 * (rows, the Inspector footer, the Now block) flashes its open state while the request is out.
 */
export function completeFocus(s: FocusRef) {
  const title = sessionTitle(s);
  const id = s.task_id;
  const completedAt = new Date().toISOString();
  // The running session as the shell has it, so Undo can put it back on screen at once.
  const running = readCache<ShellData>(SHELL_URL)?.focus ?? null;
  void mutate<EndedSession>("/api/focus", "POST", { action: "complete" }, {
    optimistic: (c) => {
      clearFocus(c);
      if (!id) return;
      patchTask(c, id, (t) => ({ ...t, status: "done", completed_at: completedAt }));
      patchShell(c, (d) => ({
        ...d,
        counts: { ...d.counts, tasks: Math.max(0, d.counts.tasks - 1) },
        doneToday: d.doneToday + 1,
      }));
    },
    toast: `Couldn't complete ${quoted(title)}.`,
  }).then(
    (ended) => {
      if (!id) return;
      const undo = ended?.id ? () => undoCompleteFocus(ended.id, running, id, title) : () => reopenTask(id, title);
      toast(`Completed ${quoted(title)}`, { detail: cappedDetail(ended), actions: [{ label: "Undo", onClick: undo }] });
    },
    () => undefined,
  );
}

/**
 * What POST /api/focus {action:"stop" | "complete"} returns: the ended session with its logged
 * minutes, and its real length when a forgotten timer was capped (lib/focus focusCap).
 */
type EndedSession = { id: number; minutes: number | null; capped_from?: number | null } | null;

/** "Counted 50 min. The timer ran 14 h." when only part of a forgotten timer counted. */
const cappedDetail = (ended: EndedSession) =>
  ended?.capped_from ? `Counted ${fmtDuration(ended.minutes ?? 0, "sentence")}. The timer ran ${fmtDuration(ended.capped_from, "sentence")}.` : undefined;

/**
 * Ends the session and logs its time, with "Logged 25 min on “X”" and Undo, which resumes the same
 * session (its original start, so the timer reads as if it never stopped) and takes the log back.
 */
export function stopFocus(s: FocusRef) {
  const name = s.task_title ?? s.label ?? null;
  // The running session as the shell has it, so Undo can put it back on screen at once.
  const running = readCache<ShellData>(SHELL_URL)?.focus ?? null;
  void mutate<EndedSession>("/api/focus", "POST", { action: "stop" }, {
    optimistic: clearFocus,
    toast: `Couldn't end the session on ${quoted(sessionTitle(s))}.`,
  }).then(
    (ended) => {
      const logged = ended?.minutes ? `Logged ${fmtDuration(ended.minutes, "sentence")}` : "Ended the session";
      toast(name ? `${logged} on ${quoted(name)}` : logged, {
        detail: cappedDetail(ended),
        actions: ended?.id ? [{ label: "Undo", onClick: () => resumeFocus(ended.id, running, name) }] : undefined,
      });
    },
    () => undefined,
  );
}

/** Undo of a stop: the session runs again (POST /api/shell {action:"resume_focus"}). */
function resumeFocus(id: number, session: Session | null, name: string | null) {
  void mutate("/api/shell", "POST", { action: "resume_focus", id }, {
    optimistic: session ? (c) => restoreFocus(c, session) : undefined,
    toast: name ? `Couldn't resume the session on ${quoted(name)}.` : "Couldn't resume the session.",
  }).catch(() => undefined);
}

/** ⌘⇧↵ and ⌘⇧. while a session runs. Also work over the overlay Inspector (scope "inspector"). */
export function FocusShortcuts() {
  const focus = useShell()?.focus ?? null;
  useShortcut("inspector", "mod+shift+enter", () => void (focus && completeFocus(focus)), {
    label: "Complete task and end session",
    group: "General",
    enabled: Boolean(focus?.task_id),
    allowInInput: true,
  });
  useShortcut("inspector", "mod+shift+.", () => void (focus && stopFocus(focus)), {
    label: "End session",
    group: "General",
    enabled: Boolean(focus),
    allowInInput: true,
  });
  return null;
}

/** "23:14 Study CSC — Chapter 5" while a session runs; the route's title comes back when it ends. */
let ownTitle: string | null = null;
let routeTitle: string | null = null;

/** Puts `next` up as the document title, remembering the route title it replaces. */
function claimTitle(next: string) {
  if (document.title !== ownTitle) routeTitle = document.title;
  ownTitle = next;
  if (document.title !== next) document.title = next;
}

export function FocusDocumentTitle() {
  const focus = useShell()?.focus ?? null;
  const { text, elapsed } = useTimer(focus);
  const title = focus ? sessionTitle(focus) : null;
  const want = title && elapsed !== null ? `${text} ${title}` : null;

  // Every tick, and when the session ends, the route's title comes back.
  useEffect(() => {
    if (!want) {
      if (ownTitle && document.title === ownTitle && routeTitle) document.title = routeTitle;
      ownTitle = null;
      return;
    }
    claimTitle(want);
  }, [want]);

  // A navigation swaps in the route's <title> (in the head, or streamed into the body); take the
  // title straight back rather than on the next tick, so it never flashes.
  const running = want !== null;
  useEffect(() => {
    if (!running) return;
    const observer = new MutationObserver(() => {
      if (ownTitle && document.title !== ownTitle) claimTitle(ownTitle);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [running]);
  return null;
}

// ---------- Views ----------

function useProjectName(s: Session | null): string | null {
  const { data } = useData<Project[]>(s?.project_id ? "/api/data/projects" : null);
  return (s?.project_id && data?.find((p) => p.id === s.project_id)?.name) || null;
}

/** The 2px line on the top edge: accent while on time, --warn once over, full width without a plan. */
function ProgressLine({ fraction, over }: { fraction: number | null; over: boolean }) {
  return (
    <span
      aria-hidden
      className={cx("absolute top-0 left-0 h-0.5", over ? "bg-warn" : "bg-accent")}
      style={{ width: `${(over || fraction === null ? 1 : fraction) * 100}%` }}
    />
  );
}

/**
 * The Now block on screen when it shows this task (Today's raised block carries data-now-task).
 * Only a rendered one counts: after leaving Today the router keeps its page mounted but hidden.
 */
function nowBlockFor(taskId: number): HTMLElement | null {
  return shownElement(`#content [data-raised][data-now-task="${taskId}"]`);
}

const watchNothing = () => () => undefined;

/**
 * Re-checks whenever the page's content changes: the Now block mounts, re-ranks or goes away, or
 * its route is hidden or shown again (the router toggles an inline display: none).
 */
function watchContent(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.getElementById("content") ?? document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-now-task", "style"],
  });
  return () => observer.disconnect();
}

/**
 * True while the Now block actually shows this session's task, read from the page itself, so the
 * session is never shown twice (law 5) and never hidden on a page without a Now block.
 */
function useShownInNowBlock(taskId: number | null): boolean {
  return useSyncExternalStore(
    taskId == null ? watchNothing : watchContent,
    () => taskId != null && nowBlockFor(taskId) !== null,
    () => false,
  );
}

/**
 * The rail tile is 36px wide, so it shows minutes ("32m"), then hours and minutes ("1:05") from an
 * hour on: about 20px, with room on both sides. The tooltip and the accessible name keep mm:ss.
 */
export function railTimer(elapsed: number | null): string {
  if (elapsed === null) return "--";
  const minutes = Math.max(1, Math.floor(elapsed / 60_000));
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/** The filled Stop glyph, kept here for existing imports; it lives in ui/glyphs. */
export { StopFilled };

/**
 * Sidebar footer block (desktop), its one-row form beside the Now block, and the rail's timer
 * block. `onToday`: the route is Today, the only page with a Now block; anywhere else the player
 * is always the full block, whatever Today left mounted out of sight.
 */
export function SidebarFocusPlayer({ rail, onToday = false }: { rail: boolean; onToday?: boolean }) {
  const focus = useShell()?.focus ?? null;
  const { text, elapsed } = useTimer(focus);
  const project = useProjectName(focus);
  const inNowBlock = useShownInNowBlock(rail || !onToday ? null : (focus?.task_id ?? null));
  if (!focus) return null;
  const title = sessionTitle(focus);
  const { fraction, over, note } = plan(focus, elapsed);
  const openTask = focus.task_id ? () => openPanel("task", focus.task_id) : undefined;

  if (rail) {
    // The full player's anatomy at rail size: a surface block whose top edge carries the progress.
    return (
      <Tooltip label={`Focusing on ${title}, ${text}`} placement="right">
        <button
          type="button"
          onClick={openTask}
          aria-label={`Focusing on ${title}, ${text}`}
          className={cx(
            "relative flex h-9 w-full items-center justify-center overflow-hidden rounded-lg bg-surface ring-1 ring-line",
            "transition-colors duration-150 hover:bg-hover hover:duration-0",
            focusRing,
          )}
        >
          <ProgressLine fraction={fraction} over={over} />
          <span aria-hidden className={cx("text-caption tabular", over ? "text-warn" : "text-fg-2")}>
            {railTimer(elapsed)}
          </span>
        </button>
      </Tooltip>
    );
  }

  if (inNowBlock && focus.task_id) {
    const id = focus.task_id;
    const toNowBlock = () => {
      const block = nowBlockFor(id);
      block?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
      block?.focus({ preventScroll: true });
    };
    return (
      <button
        type="button"
        onClick={toNowBlock}
        className={cx("flex h-7 w-full items-center gap-2 rounded-md px-2 text-ui font-medium text-fg-2 hover:bg-nav-hover", focusRing)}
      >
        <span aria-hidden className="mx-1 size-1.5 rounded-full bg-accent" />
        Focusing
        <span className={cx("ml-auto tabular", over ? "text-warn" : "text-fg")}>{text}</span>
      </button>
    );
  }

  return (
    <section
      aria-label="Focus session"
      className="relative overflow-hidden rounded-lg bg-surface p-3 ring-1 ring-line [--plane-hover:var(--hover)] [--ring-gap:var(--surface)]"
    >
      <ProgressLine fraction={fraction} over={over} />
      <p className="flex min-w-0 items-center gap-1.5 text-meta text-fg-3">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent" />
        <span className="truncate">{project ? `Focusing in ${project}` : "Focusing"}</span>
      </p>
      {openTask ? (
        <button
          type="button"
          onClick={openTask}
          className={cx("mt-1 line-clamp-2 rounded-sm text-left text-body font-medium text-fg hover:underline", focusRing)}
        >
          {title}
        </button>
      ) : (
        <p className="mt-1 line-clamp-2 text-body font-medium text-fg">{title}</p>
      )}
      <p className="mt-1 flex items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate">
          <span className="text-heading font-medium text-fg tabular">{text}</span>
          {focus.planned_min ? (
            <span className="text-meta text-fg-3"> of {fmtDuration(focus.planned_min, "sentence")}</span>
          ) : null}
        </span>
        {note && <span className={cx("shrink-0 text-meta", over ? "text-warn" : "text-fg-3")}>{note}</span>}
      </p>
      <div className="mt-3 flex gap-2">
        {focus.task_id ? (
          <Tooltip label={doneLabel(focus)} kbd="mod+shift+enter">
            <Button size="sm" onClick={() => completeFocus(focus)}>
              Done
            </Button>
          </Tooltip>
        ) : null}
        <Tooltip label="End session" kbd="mod+shift+.">
          <Button size="sm" onClick={() => stopFocus(focus)}>
            End session
          </Button>
        </Tooltip>
      </div>
    </section>
  );
}

/**
 * True where the mini-player shows: a session runs and the route is not Today, whose Now block
 * already shows the session (law 5). AppShell's --dock-h reads the same condition.
 */
export function miniPlayerShown(running: boolean, pathname: string | null): boolean {
  return running && pathname !== "/";
}

/** The 52px mini-player docked above the mobile tab bar (usePathname: under Suspense). */
export function MiniPlayer() {
  return (
    <Suspense fallback={null}>
      <MiniPlayerOnRoute />
    </Suspense>
  );
}

function MiniPlayerOnRoute() {
  const focus = useShell()?.focus ?? null;
  const pathname = usePathname();
  const { text, elapsed } = useTimer(focus);
  if (!focus || !miniPlayerShown(true, pathname)) return null;
  const title = sessionTitle(focus);
  const { fraction, over } = plan(focus, elapsed);
  return (
    <section
      aria-label="Focus session"
      className="relative flex h-13 shrink-0 items-center gap-1 border-t border-line bg-surface pr-1 pl-4"
    >
      <ProgressLine fraction={fraction} over={over} />
      <button
        type="button"
        data-touch=""
        onClick={focus.task_id ? () => openPanel("task", focus.task_id) : undefined}
        className={cx("flex h-11 min-w-0 flex-1 items-center gap-3 rounded-md text-left", focusRing)}
      >
        <span className="min-w-0 flex-1 truncate text-body font-medium text-fg">{title}</span>
        <span className={cx("shrink-0 text-ui tabular", over ? "text-warn" : "text-fg-2")}>{text}</span>
      </button>
      {focus.task_id ? <IconButton icon={Check} label={doneLabel(focus)} size="lg" onClick={() => completeFocus(focus)} /> : null}
      <IconButton icon={StopFilled} label="End session" size="lg" onClick={() => stopFocus(focus)} />
    </section>
  );
}

