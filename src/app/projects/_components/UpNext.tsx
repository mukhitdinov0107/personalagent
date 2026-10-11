"use client";

import { Check, Flag, Play, Plus, RotateCw } from "lucide-react";
import { completeFocus, stopFocus, StopFilled } from "@/components/shell/FocusPlayer";
import { openPanel } from "@/components/shell/Inspector";
import { useShell } from "@/components/shell/useShell";
import { taskActions } from "@/components/task/actions";
import { openTaskComposer } from "@/components/task/TaskComposer";
import { Button } from "@/components/ui/Button";
import { Icon, StatusCircle } from "@/components/ui/glyphs";
import { EmptyState } from "@/components/ui/States";
import { cx, focusRing } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { dueLabel, fmtDuration, fmtTime, reasonSentence } from "@/lib/format";
import type { ContentItem, Project, ScoredTask } from "@/lib/types";
import { updateProject } from "./actions";
import { isClosedProject, nextPublishLine } from "./project";

const RAISED =
  "rounded-xl bg-raised p-4 ring-1 ring-line shadow-now [--plane-hover:var(--menu-selected)] [--ring-gap:var(--raised)] [--row-bg:var(--raised)] md:p-5";

/**
 * Reasons the Up next line can add: not the goal (the Goal property says it), not "already in
 * progress" (the half-pie and Resume say it), not the deadline (the flag line under it says it),
 * not a deferral count (the avoidance line replaces the reason).
 */
const SAID_ELSEWHERE = /^(moves "|due |overdue|deferred |already in progress$)/;

/**
 * Up next (§5.6): the project's top ranked task, why, and the page's one primary, in its one raised
 * block. Deferred 3 times or more, it offers ten minutes instead. With no open task it falls back
 * to the free-text next action ("Turn into task"), then to an empty line. A done or archived
 * project's block is what it left open (shelved, §5.5): the task and why, never a Start, and with
 * nothing open "Nothing left open.", as its row in the Done tab says.
 */
export function UpNext({ project: p, top }: { project: Project; top: ScoredTask | null }) {
  const shell = useShell();
  const now = useNow(60_000);
  const content = useData<ContentItem[]>(p.kind === "content" ? "/api/data/content_items" : null).data;
  const closed = isClosedProject(p);

  if (!top && closed) return <EmptyState size="section" title="Nothing left open." />;

  if (!top && !p.next_action)
    return (
      <EmptyState
        size="section"
        title="No next step. Add the smallest task that moves this forward."
        action={
          <Button
            variant="ghost"
            size="sm"
            icon={Plus}
            onClick={() => openTaskComposer({ defaults: { project_id: p.id, goal_id: p.goal_id } })}
          >
            Add task
          </Button>
        }
      />
    );

  if (!top)
    return (
      <div data-raised="" className={RAISED}>
        <div className="flex items-start gap-3 max-md:flex-col">
          <div className="min-w-0 flex-1">
            <p className="text-body font-medium text-fg">{p.next_action}</p>
            <p className="mt-1 text-ui text-fg-2">Not a task yet. Turn it into one to rank and schedule it.</p>
          </div>
          <Button
            variant="primary"
            className="max-md:w-full"
            onClick={() =>
              void taskActions.create({ title: p.next_action!, project_id: p.id, goal_id: p.goal_id }).then((t) => {
                if (t) void updateProject(p, { next_action: null });
              })
            }
          >
            Turn into task
          </Button>
        </div>
      </div>
    );

  const session = shell?.focus?.task_id === top.id ? shell.focus : null;
  // "Do 10 minutes" is an offer to start: shelved work gets its reasons instead.
  const avoided = !closed && top.reschedule_count >= 3;
  const minutes = avoided ? 10 : top.estimate_min;
  const verb = top.status === "in_progress" ? "Resume" : "Start";
  const label = minutes ? `${verb} ${fmtDuration(minutes, "sentence")}` : verb === "Resume" ? "Resume" : "Start focus";
  const due = top.deadline && now ? dueLabel(top.deadline, now) : null;
  // A task created a moment ago has no reasons until the server ranks it.
  const reasons = (top.reasons ?? []).filter((r) => !SAID_ELSEWHERE.test(r));
  // With nothing else to say, the /projects row's fallback: a content project's next publish. (Its
  // last fallback, the estimate, is already on the primary: "Start 20 min".)
  const publishing = reasons.length || p.kind !== "content" ? null : nextPublishLine(p.id, content, now);
  const reason = reasons.length ? reasonSentence(reasons, { deadline: top.ranked_due ?? top.deadline }) : publishing ? `${publishing}.` : "";

  return (
    <div data-raised="" className={RAISED}>
      <div
        className={cx(
          "grid items-start gap-x-3 max-md:grid-cols-[20px_minmax(0,1fr)]",
          session || !closed ? "grid-cols-[20px_minmax(0,1fr)_auto]" : "grid-cols-[20px_minmax(0,1fr)]",
        )}
      >
        <span className="flex h-5 items-center">
          <StatusCircle
            status={top.status}
            title={top.title}
            priority={top.priority}
            focusing={Boolean(session)}
            onToggle={() => taskActions.complete(top)}
          />
        </span>
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => openPanel("task", top.id)}
            className={cx(
              "max-w-full rounded-sm text-left text-body font-medium text-fg hover:underline max-md:text-touch",
              focusRing,
            )}
          >
            {top.title}
          </button>
          {session ? (
            <p className="mt-1 text-ui text-fg-2">Focusing, started {fmtTime(session.started_at)}.</p>
          ) : avoided ? (
            <p className="mt-1 flex items-start gap-1.5 text-ui text-fg-2">
              <Icon icon={RotateCw} size={14} className="mt-0.5 shrink-0 text-fg-3" />
              Deferred {top.reschedule_count} times. Skip the planning and do 10 minutes.
            </p>
          ) : (
            reason && <p className="mt-1 text-ui text-fg-2">{reason}</p>
          )}
          {due && !session && (
            <p
              className={cx(
                "mt-2 flex items-center gap-1 text-meta tabular",
                due.tone === "bad" ? "text-bad" : due.tone === "warn" ? "text-warn" : "text-fg-3",
              )}
            >
              <Icon icon={Flag} size={12} />
              {due.text}
            </p>
          )}
        </div>
        {(session || !closed) && (
          <div className="flex shrink-0 gap-2 max-md:col-span-2 max-md:mt-3">
            {session ? (
              <>
                <Button variant="primary" icon={Check} className="max-md:flex-1" onClick={() => completeFocus(session)}>
                  Complete
                </Button>
                <Button icon={StopFilled} className="max-md:flex-1" onClick={() => stopFocus(session)}>
                  Stop
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                icon={Play}
                className="max-md:w-full"
                onClick={() => void taskActions.startFocus(top, minutes)}
              >
                {label}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

