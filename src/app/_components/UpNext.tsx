"use client";

import { useState } from "react";
import { openPalette } from "@/components/shell/CommandPalette";
import { AddTaskRow } from "@/components/task/AddTaskRow";
import { TaskList, TaskRow } from "@/components/task/TaskRow";
import { Button } from "@/components/ui/Button";
import { GroupHeader, SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { fmtTime, pluralize } from "@/lib/format";
import type { Snapshot } from "@/lib/snapshot";
import type { PlanBlock, ScoredTask } from "@/lib/types";
import { dayFrom, dayOf, isForToday, waitsPastToday } from "./days";
import { RescheduleMenu } from "./Reschedule";

/*
 * Up next (§5.1): one deduplicated list without the Now task or the spine's planned rows, in the engine's order, grouped into
 * Overdue (with Reschedule), Today (due or scheduled on or before today) and Later; a task moved
 * past today (Not today) waits for its day, overdue or not. At most six
 * rows (five on a phone), then "All N tasks". Comfortable rows; the inline Add task row parses as
 * they type.
 */

const isOpen = (t: Pick<ScoredTask, "status">) => t.status === "todo" || t.status === "in_progress";

export type UpNextGroups = { overdue: ScoredTask[]; today: ScoredTask[]; later: ScoredTask[] };

/**
 * The groups for a snapshot. Membership is read from each task's own dates, so an optimistic
 * change (Not today, a reschedule) moves the row at once. `keep` holds rows that are mid-completion
 * where they are, so the completion choreography can finish. `exclude` holds the tasks the spine
 * already shows as rows (spineTaskIds): each task appears once on the page, and the list refills
 * from the ranking.
 */
export function upNextGroups(
  s: Pick<Snapshot, "dueToday" | "topTasks">,
  opts: { nowTaskId: number | null; now: Date; cap: number; keep: (t: ScoredTask) => boolean; exclude?: ReadonlySet<number> },
): UpNextGroups {
  const today = dayFrom(opts.now, 0);
  const seen = new Set<number>();
  const pool = [...s.dueToday, ...s.topTasks]
    .filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)))
    // Not today means not on Today: a task moved to a later day waits for it, even an overdue one.
    .filter((t) => !waitsPastToday(t, today))
    // A task of an archived or done project (shelved) stays on its project and the Tasks page, not here.
    .filter((t) => t.id !== opts.nowTaskId && !opts.exclude?.has(t.id) && !t.blocked && !t.shelved && (isOpen(t) ? true : opts.keep(t)))
    // Both lists come from one ranking; merge them back into its order.
    .sort((a, b) => b.score - a.score);
  const groups: UpNextGroups = { overdue: [], today: [], later: [] };
  let left = opts.cap;
  const take = (list: ScoredTask[], t: ScoredTask) => {
    if (left <= 0) return;
    list.push(t);
    left--;
  };
  const deadline = (t: ScoredTask) => dayOf(t.deadline);
  for (const t of pool) if (deadline(t) && deadline(t)! < today) take(groups.overdue, t);
  for (const t of pool) if (!groups.overdue.includes(t) && isForToday(t, today)) take(groups.today, t);
  for (const t of pool) if (!groups.overdue.includes(t) && !groups.today.includes(t)) take(groups.later, t);
  return groups;
}

/** "17:30": a task's plan block today, the next one that hasn't ended (planned past the spine's cap). */
function timeboxes(blocks: readonly PlanBlock[] | undefined, now: Date): Map<number, string> {
  const hm = fmtTime(now);
  const out = new Map<number, string>();
  for (const b of blocks ?? []) if (b.task_id != null && b.end > hm && !out.has(b.task_id)) out.set(b.task_id, b.start);
  return out;
}

export type UpNextProps = {
  snapshot: Snapshot;
  now: Date;
  /** Open tasks in all, for "All 10 tasks" (the shell's count is the freshest). */
  openCount: number;
  /** From upNextGroups; the page also hands them to Coming up, which leaves them out. */
  groups: UpNextGroups;
  className?: string;
};

/** Holds the ids shown last render, so a row completing in place stays until its choreography ends. */
export function useShownIds(): [(t: ScoredTask) => boolean, (ids: number[]) => void] {
  const [shown, setShown] = useState<readonly number[]>([]);
  const keep = (t: ScoredTask) => shown.includes(t.id);
  const sync = (ids: number[]) => {
    if (ids.length !== shown.length || ids.some((id, i) => id !== shown[i])) setShown(ids);
  };
  return [keep, sync];
}

export function UpNext({ snapshot, now, openCount, groups, className }: UpNextProps) {
  const boxes = timeboxes(snapshot.plan?.blocks, now);
  const sections: { key: string; title: string; tasks: ScoredTask[] }[] = [
    { key: "overdue", title: "Overdue", tasks: groups.overdue },
    { key: "today", title: "Today", tasks: groups.today },
    { key: "later", title: "Later", tasks: groups.later },
  ].filter((g) => g.tasks.length > 0);
  const empty = sections.length === 0;

  return (
    <section aria-labelledby="up-next-title" className={className}>
      <SectionHeader
        id="up-next-title"
        title="Up next"
        link={openCount > 0 ? { label: `All ${pluralize(openCount, "task")}`, href: "/tasks" } : undefined}
      />
      {empty ? (
        <EmptyState
          size="section"
          title="Nothing due today."
          action={
            <Button variant="ghost" size="sm" onClick={() => openPalette({ mode: "new-task" })}>
              Add task
            </Button>
          }
        />
      ) : (
        <>
          {sections.map((g, i) => (
            <div key={g.key} className={cx(i > 0 && "mt-6")}>
              <GroupHeader
                title={g.title}
                action={g.key === "overdue" ? <RescheduleMenu tasks={g.tasks} now={now} /> : undefined}
              />
              <TaskList label={g.title}>
                {g.tasks.map((t, j) => (
                  <TaskRow
                    key={t.id}
                    task={t}
                    density="comfortable"
                    timebox={boxes.get(t.id) ?? null}
                    fold={i === 0 && j === 0}
                  />
                ))}
              </TaskList>
            </div>
          ))}
          <AddTaskRow density="comfortable" className="mt-0.5" />
        </>
      )}
    </section>
  );
}

