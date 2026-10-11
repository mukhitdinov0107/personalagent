"use client";

import {
  BookOpen,
  CalendarClock,
  Clapperboard,
  Dumbbell,
  FlaskConical,
  GraduationCap,
  Hourglass,
  ListChecks,
  ListTodo,
  MessageSquare,
  Repeat,
  RotateCw,
  Target,
  type LucideIcon,
} from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { cx } from "@/components/ui/utils";
import type { Signal } from "@/lib/patterns";
import { AskButton } from "./AskButton";

/** The engine's pattern kinds plus the page-level signals Today and Review compute. */
export type SignalKind =
  | Signal["kind"]
  | "neglected_goal"
  | "workout_gap"
  | "grade_risk"
  | "stale_experiment"
  | "content_behind"
  // Today only: graded work in the next two weeks with no prep plan, and a setup interview not run or not finished.
  | "unplanned_prep"
  | "setup";

/** One icon per signal kind, wherever the signal shows: Today and Review rows, and Inbox nudges. */
export const SIGNAL_ICON: Record<SignalKind, LucideIcon> = {
  rescheduling: RotateCw,
  untouched_big_task: Hourglass,
  over_planning: CalendarClock,
  task_hoarding: ListTodo,
  priority_churn: Repeat,
  passive_learning: BookOpen,
  neglected_goal: Target,
  workout_gap: Dumbbell,
  grade_risk: GraduationCap,
  stale_experiment: FlaskConical,
  content_behind: Clapperboard,
  unplanned_prep: ListChecks,
  setup: MessageSquare,
};

export type SignalAction = {
  /** Verb first, per kind (signalActions): "Start 10 min", "Open", "Open Tasks", "Find a slot", "Break into next actions". */
  label: string;
  onClick: () => void;
  /** Runs through the assistant: carries data-ask and is disabled offline with the reason. */
  ask?: boolean;
};

export type SignalRowProps = {
  kind: SignalKind;
  /** One plain sentence: "Deferred 4 times." */
  title: string;
  detail?: string;
  /** At most two; extra ones are dropped. */
  actions?: SignalAction[];
  className?: string;
};

/**
 * One "Worth a look" item (§4.19) on Today and Review: a kind icon in --fg-3, a title and a
 * quieter detail, and at most two ghost actions, from signalActions(). No colored dots; ambient
 * alarm stays low.
 */
export function SignalRow({ kind, title, detail, actions = [], className }: SignalRowProps) {
  // Two rows can both say "Open": each action names its signal as its description.
  const titleId = useId();
  return (
    <div className={cx("@container rounded-md px-3 py-2.5", className)}>
      <div className="flex flex-col gap-x-4 gap-y-1.5 @md:flex-row @md:items-center">
        <div className="flex min-w-0 flex-1 gap-3">
          <Icon icon={SIGNAL_ICON[kind]} className="mt-px text-fg-3" />
          <div className="min-w-0">
            <p id={titleId} className="text-ui text-fg">
              {title}
            </p>
            {detail && <p className="text-meta text-fg-3">{detail}</p>}
          </div>
        </div>
        {actions.length > 0 && (
          // Ghost labels sit on the edges: under the title's left edge when wrapped, on the column's
          // right edge beside it (the buttons' own 10px padding hangs outside).
          <div className="-ml-2.5 flex shrink-0 gap-1 pl-7 @md:-mr-2.5 @md:ml-0 @md:pl-0">
            {actions.slice(0, 2).map((a) =>
              a.ask ? (
                <AskButton key={a.label} variant="ghost" size="sm" aria-describedby={titleId} onClick={a.onClick}>
                  {a.label}
                </AskButton>
              ) : (
                <Button key={a.label} variant="ghost" size="sm" aria-describedby={titleId} onClick={a.onClick}>
                  {a.label}
                </Button>
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}
