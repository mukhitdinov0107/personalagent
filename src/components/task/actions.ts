"use client";

import { toast } from "@/components/ui/Toast";
import { quoted } from "@/components/ui/utils";
import { deferCommit, mutate, readCache } from "@/lib/client";
import { listTakes, patchShell, patchTask } from "@/lib/task-cache";
import { hoursOf, type WorkingHours } from "@/lib/day";
import { addedSentence, dayWord, fmtDuration, pluralize } from "@/lib/format";
import { contextLabel } from "@/lib/parse";
import { nextTaskDates, offRhythm } from "@/lib/recurrence";
import type { Course, Project, ShellData, Task } from "@/lib/types";
import { askAssistant, completeFocus, openPanel, stopFocus, type FocusSession } from "./bridge";
import type { AnyTask, TaskLookups } from "./options";

/*
 * Task actions shared by rows, the Inspector, the Now block and the palette (docs/DESIGN.md §4.7,
 * §3.11). Every change is optimistic: it shows in every cached list at once, rolls back on failure
 * with a Retry toast, and offers Undo where the API allows it.
 */

// ---------- Completion choreography (§2.9) ----------

/** The check has drawn (fill 160ms, then the check 200ms); the title strikes through. */
export const STRIKE_AT_MS = 360;
/** The row has held "Undo" for 1.5s after the strike (150ms); its height starts to collapse. */
export const COLLAPSE_AT_MS = STRIKE_AT_MS + 150 + 1500;
/** The collapse (180ms) is over; a row-started completion is sent now. */
export const COMMIT_AT_MS = COLLAPSE_AT_MS + 180;

// ---------- Cache helpers ----------

// Shared with the focus player, which can't import this module (it would be a cycle via ./bridge).
export { mapTask } from "@/lib/task-cache";

const isOpen = (t: Pick<Task, "status">) => t.status === "todo" || t.status === "in_progress";
const nowIso = () => new Date().toISOString();
const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inDays = (n: number) => {
  const d = new Date();
  return isoDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};

/** Restores fields with a PATCH, optimistically. */
function restore(t: AnyTask, fields: Partial<Task>, error: string) {
  return mutate<Task>(`/api/data/tasks/${t.id}`, "PATCH", fields, {
    optimistic: (draft) => patchTask(draft, t.id, (x) => ({ ...x, ...fields })),
    toast: error,
  }).catch(() => undefined);
}

/** True when the task's Do on day is after today: Not today has nothing to move (it never pulls a task forward). */
export const waitsPastToday = (t: Pick<Task, "scheduled_for">) => Boolean(t.scheduled_for && t.scheduled_for.slice(0, 10) > inDays(0));

/**
 * "Next one Mon." for a recurring task's completion toast, from the server's rule (lib/recurrence
 * nextTaskDates) and the profile's hours when they're cached. "Next one due Fri." when that one's
 * Do on day has already come (last week's lab ticked on Tuesday: this week's is up now).
 */
function nextOneDetail(t: AnyTask): string | undefined {
  if (!t.recurrence) return undefined;
  const profile = readCache<{ profile?: WorkingHours }>("/api/profile")?.profile;
  const next = nextTaskDates(t.recurrence, t, new Date(), profile ? hoursOf(profile) : undefined);
  if (next?.deadline && next.scheduled_for && next.scheduled_for < inDays(0)) return `Next one due ${dayWord(next.deadline)}.`;
  const day = next?.scheduled_for ?? next?.deadline;
  return day ? `Next one ${dayWord(day)}.` : undefined;
}

type ToastAction = { label: string; onClick: () => void };

/**
 * A date pick that moved one occurrence of a repeating task off its series' rhythm moves only that
 * one: "Next one Mon." says where the series goes on, and Repeat from Sat makes the new dates the
 * rhythm instead. Null when the task (as the server saved it) is on its rhythm.
 */
function seriesNote(row: Task | undefined): { detail: string | undefined; action: ToastAction } | null {
  const day = row?.scheduled_for ?? row?.deadline;
  if (!row?.recurrence || !day || !offRhythm(row.recurrence, row)) return null;
  return { detail: nextOneDetail(row), action: { label: `Repeat from ${dayWord(day)}`, onClick: () => repeatFromHere(row, day) } };
}

/** Repeat from here (POST action repeat_from_here): the series follows this occurrence's dates. */
function repeatFromHere(t: Task, day: string) {
  void mutate<Task>(`/api/tasks/${t.id}/action`, "POST", { action: "repeat_from_here" }, {
    toast: `Couldn't change how ${quoted(t.title)} repeats.`,
  }).then(
    (row) => toast(`${quoted(t.title)} now repeats from ${dayWord(day)}`, { detail: nextOneDetail(row) }),
    () => undefined,
  );
}

/** What POST /api/focus {action:"start"} returns: the new session, and the one it ended. */
type Started = { id: number; stopped?: { id: number; label: string | null; minutes: number | null } | null };

/** The running session as the shell has it, so an Undo can put it back on screen at once. */
const runningFocus = () => readCache<ShellData>("/api/shell")?.focus ?? null;

/**
 * "Logged 20 min on “X”" when a start ended another session, with Undo: the new session is taken
 * back (its task to do again when the start began it) and the old one runs again from its own start
 * (POST /api/focus {action:"undo_switch"}, lib/focus undoSwitch).
 */
function switchedToast(started: Started | undefined, previous: FocusSession | null, task?: AnyTask) {
  const ended = started?.stopped;
  if (!started || !ended) return;
  const on = ended.label ? ` on ${quoted(ended.label)}` : "";
  const undo = () =>
    void mutate("/api/focus", "POST", { action: "undo_switch", id: started.id, resume: ended.id }, {
      optimistic: (draft) => {
        if (previous) {
          patchShell(draft, (s) => ({ ...s, focus: previous }));
          draft.update<Record<string, unknown>>("/api/dashboard", (snap) => ({ ...snap, focus: previous }));
        }
        if (task?.status === "todo") patchTask(draft, task.id, (x) => ({ ...x, status: "todo", started_at: task.started_at }));
      },
      toast: ended.label ? `Couldn't go back to ${quoted(ended.label)}.` : "Couldn't go back to the last session.",
    }).catch(() => undefined);
  toast(ended.minutes ? `Logged ${fmtDuration(ended.minutes, "sentence")}${on}` : `Ended the session${on}`, {
    actions: [{ label: "Undo", onClick: undo }],
  });
}

export type CompleteHandle = {
  /** Brings the task back: cancels the request if it hasn't gone out, else reopens it. */
  undo: () => void;
};

export type CreateOptions = {
  /** The toast's Open. Defaults to opening the new task in the Inspector. */
  onOpen?: (id: number) => void;
  /** Names the project or course in the toast ("Added “Email TA” for tomorrow in CSC 263"). */
  lookups?: TaskLookups;
  /** No toast; the caller confirms the create itself. */
  quiet?: boolean;
};

function contextName(fields: Partial<Task>, lookups?: TaskLookups): string | null {
  const courses = lookups?.courses ?? readCache<Course[]>("/api/data/courses") ?? [];
  const projects = lookups?.projects ?? readCache<Project[]>("/api/data/projects") ?? [];
  return contextLabel(fields, { courses, projects });
}

/** "Added “Email TA” for tomorrow in CSC 263" (§3.5, lib/format addedSentence, which POST /api/capture says too). */
export function addedCopy(title: string, fields: Partial<Task>, lookups?: TaskLookups): string {
  return addedSentence(title, fields, contextName(fields, lookups));
}

let tempId = 0;

export const taskActions = {
  /**
   * Completes a task with the toast "Completed “X”" and Undo (recurring tasks add "Next one Mon.").
   * A row passes `hold: COMMIT_AT_MS` so the request goes out after its choreography; until then the
   * task shows as done everywhere and Undo simply cancels.
   */
  complete(t: AnyTask, opts: { hold?: number; quiet?: boolean } = {}): CompleteHandle {
    const before: Partial<Task> = { status: t.status, completed_at: t.completed_at };
    const completedAt = nowIso();
    const wasOpen = isOpen(t);
    const pending = deferCommit(`/api/tasks/${t.id}/action`, "POST", { action: "complete" }, {
      optimistic: (draft) => {
        patchTask(draft, t.id, (x) => ({ ...x, status: "done", completed_at: completedAt }));
        if (wasOpen)
          patchShell(draft, (s) => ({ ...s, counts: { ...s.counts, tasks: Math.max(0, s.counts.tasks - 1) }, doneToday: s.doneToday + 1 }));
      },
      error: `Couldn't complete ${quoted(t.title)}.`,
    });
    const timer = opts.hold ? window.setTimeout(pending.commit, opts.hold) : undefined;
    if (!opts.hold) pending.commit();
    let undone = false;
    const undo = () => {
      if (undone) return;
      undone = true;
      window.clearTimeout(timer);
      if (pending.undo()) return;
      // Reopening on the server also takes back a recurring task's untouched next copy (repo.updateTask).
      const back: Partial<Task> = { status: before.status === "done" ? "todo" : before.status, completed_at: null };
      void restore(t, back, `Couldn't reopen ${quoted(t.title)}.`);
    };
    if (!opts.quiet)
      toast(`Completed ${quoted(t.title)}`, { detail: nextOneDetail(t), actions: [{ label: "Undo", onClick: undo }] });
    return { undo };
  },

  /**
   * Reopens a done or cancelled task (the Logbook's circle), with the toast "Reopened “X”" and Undo,
   * which finishes it again as it was: done with its original completed_at, or cancelled. The server
   * takes back a recurring task's untouched next copy on reopen and makes it again on Undo, so a
   * series never holds two open copies.
   */
  reopen(t: AnyTask, opts: { quiet?: boolean } = {}): Promise<unknown> {
    const before: Partial<Task> = { status: t.status, completed_at: t.completed_at };
    const wasOpen = isOpen(t);
    const undo = () =>
      void mutate(`/api/data/tasks/${t.id}`, "PATCH", before, {
        optimistic: (draft) => {
          patchTask(draft, t.id, (x) => ({ ...x, ...before }));
          if (!wasOpen) patchShell(draft, (s) => ({ ...s, counts: { ...s.counts, tasks: Math.max(0, s.counts.tasks - 1) } }));
        },
        toast: before.status === "cancelled" ? `Couldn't cancel ${quoted(t.title)} again.` : `Couldn't complete ${quoted(t.title)} again.`,
      }).catch(() => undefined);
    return mutate(`/api/tasks/${t.id}/action`, "POST", { action: "reopen" }, {
      optimistic: (draft) => {
        patchTask(draft, t.id, (x) => ({ ...x, status: "todo", completed_at: null }));
        if (!wasOpen) patchShell(draft, (s) => ({ ...s, counts: { ...s.counts, tasks: s.counts.tasks + 1 } }));
      },
      toast: `Couldn't reopen ${quoted(t.title)}.`,
    }).then(
      () => {
        if (!opts.quiet && !wasOpen) toast(`Reopened ${quoted(t.title)}`, { actions: [{ label: "Undo", onClick: undo }] });
      },
      () => undefined,
    );
  },

  /**
   * Not today (no argument, or 1): moves it to tomorrow, "Not today. Deferred 5× now." A number of
   * days or a YYYY-MM-DD schedules it then; null clears the date. Undo restores scheduled_for and
   * reschedule_count, and the server gives the task back its slot in today's plan. A task already
   * set for that day or later stays put (the server agrees), with a toast saying when it is.
   */
  defer(t: AnyTask, when: number | string | null = 1): Promise<unknown> {
    const before: Partial<Task> = { scheduled_for: t.scheduled_for, reschedule_count: t.reschedule_count };
    const undo = () => void restore(t, before, `Couldn't undo deferring ${quoted(t.title)}.`);
    if (typeof when === "number") {
      const day = inDays(when);
      if (t.scheduled_for && t.scheduled_for.slice(0, 10) >= day) {
        toast(`${quoted(t.title)} is already set for ${dayWord(t.scheduled_for)}`);
        return Promise.resolve();
      }
      const count = t.reschedule_count + 1;
      return mutate(`/api/tasks/${t.id}/action`, "POST", { action: "defer", days: when }, {
        optimistic: (draft) => patchTask(draft, t.id, (x) => ({ ...x, scheduled_for: day, reschedule_count: count })),
        toast: `Couldn't defer ${quoted(t.title)}.`,
      }).then(
        () =>
          toast(when === 1 ? "Not today." : `Scheduled ${quoted(t.title)} for ${dayWord(day)}`, {
            detail: when === 1 && count >= 2 ? `Deferred ${count}× now.` : undefined,
            actions: [{ label: "Undo", onClick: undo }],
          }),
        () => undefined,
      );
    }
    // A later date counts as a deferral on the server (repo.updateTask); mirror it.
    const later = Boolean(when && t.scheduled_for && when > t.scheduled_for);
    return mutate<Task>(`/api/data/tasks/${t.id}`, "PATCH", { scheduled_for: when }, {
      optimistic: (draft) =>
        patchTask(draft, t.id, (x) => ({ ...x, scheduled_for: when, reschedule_count: x.reschedule_count + (later ? 1 : 0) })),
      toast: `Couldn't schedule ${quoted(t.title)}.`,
    }).then(
      (row) => {
        // A repeating task: only this one moved, unless Repeat from here moves the series.
        const series = seriesNote(row);
        toast(when ? `Scheduled ${quoted(t.title)} for ${dayWord(when)}` : `Cleared the date on ${quoted(t.title)}`, {
          detail: series ? ["Only this one moved.", series.detail].filter(Boolean).join(" ") : undefined,
          actions: [{ label: "Undo", onClick: undo }, ...(series ? [series.action] : [])],
        });
      },
      () => undefined,
    );
  },

  /**
   * Starts a focus session on the task (it becomes in progress); the focus player picks it up at
   * once. A session already running on something else ends first, and a toast says what it logged,
   * with Undo, which goes back to that session as if the switch never happened.
   */
  startFocus(t: AnyTask, minutes?: number | null): Promise<unknown> {
    const previous = runningFocus();
    const planned = minutes ?? t.estimate_min ?? null;
    const session = {
      id: -1,
      task_id: t.id,
      project_id: t.project_id,
      label: t.title,
      planned_min: planned,
      started_at: nowIso(),
      ended_at: null,
      minutes: null,
      outcome: null,
      task_title: t.title,
    };
    return mutate<Started>("/api/focus", "POST", { action: "start", task_id: t.id, ...(minutes ? { minutes } : {}) }, {
      optimistic: (draft) => {
        if (t.status === "todo") patchTask(draft, t.id, (x) => ({ ...x, status: "in_progress", started_at: x.started_at ?? session.started_at }));
        patchShell(draft, (s) => ({ ...s, focus: session }));
        draft.update<Record<string, unknown>>("/api/dashboard", (snap) => ({ ...snap, focus: session }));
      },
      toast: `Couldn't start focus on ${quoted(t.title)}.`,
    }).then(
      (started) => switchedToast(started, previous, t),
      () => undefined,
    );
  },

  /**
   * Ends the running session and completes its task: the focus player's own action, so every
   * surface shows the same "Completed “X”" toast with Undo.
   */
  completeFocus(s: FocusSession): void {
    completeFocus(s);
  },

  /** Ends the running session and logs its time (the focus player's action). */
  stopFocus(s: FocusSession): void {
    stopFocus(s);
  },

  /** Deletes after the Undo toast "Deleted “X”" closes (§3.11 deferred commit); the row hides now. */
  remove(t: AnyTask): void {
    deferCommit(`/api/data/tasks/${t.id}`, "DELETE", undefined, {
      optimistic: (draft) => {
        patchTask(draft, t.id, () => null);
        if (isOpen(t)) patchShell(draft, (s) => ({ ...s, counts: { ...s.counts, tasks: Math.max(0, s.counts.tasks - 1) } }));
      },
      toast: `Deleted ${quoted(t.title)}`,
      error: `Couldn't delete ${quoted(t.title)}.`,
    });
  },

  /** Cancels the task, with Undo. */
  cancel(t: AnyTask): Promise<unknown> {
    const before: Partial<Task> = { status: t.status };
    return mutate(`/api/data/tasks/${t.id}`, "PATCH", { status: "cancelled" }, {
      optimistic: (draft) => {
        patchTask(draft, t.id, (x) => ({ ...x, status: "cancelled" }));
        if (isOpen(t)) patchShell(draft, (s) => ({ ...s, counts: { ...s.counts, tasks: Math.max(0, s.counts.tasks - 1) } }));
      },
      toast: `Couldn't cancel ${quoted(t.title)}.`,
    }).then(
      () => toast(`Cancelled ${quoted(t.title)}`, { actions: [{ label: "Undo", onClick: () => void restore(t, before, `Couldn't restore ${quoted(t.title)}.`) }] }),
      () => undefined,
    );
  },

  /**
   * Saves fields (Inspector properties, pickers). Resolves true once the server has them, false on
   * failure. A new date on a repeating task moves only this occurrence; a toast says so and offers
   * Repeat from here.
   */
  update(t: AnyTask, patch: Partial<Task>): Promise<boolean> {
    return mutate<Task>(`/api/data/tasks/${t.id}`, "PATCH", patch, {
      optimistic: (draft) => patchTask(draft, t.id, (x) => ({ ...x, ...patch })),
      toast: `Couldn't save ${quoted(t.title)}.`,
    }).then(
      (row) => {
        const series = patch.scheduled_for !== undefined || patch.deadline !== undefined ? seriesNote(row) : null;
        if (series) toast(`Moved only this ${quoted(t.title)}`, { detail: series.detail, actions: [series.action] });
        return true;
      },
      () => false,
    );
  },

  /**
   * Creates a task (capture, Add task rows, the composer). It shows in task lists at once; the toast
   * offers Open and Undo, which deletes it. Resolves with the created task, or null on failure.
   */
  create(fields: Partial<Task> & { title: string }, opts: CreateOptions = {}): Promise<Task | null> {
    const id = -++tempId;
    const now = nowIso();
    const draftTask: Task = {
      id,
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
      created_at: now,
      updated_at: now,
      ...fields,
    };
    // Open-task lists get it at the end until the server ranks it.
    // A scoped task list takes it when its filters would (lib/task-cache listTakes).
    const takesNew = (url: string) => url === "/api/tasks/ranked" || listTakes(url, draftTask);
    // Readers of the ranked list expect a ScoredTask: unranked, with no reasons yet.
    const rankedDraft = { ...draftTask, score: 0, reasons: [] as string[] };
    return mutate<Task>("/api/data/tasks", "POST", fields, {
      optimistic: (draft) => {
        draft.update<unknown>("/api/tasks/ranked", (list) => (Array.isArray(list) ? [...list, rankedDraft] : list));
        draft.update<unknown>(
          (url) => url !== "/api/tasks/ranked" && takesNew(url),
          (list) => (Array.isArray(list) ? [...list, draftTask] : list),
        );
        patchShell(draft, (s) => ({ ...s, counts: { ...s.counts, tasks: s.counts.tasks + 1 } }));
      },
      toast: `Couldn't add ${quoted(fields.title)}.`,
    }).then(
      (created) => {
        if (!opts.quiet) {
          const open = opts.onOpen ?? ((taskId: number) => openPanel("task", taskId));
          const actions = [
            { label: "Open", onClick: () => open(created.id) },
            {
              label: "Undo",
              onClick: () =>
                void mutate(`/api/data/tasks/${created.id}`, "DELETE", undefined, {
                  optimistic: (draft) => {
                    patchTask(draft, created.id, () => null);
                    patchShell(draft, (s) => ({ ...s, counts: { ...s.counts, tasks: Math.max(0, s.counts.tasks - 1) } }));
                  },
                  toast: `Couldn't remove ${quoted(created.title)}.`,
                }).catch(() => undefined),
            },
          ];
          toast(addedCopy(created.title, created, opts.lookups), { actions });
        }
        return created;
      },
      () => null,
    );
  },

  /** Hands the task to the assistant to split into next actions (opens the Assistant panel). */
  breakDown(t: AnyTask): void {
    // The id travels in the [Ask: …] marker (ref), not the prose; the header names the task.
    askAssistant({
      label: "Break it down",
      // break_down_task, not separate creates: its steps never wait on the original, which it
      // cancels (a repeating one stays, waiting on the last step), and each waits on the one before
      // (sequential, the tool's default), so step one is the only free step and ranks first.
      message: `Break “${t.title}” into 2 to 4 concrete next steps of at most 50 minutes each with break_down_task, in the order to do them (sequential, each waiting on the one before), and tell me the first one. The steps keep its project, course and deadline, and the original is cancelled (a repeating task waits on the last step instead), so no step should wait on it.`,
      mode: "chat",
      subject: t.title,
      ref: `task t${t.id}`,
    });
  },
};

/**
 * Starts focus on a task by id, for a surface that has no copy of the task (a nudge whose task
 * isn't cached): the same toast and Undo as taskActions.startFocus when it ends another session.
 */
export function startFocusOn(taskId: number, minutes?: number | null): Promise<unknown> {
  const previous = runningFocus();
  return mutate<Started>("/api/focus", "POST", { action: "start", task_id: taskId, ...(minutes ? { minutes } : {}) }, {
    toast: "Couldn't start focus.",
  }).then(
    (started) => switchedToast(started, previous),
    () => undefined,
  );
}

/** "Deferred 4×" and "Deferred 4 times" (§6): the one term for repeated deferral. */
export const deferredLabel = (count: number, style: "compact" | "sentence" = "compact") =>
  style === "compact" ? `Deferred ${count}×` : `Deferred ${pluralize(count, "time")}`;

