"use client";

import { useId } from "react";
import Link from "next/link";
import { ChevronRight, Ellipsis, Play, Plus } from "lucide-react";
import { taskActions } from "@/components/task/actions";
import { openTaskComposer } from "@/components/task/TaskComposer";
import { TaskList, TaskRow } from "@/components/task/TaskRow";
import { Button, IconButton } from "@/components/ui/Button";
import { HealthDot, Icon } from "@/components/ui/glyphs";
import { Menu } from "@/components/ui/Menu";
import { cx, focusRing } from "@/components/ui/utils";
import type { Health } from "@/lib/health";
import type { Goal, Project, ScoredTask } from "@/lib/types";
import { updateProject } from "./actions";
import { isClosedProject, kindIcon, priorityWord, STATUS_LABEL } from "./project";
import { ProjectMenuItems } from "./ProjectMenu";

export type ProjectRowModel = {
  project: Project;
  goal: Pick<Goal, "id" | "title"> | null;
  /** Open tasks in ranked order. */
  open: ScoredTask[];
  /** The first open task that isn't waiting on another. */
  top: ScoredTask | null;
  /** Up next line 2: reasons, else the next publish, else the estimate. */
  reason: string;
  /** Null for a done or archived project: the Status column says Done or Archived instead. */
  health: Health | null;
  done7: number;
  /** Last 7 days line 2: "4 open", or a startup's key metric ("Users 380, +9"). */
  note: string;
};

/**
 * The project columns (§5.5). The list is an @container: below 920px of list width (a pushed
 * Inspector, a narrow window) the Last 7 days and Priority columns drop. Health is 152px, so its
 * longest word, "New, nothing done yet" (135px at text-ui), fits beside the dot unclipped.
 */
export const PROJECT_GRID = cx(
  "grid grid-cols-[minmax(0,240px)_minmax(0,1fr)_152px_120px_72px_32px] gap-x-3",
  "@max-[920px]:grid-cols-[minmax(0,200px)_minmax(0,1fr)_152px_32px]",
);
const WIDE_ONLY = "@max-[920px]:hidden";

/** Creates the free-text next action as a real task and clears it from the project. */
function turnIntoTask(p: Project) {
  if (!p.next_action) return;
  void taskActions.create({ title: p.next_action, project_id: p.id, goal_id: p.goal_id }).then((task) => {
    if (task) void updateProject(p, { next_action: null });
  });
}

export function ProjectRow({
  model,
  expanded,
  onToggle,
  onEdit,
}: {
  model: ProjectRowModel;
  expanded: boolean;
  onToggle: () => void;
  onEdit: () => void;
}) {
  const { project: p, goal, top, open } = model;
  // Done or archived: its open tasks are what was left, not up next, so no Start and no health.
  const closed = isClosedProject(p);
  const status = STATUS_LABEL[p.status] ?? p.status;
  const peek = open.filter((t) => t.id !== top?.id).slice(0, 3);
  const peekId = useId();
  const href = `/projects/${p.id}`;
  const Kind = kindIcon(p.kind);
  const addTask = () => openTaskComposer({ defaults: { project_id: p.id, goal_id: p.goal_id } });
  const menu = (className?: string) => (
    <Menu
      label={`Actions for ${p.name}`}
      placement="bottom-end"
      trigger={<IconButton icon={Ellipsis} label={`Actions for ${p.name}`} className={cx("relative z-1", className)} />}
    >
      <ProjectMenuItems project={p} onEdit={onEdit} />
    </Menu>
  );

  return (
    <li className="flex flex-col">
      {/* Desktop: two-line columns. The name is a link stretched over the row; controls sit above it. */}
      <div
        className={cx(
          PROJECT_GRID,
          "group/project relative -mx-3 min-h-16 items-center rounded-md bg-surface px-3 py-2 max-md:hidden",
          "transition-colors duration-150 hover:bg-hover hover:duration-0",
          "has-[[data-row-link]:focus-visible]:outline-2 has-[[data-row-link]:focus-visible]:-outline-offset-2",
          "has-[[data-row-link]:focus-visible]:outline-solid has-[[data-row-link]:focus-visible]:outline-accent",
        )}
      >
        <div className="flex min-w-0 flex-col justify-center gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="relative flex size-4 shrink-0 items-center justify-center">
              <Icon
                icon={Kind}
                className={cx(
                  "text-fg-3 transition-opacity duration-150",
                  expanded ? "opacity-0" : "group-hover/project:opacity-0 group-focus-within/project:opacity-0",
                )}
              />
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={expanded ? peekId : undefined}
                aria-label={`Next steps in ${p.name}`}
                onClick={onToggle}
                className={cx(
                  "absolute inset-0 z-1 flex items-center justify-center rounded-sm text-fg-3 hover:text-fg before:absolute before:-inset-1.5",
                  "transition-opacity duration-150",
                  expanded ? "opacity-100" : "opacity-0 group-hover/project:opacity-100 focus-visible:opacity-100",
                  focusRing,
                )}
              >
                <Icon icon={ChevronRight} size={12} className={cx("transition-[rotate] duration-150", expanded && "rotate-90")} />
              </button>
            </span>
            <Link
              href={href}
              data-row-link=""
              onKeyDown={(e) => {
                if (e.key !== " ") return;
                e.preventDefault();
                onToggle();
              }}
              // pt-1 -mt-1: a 24px box that ends where the goal link's begins (see below).
              className="-mt-1 min-w-0 truncate pt-1 text-body font-medium text-fg outline-none after:absolute after:inset-0 after:rounded-md"
            >
              {p.name}
            </Link>
          </div>
          {goal && (
            // A 24px target (WCAG 2.5.8) inside the row link, without moving the line: padding cancelled
            // by margins. It takes the 2px gap above and 6px below, so it meets the name's 24px box
            // instead of overlapping it. The ring stays on the text (the span), clear of the name's
            // descenders, so the span truncates and the link does not clip it.
            <Link
              href={`/goals?panel=goal:${goal.id}`}
              className="group/goal relative z-1 ml-6 -mt-0.5 -mb-1.5 flex w-fit max-w-[calc(100%-24px)] pt-0.5 pb-1.5 outline-none"
            >
              <span
                className={cx(
                  "truncate rounded-sm text-meta text-fg-3 group-hover/goal:text-fg-2 group-hover/goal:underline",
                  "group-focus-visible/goal:outline-2 group-focus-visible/goal:outline-offset-2 group-focus-visible/goal:outline-accent group-focus-visible/goal:outline-solid",
                )}
              >
                {goal.title}
              </span>
            </Link>
          )}
        </div>

        <div className="relative flex min-w-0 flex-col justify-center gap-0.5 self-stretch bg-inherit">
          {closed ? (
            // What the project left open, quietly: shelved work, never offered as a focus session.
            top ? (
              <>
                <span className="truncate text-body text-fg-2" title={top.title}>
                  {top.title}
                </span>
                {model.reason && <span className="truncate text-meta text-fg-3">{model.reason}</span>}
              </>
            ) : (
              <span className="text-ui text-fg-3">Nothing left open</span>
            )
          ) : top ? (
            <>
              <span className="truncate text-body text-fg" title={top.title}>
                {top.title}
              </span>
              {model.reason && <span className="truncate text-meta text-fg-3">{model.reason}</span>}
              {/* Start on hover or focus: solid, reserves no width (§4.7). */}
              <span
                className={cx(
                  "pointer-events-none absolute inset-y-0 right-0 z-1 flex items-center bg-inherit pl-2 opacity-0",
                  "group-hover/project:pointer-events-auto group-hover/project:opacity-100",
                  "group-focus-within/project:pointer-events-auto group-focus-within/project:opacity-100",
                )}
              >
                <Button
                  size="sm"
                  icon={Play}
                  onClick={() => void taskActions.startFocus(top)}
                  aria-label={`Start focus on ${top.title}`}
                >
                  Start
                </Button>
              </span>
            </>
          ) : p.next_action ? (
            <>
              <span className="truncate text-body text-fg-2">{p.next_action}</span>
              <span className="flex">
                <Button variant="ghost" size="sm" className="relative z-1 -ml-2.5" onClick={() => turnIntoTask(p)}>
                  Turn into task
                </Button>
              </span>
            </>
          ) : (
            <span className="flex items-center gap-3">
              <span className="text-ui text-fg-3">No next step</span>
              <Button variant="ghost" size="sm" icon={Plus} className="relative z-1" onClick={addTask}>
                Add next task
              </Button>
            </span>
          )}
        </div>

        <div className="flex min-w-0 items-center text-ui text-fg-2">
          {model.health && !closed ? (
            <HealthDot health={model.health.tone} label={model.health.label} />
          ) : (
            <span className="truncate text-fg-3">{status}</span>
          )}
        </div>

        <div className={cx("flex min-w-0 flex-col justify-center gap-0.5", WIDE_ONLY)}>
          <span className="text-ui text-fg-2 tabular">{model.done7} done</span>
          <span className="truncate text-meta text-fg-3 tabular">{model.note}</span>
        </div>

        <span className={cx("text-ui text-fg-2", WIDE_ONLY)}>{priorityWord(p.priority)}</span>

        <span className="flex justify-end">{menu()}</span>
      </div>

      {/* The peek: the next steps after Up next (which the row already names), confined to the
          Project and Up next tracks so their dates end on the Up next column's right edge. A closed
          project's peek is the rest of what it left open: shelved, so no Start focus and no Add task. */}
      {expanded && (
        <div id={peekId} className={cx(PROJECT_GRID, "-mx-3 px-3 pb-3 max-md:hidden")}>
          <div className="col-span-2 min-w-0 pl-6">
            {peek.length > 0 && (
              <TaskList label={`Next steps in ${p.name}`} startable={!closed}>
                {peek.map((t) => (
                  <TaskRow key={t.id} task={t} density="comfortable" showContext={false} />
                ))}
              </TaskList>
            )}
            {!closed && (
              <Button variant="ghost" size="sm" icon={Plus} flush="start" onClick={addTask}>
                Add task
              </Button>
            )}
            {p.notes && <p className="mt-1 line-clamp-1 max-w-[68ch] text-ui text-fg-3">{p.notes}</p>}
          </div>
        </div>
      )}

      {/* Phone: three lines, a visible ⋯ (§5.5 mobile). */}
      <div className="relative flex min-h-13 items-start gap-2 py-2 md:hidden">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Link
            href={href}
            className={cx(
              "min-w-0 truncate text-touch font-medium text-fg after:absolute after:inset-0",
              "outline-none focus-visible:underline",
            )}
          >
            {p.name}
          </Link>
          <p className="truncate text-meta text-fg-2">
            {closed
              ? top
                ? `Left open: ${top.title}`
                : "Nothing left open"
              : top
                ? `Next: ${top.title}`
                : p.next_action
                  ? `Next: ${p.next_action}`
                  : "No next step"}
          </p>
          <p className="flex min-w-0 items-center gap-3 text-meta text-fg-3">
            {model.health && !closed ? <HealthDot health={model.health.tone} label={model.health.label} /> : <span className="shrink-0">{status}</span>}
            <span className="shrink-0 tabular">{open.length} open</span>
          </p>
        </div>
        {/* 44px target, its glyph centred on the name line. */}
        {menu("-mr-2 -mt-2")}
      </div>
    </li>
  );
}

