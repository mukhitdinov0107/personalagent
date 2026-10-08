"use client";

import Link from "next/link";
import { Play } from "lucide-react";
import { taskActions } from "@/components/task/actions";
import { TaskList, TaskRow } from "@/components/task/TaskRow";
import { Button } from "@/components/ui/Button";
import { AreaDot } from "@/components/ui/glyphs";
import { cx, focusRing } from "@/components/ui/utils";
import { fmtDuration } from "@/lib/format";
import { useShortcut } from "@/lib/keys";
import type { Project, Task } from "@/lib/types";
import { isOpen, pendingNextAction } from "./learning";

/*
 * One active learning project (§5.8): its name links to the workspace, focus and progress on the
 * right, the next unblocked task with visible Start and Not today, and the rest as comfortable rows
 * (up to five in all). Every row runs full width, so the estimates share one right-hand column. The
 * skills it trains are not repeated here: Skills sits on the same page. `tasks` come in the ranking
 * engine's order, so the next task is the one the project's Up next offers, under the same verb.
 */

const SHOWN = 5;

/** The title of the open task this one waits on, from the project's own list. */
function blockerOf(t: Task, tasks: readonly Task[]): string | null | undefined {
  if (!t.depends_on) return null;
  const dep = tasks.find((x) => x.id === t.depends_on);
  // Not in this project's list: let the row resolve it from the cached task lists.
  if (!dep) return undefined;
  return isOpen(dep) ? dep.title : null;
}

export function BuildBlock({
  project: p,
  tasks,
  shortcuts,
}: {
  project: Project;
  tasks: Task[];
  /** F and T start or defer this block's next task (the first block only). */
  shortcuts: boolean;
}) {
  const open = tasks.filter(isOpen);
  const done = tasks.filter((t) => t.status === "done").length;
  const total = open.length + done;
  const next = open.find((t) => !blockerOf(t, tasks));
  // Up next's rule (projects UpNext, NowBlock): deferred three times or more, ten minutes instead of
  // the estimate; an in-progress task resumes; no estimate, "Start focus".
  const minutes = next ? (next.reschedule_count >= 3 ? 10 : next.estimate_min) : null;
  const verb = next?.status === "in_progress" ? "Resume" : "Start";
  const startLabel = minutes ? `${verb} ${fmtDuration(minutes, "sentence")}` : verb === "Resume" ? "Resume" : "Start focus";
  const start = () => (next ? void taskActions.startFocus(next, minutes) : false);
  const rest = open.filter((t) => t !== next).slice(0, next ? SHOWN - 1 : SHOWN);
  const more = open.length - rest.length - (next ? 1 : 0);
  // The next action note only while no task carries it; otherwise the first task already is it.
  const note = pendingNextAction(p, tasks);

  useShortcut("page", "f", start, {
    label: "Start focus on the next build task",
    enabled: shortcuts && Boolean(next),
  });
  useShortcut("page", "t", () => (next ? void taskActions.defer(next, 1) : false), {
    label: "Not today",
    enabled: shortcuts && Boolean(next),
  });

  return (
    <section aria-labelledby={`build-${p.id}`} className="min-w-0">
      <div className="flex min-h-6 flex-wrap items-baseline gap-x-6 gap-y-1">
        <h2 id={`build-${p.id}`} className="flex min-w-0 items-center gap-2 text-heading text-fg">
          <AreaDot area="violet" size={8} className="self-center" />
          <Link href={`/projects/${p.id}`} className={cx("min-w-0 truncate rounded-sm hover:underline", focusRing)}>
            {p.name}
          </Link>
        </h2>
        <p className="ml-auto flex min-w-0 items-baseline gap-6 text-ui max-md:ml-0 max-md:w-full max-md:flex-wrap max-md:gap-x-4 max-md:gap-y-0.5">
          {p.current_focus && (
            <span className="min-w-0 truncate">
              <span className="text-fg-3">Focus </span>
              <span className="text-fg">{p.current_focus}</span>
            </span>
          )}
          <span className="shrink-0 text-fg-3 tabular">
            {done} of {total} {total === 1 ? "task" : "tasks"} done
          </span>
        </p>
      </div>
      {note && (
        <p className="mt-1 text-ui text-fg-3">
          Next action <span className="text-fg-2">{note}</span>
        </p>
      )}

      {open.length > 0 ? (
        <div className="mt-3">
          {/* The next task runs full width, its two verbs on their own line under it, starting at the
              title's edge; phones make them full-width 44px buttons. */}
          <TaskList label={`${p.name} tasks`}>
            {next && <TaskRow task={next} density="comfortable" showContext={false} blockedBy={null} />}
          </TaskList>
          {next && (
            <div className="flex gap-2 pl-8 md:mb-6 max-md:mt-1 max-md:mb-3 max-md:pl-0">
              <Button icon={Play} kbd={shortcuts ? "f" : undefined} onClick={start} className="max-md:flex-1">
                {startLabel}
              </Button>
              <Button kbd={shortcuts ? "t" : undefined} onClick={() => void taskActions.defer(next, 1)} className="max-md:flex-1">
                Not today
              </Button>
            </div>
          )}
          {rest.length > 0 && (
            <TaskList label={`More ${p.name} tasks`} keys={false}>
              {rest.map((t) => (
                <TaskRow key={t.id} task={t} density="comfortable" showContext={false} blockedBy={blockerOf(t, tasks)} />
              ))}
            </TaskList>
          )}
          {more > 0 && (
            <Link href={`/projects/${p.id}`} className={cx("mt-1 inline-block rounded-sm text-ui text-fg-2 hover:text-fg hover:underline", focusRing)}>
              All {open.length} open tasks
            </Link>
          )}
        </div>
      ) : (
        <p className="mt-3 text-ui text-fg-3">
          {note ? "No open tasks. Turn the next action into one in the project." : "No open tasks. Add the next step in the project."}
        </p>
      )}

    </section>
  );
}

