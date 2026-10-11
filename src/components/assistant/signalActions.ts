"use client";

import { openPanel } from "@/components/shell/Inspector";
import { taskActions } from "@/components/task/actions";
import type { AnyTask } from "@/components/task/options";
import { quoted } from "@/components/ui/utils";
import type { SignalAction, SignalKind } from "./SignalRow";
import { FIND_WORKOUT_SLOT } from "./prompts";
import { askAssistant } from "./store";

export { FIND_WORKOUT_SLOT };

/*
 * The one action map for signals (docs/DESIGN.md §4.19): Today's and Review's "Worth a look" rows
 * and the Inbox's pattern nudges all take their verbs from here, so a signal does the same thing
 * wherever it shows. At most two actions, each naming what it does for its signal. An assistant
 * action puts its prompt in the Assistant composer, unsent, so they see what will be asked.
 * A deferred task's call to action is "Start 10 min" (§4.18), never an assistant action.
 */

export type SignalActionContext = {
  /** Navigates (router.push). */
  go: (href: string) => void;
  /** The page showing the signal. Today drops "Open Today", which would point at itself. */
  surface?: "today" | "review" | "inbox";
  /** The signal's title; a “quoted” name in it names the task in prompts. */
  title?: string;
  /** A task-linked signal's task, when it is open and loaded: "Start 10 min" needs it. */
  task?: AnyTask | null;
  /** The task's id, to open it when the task itself isn't loaded. */
  taskId?: number | null;
  /** A neglected goal's title. */
  goal?: string;
  /** A grade at risk's course. */
  courseId?: number | null;
  /** Content behind schedule. */
  contentId?: number | null;
  /** A stale experiment's project. */
  projectId?: number | null;
  /** Setup: the interview is under way (Continue setup), else it hasn't run (Start setup). */
  resume?: boolean;
};

const LEARNING_BUILD =
  "Look at my learning goals, skills and resources. Turn the most important learning goal into one small, practical build project with 3 to 5 concrete tasks, create them, and tell me the first step.";

/** An assistant action: the prompt waits in the Assistant composer until they send it. */
export function draftAction(label: string, message: string): SignalAction {
  return { label, ask: true, onClick: () => askAssistant({ label, message, mode: "chat", send: false }) };
}

/** “Name” from a title such as "“Name” deferred 4×". */
const quotedName = (text: string | undefined) => (text ? (/“([^”]+)”/.exec(text)?.[1] ?? null) : null);

/** The actions for one signal, best first; SignalRow shows at most two, the Inbox only the first. */
export function signalActions(kind: SignalKind, ctx: SignalActionContext): SignalAction[] {
  const taskId = ctx.task?.id ?? ctx.taskId ?? null;
  const open: SignalAction[] = taskId != null ? [{ label: "Open", onClick: () => openPanel("task", taskId) }] : [];
  const name = ctx.task?.title ?? quotedName(ctx.title);
  switch (kind) {
    case "rescheduling": {
      const task = ctx.task;
      const start: SignalAction[] =
        task && (task.status === "todo" || task.status === "in_progress")
          ? [{ label: "Start 10 min", onClick: () => void taskActions.startFocus(task, 10) }]
          : [];
      return [...start, ...open];
    }
    case "untouched_big_task":
      return [
        ...open,
        ...(name
          ? [draftAction("Break it down", `Break ${quoted(name)} into three steps of at most 30 minutes, and tell me the first one.`)]
          : []),
      ];
    case "over_planning":
      // On Today the task to start is already in the Now block above.
      return ctx.surface === "today" ? [] : [{ label: "Open Today", onClick: () => ctx.go("/") }];
    case "task_hoarding":
    case "priority_churn":
      return [{ label: "Open Tasks", onClick: () => ctx.go("/tasks") }];
    case "passive_learning":
      return [draftAction("Turn learning into a build", LEARNING_BUILD)];
    case "neglected_goal":
      return ctx.goal
        ? [
            draftAction(
              "Break into next actions",
              `Break my goal ${quoted(ctx.goal)} into next actions I can start today, and add the first one as a task.`,
            ),
          ]
        : [{ label: "Open Goals", onClick: () => ctx.go("/goals") }];
    case "workout_gap":
      return [draftAction(FIND_WORKOUT_SLOT.label, FIND_WORKOUT_SLOT.message)];
    case "grade_risk":
      return [{ label: "Open", onClick: () => ctx.go(ctx.courseId != null ? `/university?panel=course:${ctx.courseId}` : "/university") }];
    case "stale_experiment":
      return [{ label: "Open", onClick: () => ctx.go(ctx.projectId ? `/projects/${ctx.projectId}?tab=experiments` : "/projects") }];
    case "content_behind":
      return [{ label: "Open", onClick: () => ctx.go(ctx.contentId != null ? `/content?panel=content:${ctx.contentId}` : "/content") }];
    case "unplanned_prep":
      // University's Plan prep asks once per course, and says so first when there are several.
      return [{ label: "Open University", onClick: () => ctx.go("/university") }];
    case "setup":
      return [{ label: ctx.resume ? "Continue setup" : "Start setup", onClick: () => ctx.go("/welcome") }];
  }
}
