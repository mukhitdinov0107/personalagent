"use client";

import { useState, useSyncExternalStore } from "react";
import { CalendarDays, ListChecks } from "lucide-react";
import { OFFLINE_REASON, useAssistantOffline } from "@/components/assistant/store";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/glyphs";
import { toast } from "@/components/ui/Toast";
import { cx } from "@/components/ui/utils";
import { api, refreshAll, useData, useNow } from "@/lib/client";
import { dueLabel, formatDay, pluralize } from "@/lib/format";
import type { PrepRun, PrepSummary } from "@/lib/prep";
import type { Assessment, Task } from "@/lib/types";

/*
 * Prep plans on University (docs/DESIGN.md §5.4, erratum): upcoming dated work with no plan gets
 * one action, Plan prep, which asks the assistant for the steps toward each item. Steps become
 * tasks two weeks ahead, so the note under a course's Prep says how many are still to come.
 */

export type PrepData = { unplanned: Assessment[]; plans: PrepSummary[] };

// One run at a time per scope ("all" or a course id), shared by the page and the course panel.
let running: readonly string[] = [];
const listeners = new Set<() => void>();
const setRunning = (next: readonly string[]) => {
  running = next;
  listeners.forEach((l) => l());
};
function useRunning(key: string): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => running.includes(key) || (key !== "all" && running.includes("all")),
    () => false,
  );
}

/** Plans prep for one course or every course with unplanned work; the toast reports what happened. */
export function planPrep(courseId?: number, courseName?: string): Promise<unknown> {
  const key = courseId ? `c${courseId}` : "all";
  if (running.includes(key)) return Promise.resolve();
  setRunning([...running, key]);
  const work = api<PrepRun[]>("/api/prep", "POST", courseId ? { course_id: courseId } : {}).finally(() => {
    setRunning(running.filter((k) => k !== key));
    void refreshAll();
  });
  return toast
    .promise(work, {
      loading: courseName ? `Planning prep for ${courseName}…` : "Planning prep…",
      success: (runs) => {
        const ok = runs.filter((r) => !r.error);
        const tasks = ok.reduce((n, r) => n + r.tasks, 0);
        const steps = ok.reduce((n, r) => n + r.steps, 0);
        const left = ok.reduce((n, r) => n + (r.left ?? 0), 0);
        const failed = runs.length - ok.length;
        // Items the assistant left out stay unplanned, and the row above offers Plan prep again.
        const unplanned = left ? ` ${pluralize(left, "item")} still ${left === 1 ? "has" : "have"} no plan. Plan prep again to try once more.` : "";
        if (!steps && !failed) return left ? { message: "Couldn't plan every item", detail: unplanned.trim(), duration: 8000 } : { message: "Nothing needed a prep plan" };
        return {
          message: courseName ? `Planned prep for ${courseName}` : `Planned prep for ${pluralize(ok.length, "course")}`,
          detail:
            `${pluralize(tasks, "prep task")} scheduled now. The rest appear as their dates get close.` +
            unplanned +
            (failed ? ` Couldn't plan ${pluralize(failed, "course")}: ${runs.find((r) => r.error)?.error}` : ""),
          duration: 8000,
        };
      },
      error: (e) => ({ message: "Couldn't plan prep.", detail: e instanceof Error ? e.message : undefined, tone: "error" }),
    })
    .catch(() => undefined);
}

/** The page row: "12 upcoming items have no prep plan. Plan prep". Hidden when everything is planned. */
export function PrepNotice({ className }: { className?: string }) {
  const { data } = useData<PrepData>("/api/prep");
  const offline = useAssistantOffline();
  const busy = useRunning("all");
  // Each course is its own request to the assistant: with more than one, say how many and ask first.
  const [asking, setAsking] = useState(false);
  const items = data?.unplanned ?? [];
  if (!items.length) return null;
  const courses = new Set(items.map((a) => a.course_id)).size;
  return (
    <div className={cx("flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1", className)}>
      <Icon icon={ListChecks} className="text-fg-3" />
      <p className="min-w-0 flex-1 text-ui text-fg-2">
        {pluralize(items.length, "upcoming item")} in {pluralize(courses, "course")} {items.length === 1 ? "has" : "have"} no prep plan.
      </p>
      <Button
        size="sm"
        loading={busy}
        disabled={offline}
        title={offline ? OFFLINE_REASON : undefined}
        onClick={() => (courses > 1 ? setAsking(true) : void planPrep())}
      >
        {courses > 1 ? "Plan prep…" : "Plan prep"}
      </Button>
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={`Plan prep for ${pluralize(courses, "course")}?`}
        width="confirm"
        submitLabel={`Plan prep for ${pluralize(courses, "course")}`}
        onSubmit={() => {
          setAsking(false);
          void planPrep();
        }}
      >
        <p className="text-ui text-fg-2">
          The assistant plans each course on its own, so this asks it {courses} times, one course after another. Planning one course from its
          panel asks once.
        </p>
      </Dialog>
    </div>
  );
}

/** Prep tasks in the order they're meant to be done: Do on day, then the order the plan made them; undated last. */
export const byDoOrder = (a: Pick<Task, "id" | "scheduled_for">, b: Pick<Task, "id" | "scheduled_for">) =>
  (a.scheduled_for?.slice(0, 10) ?? "9999").localeCompare(b.scheduled_for?.slice(0, 10) ?? "9999") || a.id - b.id;

/** One course's prep plans; the course panel's groups and CoursePrepNote share the request. */
export function useCoursePrep(courseId: number): PrepData | null {
  return useData<PrepData>(`/api/prep?course_id=${courseId}`).data ?? null;
}

/**
 * A plan's steps still waiting for their day, in do order, after its open prep tasks: each with the
 * day it's planned for. They become tasks as that day gets close, so they read as quiet lines, not
 * rows to act on yet; the columns line up with the TaskRows above.
 */
export function LaterSteps({ steps, label }: { steps: PrepSummary["later"]; label: string }) {
  const now = useNow();
  if (!steps.length) return null;
  return (
    <ul aria-label={label} className="flex flex-col">
      {steps.map((s) => (
        // relative: the sr-only "Planned for" anchors to its row. The pushed Inspector's body is not
        // positioned, so anchored to the page instead it made the document itself scroll (§3.1).
        <li key={s.id} title={`${s.title}. It becomes a task as its day gets close.`} className="relative grid min-h-9 grid-cols-[20px_minmax(0,1fr)_88px] items-center gap-x-3 px-2 max-md:px-3">
          <span aria-hidden />
          <span className="min-w-0 truncate text-body text-fg-3">{s.title}</span>
          <span className="inline-flex min-w-0 items-center justify-end gap-1 text-meta text-fg-3">
            <Icon icon={CalendarDays} size={12} />
            <span className="truncate">
              <span className="sr-only">Planned for </span>
              {now ? dueLabel(s.day, now)?.text : formatDay(s.day, null)}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Under a course's Prep: unplanned work with its action, and how many planned steps are still to come. */
export function CoursePrepNote({ courseId, courseName, hasTasks }: { courseId: number; courseName: string; hasTasks: boolean }) {
  const { data } = useData<PrepData>(`/api/prep?course_id=${courseId}`);
  const offline = useAssistantOffline();
  const busy = useRunning(`c${courseId}`);
  const [asked, setAsked] = useState(false);
  if (!data) return null;
  const unplanned = data.unplanned.length;
  const waiting = data.plans.reduce((n, p) => n + p.waiting, 0);
  if (!unplanned && !waiting) return hasTasks ? null : <p className="mt-2 text-ui text-fg-3">No prep tasks open.</p>;
  return (
    <div className="mt-2 flex flex-col gap-1">
      {unplanned > 0 && (
        <div className="flex min-h-8 items-center gap-3">
          <p className="min-w-0 flex-1 text-ui text-fg-2">{pluralize(unplanned, "upcoming item")} without a prep plan.</p>
          <Button
            variant="ghost"
            size="sm"
            flush="end"
            loading={busy || asked}
            disabled={offline}
            title={offline ? OFFLINE_REASON : undefined}
            onClick={() => {
              setAsked(true);
              void planPrep(courseId, courseName).finally(() => setAsked(false));
            }}
          >
            Plan prep
          </Button>
        </div>
      )}
      {waiting > 0 && (
        <p className="text-meta text-fg-3">
          {pluralize(waiting, "more prep task")} {waiting === 1 ? "appears" : "appear"} as {waiting === 1 ? "its date gets" : "their dates get"} close.
        </p>
      )}
    </div>
  );
}

