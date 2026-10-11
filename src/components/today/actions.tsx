"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { planPrep } from "@/app/university/_components/PrepPlan";
import { askAssistant } from "@/components/assistant/store";
import { openPalette } from "@/components/shell/CommandPalette";
import { completeFocus, stopFocus, type FocusRef } from "@/components/shell/FocusPlayer";
import { usePanel } from "@/components/shell/Inspector";
import { taskActions } from "@/components/task/actions";
import type { AnyTask } from "@/components/task/options";
import { quoted } from "@/components/ui/utils";
import { deferCommit, mutate } from "@/lib/client";
import type { DayState } from "@/lib/profile";
import type { CalendarEvent, Task } from "@/lib/types";
import * as sample from "./sample";

/*
 * Everything the Today composites do to data, in one seam. By default these are the real actions
 * (C's taskActions, the focus API, the assistant, the palette, the Inspector). Specimens wrap
 * themselves in <TodayActionsProvider> to replace them, so the kit never writes or asks.
 */

export type AskRequest = { label: string; message: string; mode: string };

export type TodayActions = {
  /** Completes a task: "Completed “X”" with Undo. */
  complete: (t: AnyTask) => void;
  /** Not today (1), a number of days, or a YYYY-MM-DD. */
  defer: (t: AnyTask, when?: number | string) => void;
  startFocus: (t: AnyTask, minutes?: number | null) => void;
  /** Ends the running session and completes its task. */
  completeFocus: (t: AnyTask) => void;
  /** Ends the running session; the time is logged. */
  stopFocus: (t: AnyTask) => void;
  breakDown: (t: AnyTask) => void;
  ask: (request: AskRequest) => void;
  openTask: (id: number) => void;
  openInbox: () => void;
  /** New task in the palette; `defaults` prefill it (the graded item's course and assessment). */
  newTask: (defaults?: Partial<Task>) => void;
  /** Plan prep for a course's upcoming work (University's action, POST /api/prep); resolves when it's done, the toast reporting it. */
  planPrep: (courseId: number, courseName: string) => Promise<unknown>;
  /** Marks a graded item done (handed in or sat), as University's Done does: it leaves the Now block and waits for a grade. */
  markItemDone: (item: { id: number; title: string }) => void;
  loadSample: () => void;
  deleteEvent: (e: Pick<CalendarEvent, "id" | "title">) => void;
  /**
   * Saves today's ranking inputs (PUT /api/profile {day}) and re-ranks. `optimistic` is what the
   * dashboard shows until the server answers: the day state and the minutes the ranking will use.
   */
  setDay: (
    patch: Partial<Pick<DayState, "energy" | "available_min">>,
    optimistic: { day: Partial<DayState>; availableMin: number | null },
  ) => void;
};

/** The running session on the Now task, for the focus player's own actions (one implementation, one Undo). */
const sessionOf = (t: AnyTask): FocusRef => ({ task_id: t.id, task_title: t.title, label: t.title });

function useRealActions(): TodayActions {
  const { open } = usePanel();
  return useMemo(
    () => ({
      complete: (t) => void taskActions.complete(t),
      defer: (t, when = 1) => void taskActions.defer(t, when),
      startFocus: (t, minutes) => void taskActions.startFocus(t, minutes),
      completeFocus: (t) => completeFocus(sessionOf(t)),
      stopFocus: (t) => stopFocus(sessionOf(t)),
      breakDown: (t) => taskActions.breakDown(t),
      ask: (request) => askAssistant(request),
      openTask: (id) => open("task", id),
      openInbox: () => open("inbox"),
      newTask: (defaults) => openPalette({ mode: "new-task", defaults }),
      planPrep: (courseId, courseName) => planPrep(courseId, courseName),
      markItemDone: (item) =>
        void mutate(`/api/data/assessments/${item.id}`, "PATCH", { status: "done" }, {
          optimistic: (draft) =>
            draft.update<{ lead?: { id: number } | null }>("/api/dashboard", (s) => (s && s.lead?.id === item.id ? { ...s, lead: null } : s)),
          toast: `Couldn't mark ${quoted(item.title)} done.`,
        }).catch(() => undefined),
      // Refused unless the database is truly empty; the toast's Undo removes it again.
      loadSample: () => void sample.loadSample(),
      deleteEvent: (e) =>
        void deferCommit(`/api/data/events/${e.id}`, "DELETE", undefined, {
          optimistic: (draft) => {
            const drop = <T extends { events?: { id: number }[] }>(d: T): T =>
              d && Array.isArray(d.events) ? { ...d, events: d.events.filter((x) => x.id !== e.id) } : d;
            draft.update<{ events?: { id: number }[] }>((url) => url === "/api/dashboard" || url.startsWith("/api/calendar?"), drop);
          },
          toast: `Deleted ${quoted(e.title)}`,
          error: `Couldn't delete ${quoted(e.title)}.`,
        }),
      // Both caches that carry today's day state change at once: the dashboard (Today) and
      // /api/profile (the ranking line off Today, Settings).
      setDay: (patch, optimistic) =>
        void mutate("/api/profile", "PUT", { day: patch }, {
          optimistic: (draft) => {
            draft.update<{ day: DayState; availableMin: number | null }>("/api/dashboard", (s) =>
              s ? { ...s, day: { ...s.day, ...optimistic.day }, availableMin: optimistic.availableMin } : s,
            );
            draft.update<{ day: DayState }>("/api/profile", (p) => (p ? { ...p, day: { ...p.day, ...optimistic.day } } : p));
          },
          toast: "Couldn't change the ranking.",
        }).catch(() => undefined),
    }),
    [open],
  );
}

const Overrides = createContext<Partial<TodayActions> | null>(null);

/** Replaces some or all Today actions below it (kit specimens, tests). Nested providers merge. */
export function TodayActionsProvider({ value, children }: { value: Partial<TodayActions>; children: ReactNode }) {
  const parent = useContext(Overrides);
  const merged = useMemo(() => (parent ? { ...parent, ...value } : value), [parent, value]);
  return <Overrides.Provider value={merged}>{children}</Overrides.Provider>;
}

/** The actions in effect: overrides from the nearest provider, else the real ones. */
export function useTodayActions(): TodayActions {
  const real = useRealActions();
  const overrides = useContext(Overrides);
  return useMemo(() => (overrides ? { ...real, ...overrides } : real), [real, overrides]);
}

