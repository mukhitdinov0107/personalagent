"use client";

import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { AddTaskRow } from "@/components/task/AddTaskRow";
import { TaskList, TaskRow } from "@/components/task/TaskRow";
import { Button, IconButton } from "@/components/ui/Button";
import { GroupHeader } from "@/components/ui/SectionHeader";
import { EmptyState } from "@/components/ui/States";
import { parseUtc } from "@/lib/format";
import type { Project, ScoredTask, Task } from "@/lib/types";
import { isClosedProject } from "./project";

type Group = { key: string; label: string; cats: string[] | null; preset: string | null; empty: string };

/** Startups sort their backlog Things-style (§5.6); every other kind has one Open list. */
const STARTUP_GROUPS: Group[] = [
  { key: "unsorted", label: "Unsorted", cats: null, preset: null, empty: "Nothing unsorted." },
  {
    key: "roadmap",
    label: "Roadmap and features",
    cats: ["feature", "roadmap"],
    preset: "feature",
    empty: "No roadmap tasks.",
  },
  { key: "bugs", label: "Bugs", cats: ["bug"], preset: "bug", empty: "No bugs." },
  {
    key: "growth",
    label: "Growth and marketing",
    cats: ["growth", "marketing", "validation"],
    preset: "growth",
    empty: "No growth tasks.",
  },
];
const OPEN_GROUP: Group[] = [{ key: "open", label: "Open", cats: null, preset: null, empty: "Nothing open." }];

const PAGE = 15;

/**
 * Tasks (§5.6): headings over a hairline, each with an inline add that presets its category; an
 * empty heading collapses to one line. Ranked order everywhere. Completed and Cancelled fold away.
 */
export function TasksTab({ project: p, open, tasks }: { project: Project; open: ScoredTask[]; tasks: Task[] }) {
  const groups = p.kind === "startup" ? STARTUP_GROUPS : OPEN_GROUP;
  const known = new Set(groups.flatMap((g) => g.cats ?? []));
  // A done or archived project's open tasks are shelved (§5.5): no Start focus on any row.
  const closed = isClosedProject(p);
  const [adding, setAdding] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [doneShown, setDoneShown] = useState(PAGE);
  const [showCancelled, setShowCancelled] = useState(false);

  const done = tasks
    .filter((t) => t.status === "done")
    .sort(
      (a, b) =>
        (b.completed_at ? parseUtc(b.completed_at).getTime() : 0) - (a.completed_at ? parseUtc(a.completed_at).getTime() : 0),
    );
  const cancelled = tasks.filter((t) => t.status === "cancelled");

  return (
    <div className="flex flex-col gap-6">
      {groups.map((g) => {
        const rows = open.filter((t) => (g.cats ? g.cats.includes(t.category ?? "") : !known.has(t.category ?? "")));
        const defaults: Partial<Task> = { project_id: p.id, goal_id: p.goal_id, ...(g.preset ? { category: g.preset } : {}) };
        const isAdding = adding === g.key;
        if (!rows.length && !isAdding)
          return (
            <EmptyState
              key={g.key}
              size="section"
              title={g.empty}
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  icon={Plus}
                  onClick={() => setAdding(g.key)}
                  aria-label={`Add task to ${g.label}`}
                >
                  Add
                </Button>
              }
            />
          );
        return (
          <section key={g.key} aria-labelledby={`group-${g.key}`}>
            <h3
              id={`group-${g.key}`}
              className="flex h-8 items-center gap-1.5 border-b border-line text-ui font-semibold text-fg max-md:h-11"
            >
              <span className="truncate">{g.label}</span>
              <span className="font-normal text-fg-3 tabular">{rows.length}</span>
              <IconButton
                icon={Plus}
                label={`Add task to ${g.label}`}
                className="ml-auto -mr-1.5"
                onClick={() => setAdding(isAdding ? null : g.key)}
              />
            </h3>
            {isAdding && <AutoFocusAdd defaults={defaults} label={g.label} />}
            {rows.length > 0 && (
              <TaskList label={g.label} className="mt-1" startable={!closed}>
                {rows.map((t) => (
                  <TaskRow key={t.id} task={t} density="comfortable" showContext={false} />
                ))}
              </TaskList>
            )}
          </section>
        );
      })}

      {done.length > 0 && (
        <section aria-label="Completed">
          <GroupHeader
            title="Completed"
            count={done.length}
            collapsed={!showDone}
            onToggle={() => setShowDone((s) => !s)}
            stickTo="subbar"
          />
          {showDone && (
            <>
              <TaskList label="Completed" collapseDone={false}>
                {done.slice(0, doneShown).map((t) => (
                  <TaskRow key={t.id} task={t} density="comfortable" showContext={false} trailing="none" />
                ))}
              </TaskList>
              {done.length > doneShown && (
                <Button variant="ghost" size="sm" className="mt-1 -ml-2.5" onClick={() => setDoneShown((n) => n + PAGE)}>
                  Show more
                </Button>
              )}
            </>
          )}
        </section>
      )}

      {cancelled.length > 0 && (
        <section aria-label="Cancelled">
          <GroupHeader
            title="Cancelled"
            count={cancelled.length}
            collapsed={!showCancelled}
            onToggle={() => setShowCancelled((s) => !s)}
            stickTo="subbar"
          />
          {showCancelled && (
            <TaskList label="Cancelled" collapseDone={false}>
              {cancelled.map((t) => (
                <TaskRow key={t.id} task={t} density="comfortable" showContext={false} trailing="none" />
              ))}
            </TaskList>
          )}
        </section>
      )}
    </div>
  );
}

/** The inline add, focused as it opens from a heading's plus. */
function AutoFocusAdd({ defaults, label }: { defaults: Partial<Task>; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, []);
  return (
    <div ref={ref} className="mt-1">
      <AddTaskRow defaults={defaults} density="comfortable" placeholder={`Add to ${label}`} />
    </div>
  );
}

