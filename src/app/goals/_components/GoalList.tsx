"use client";

import { Fragment, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { AskButton } from "@/components/assistant/AskButton";
import { usePanel } from "@/components/shell/Inspector";
import { IconButton } from "@/components/ui/Button";
import { AreaDot, HealthDot } from "@/components/ui/glyphs";
import { ProgressBar } from "@/components/ui/Progress";
import { GroupHeader } from "@/components/ui/SectionHeader";
import { Skeleton } from "@/components/ui/States";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx } from "@/components/ui/utils";
import type { Goal } from "@/lib/types";
import { stepProgress } from "./actions";
import {
  activityText,
  areaLabel,
  breakDownPrompt,
  flatten,
  goalArea,
  goalTree,
  isPast,
  monthYear,
  openCount,
  priorityWord,
  targetDistance,
  type GoalNode,
  type GoalStats,
} from "./goals";

/*
 * The goal table (§5.7): area groups ordered by their most important goal, a cycle-safe tree with
 * indent guides, and fixed columns for priority, target, health, progress and activity. Rows open
 * the goal Inspector; progress steps by 5 from a hover stepper or ←/→.
 */

// Six columns from 680px of list width, four (no target, no activity) below it, two lines on phones.
// Health is 152px, as on Projects, so "New, nothing done yet" fits beside its dot unclipped.
const COLUMNS = cx(
  "md:grid md:grid-cols-[minmax(0,1fr)_64px_152px_120px]",
  "@min-[680px]:md:grid-cols-[minmax(0,1fr)_64px_72px_152px_120px_72px]",
);
const WIDE = "hidden @min-[680px]:block";
const INDENT = 20;
/** Indent guides drop from under the start of the parent's title: row padding plus 6px. */
const GUIDE_X = 12 + 6;

type Group = { area: string; nodes: GoalNode[] };

/** Area groups in order of their most important goal (then the usual area order), each a flattened tree. */
export function groupGoals(visible: readonly Goal[]): Group[] {
  const { roots, children } = goalTree(visible);
  const groups = new Map<string, GoalNode[]>();
  for (const root of roots) {
    const list = groups.get(root.area) ?? [];
    list.push(...flatten(root, children));
    groups.set(root.area, list);
  }
  const rank = (nodes: GoalNode[]) => Math.min(...nodes.map((n) => n.goal.priority));
  const order = ["education", "career", "business", "health", "brand", "personal"];
  return [...groups.entries()]
    .map(([area, nodes]) => ({ area, nodes }))
    .sort((a, b) => rank(a.nodes) - rank(b.nodes) || order.indexOf(a.area) - order.indexOf(b.area));
}

export function GoalList({ groups, stats, now }: { groups: Group[]; stats: Map<number, GoalStats>; now: Date }) {
  const panel = usePanel();
  const openId = panel.kind === "goal" ? panel.id : null;
  return (
    <div className="@container">
      <div
        aria-hidden
        className={cx("h-8 items-center gap-x-3 text-meta font-medium text-fg-3 max-md:hidden", COLUMNS)}
      >
        <span>Goal</span>
        <span>Priority</span>
        <span className={WIDE}>Target</span>
        <span>Health</span>
        <span>Progress</span>
        <span className={cx("text-right", WIDE)}>Activity</span>
      </div>
      {groups.map(({ area, nodes }) => (
        <section key={area} aria-label={areaLabel(area)} className="mt-2 first-of-type:mt-0">
          <GroupHeader
            stickTo="subbar"
            title={areaLabel(area)}
            leading={<AreaDot area={goalArea({ area })} size={8} />}
          />
          <div role="list" aria-label={`${areaLabel(area)} goals`} className="mb-4">
            {nodes.map((node) => (
              <GoalRow
                key={node.goal.id}
                node={node}
                stats={stats.get(node.goal.id)!}
                now={now}
                current={openId === node.goal.id}
                onOpen={() => panel.open("goal", node.goal.id)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Keeps a click on an inner control from also opening the row. */
const own = (run: () => void) => (e: MouseEvent) => {
  e.stopPropagation();
  run();
};

function GoalRow({
  node,
  stats: s,
  now,
  current,
  onOpen,
}: {
  node: GoalNode;
  stats: GoalStats;
  now: Date;
  current: boolean;
  onOpen: () => void;
}) {
  const { goal: g, depth, parent } = node;
  const otherArea = parent && parent.area !== g.area ? areaLabel(g.area) : null;
  // A next step in a sub-goal counts (§5.7 roll-up): only a goal with nothing open under it asks for one.
  const needsStep = g.status === "active" && openCount(s) === 0;
  const target = g.target_date;
  const pastTarget = Boolean(target && g.status === "active" && isPast(target, now));

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    stepProgress(g, e.key === "ArrowRight" ? 5 : -5);
  };

  const guides: ReactNode[] = Array.from({ length: depth }, (_, i) => (
    <span
      key={i}
      aria-hidden
      className="absolute inset-y-0 w-px bg-line-strong max-md:hidden"
      style={{ left: GUIDE_X + i * INDENT }}
    />
  ));

  const facts = [priorityWord(g.priority), target && monthYear(target), s.health.label].filter(Boolean).join(", ");

  return (
    <div
      role="listitem"
      aria-current={current || undefined}
      data-goal-row=""
      onClick={onOpen}
      onKeyDown={onKeyDown}
      className={cx(
        "group/goal relative -mx-3 cursor-pointer gap-x-3 rounded-md px-3",
        "bg-(--row-bg) [--row-bg:var(--surface)] hover:[--row-bg:var(--hover)] focus-within:[--row-bg:var(--hover)]",
        "aria-[current=true]:[--row-bg:var(--selected)] transition-colors duration-150 hover:duration-0",
        "md:min-h-9 md:items-center md:py-1.5",
        COLUMNS,
      )}
    >
      {guides}

      {/* Phones: title and percent, one line of facts, then a full-width bar (§5.7 mobile). */}
      <button
        type="button"
        data-touch=""
        onClick={own(onOpen)}
        className="flex w-full flex-col gap-1.5 rounded-md py-2.5 text-left focus-ring md:hidden"
        style={{ paddingLeft: depth * 16 }}
      >
        <span className="flex w-full items-start gap-3">
          <span className="line-clamp-2 min-w-0 flex-1 text-touch text-fg">{g.title}</span>
          <span className="shrink-0 text-ui text-fg-2 tabular">{g.progress}%</span>
        </span>
        {facts && <span className="text-meta text-fg-3">{facts}</span>}
        <ProgressBar value={g.progress} label={`${g.title} progress`} />
      </button>

      {/* Desktop columns. */}
      {/* Progress shows once, as the bar and percent in its own column (§5.7), so the title leads. */}
      <div className="flex min-w-0 items-center max-md:hidden" style={{ paddingLeft: depth * INDENT }}>
        {/*
          The user's title comes first: when title and area word don't both fit, the word wraps to a
          second line that the 20px box clips, so it disappears whole instead of truncating the
          title. The 4px padding keeps the title's focus ring inside the clip.
        */}
        <div className="-m-1 flex h-7 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-2 overflow-hidden p-1">
          <button
            type="button"
            data-goal-title=""
            title={g.title}
            onClick={own(onOpen)}
            className="min-w-0 truncate rounded-sm text-left text-body text-fg focus-ring"
          >
            {g.title}
          </button>
          {otherArea && <span className="shrink-0 text-meta text-fg-3">{otherArea}</span>}
        </div>
      </div>
      <span className="truncate text-ui text-fg-2 max-md:hidden">
        <span className="sr-only">Priority </span>
        {priorityWord(g.priority)}
      </span>
      <span className={cx("text-ui tabular max-md:hidden", WIDE)}>
        <span className="sr-only">Target </span>
        {target ? (
          <Tooltip label={capitalize(targetDistance(target, now))}>
            <span className={pastTarget ? "text-bad" : "text-fg-2"}>
              {monthYear(target)}
            </span>
          </Tooltip>
        ) : (
          <span className="text-fg-3">—</span>
        )}
      </span>
      <span className="flex min-w-0 items-center text-ui text-fg-2 max-md:hidden">
        <HealthDot health={s.health.tone} label={s.health.label} />
      </span>
      <ProgressCell goal={g} />
      {/* Activity, right-aligned; on hover or focus the stepper covers it so the bar stays in view. */}
      <span className="relative hidden min-w-0 items-center justify-end self-stretch md:@min-[680px]:flex">
        <span className={cx("truncate text-ui tabular", openCount(s) ? "text-fg-2" : "text-fg-3")}>{activityText(s)}</span>
        <Stepper goal={g} className="right-0 w-18 justify-end" />
      </span>

      {needsStep && (
        <span
          onClick={(e) => e.stopPropagation()}
          className="col-start-3 col-end-5 -mt-1 pb-0.5 max-md:hidden @min-[680px]:col-start-4 @min-[680px]:col-end-7"
        >
          <AskButton variant="ghost" size="sm" ask={breakDownPrompt(g)} flush="start">
            Break into next actions
          </AskButton>
        </span>
      )}
    </div>
  );
}

/**
 * A 4px neutral bar and the percent. The −/+ stepper sits over the Activity column so the bar
 * stays visible while stepping; on a list too narrow for Activity it falls back to the bar's end.
 */
function ProgressCell({ goal: g }: { goal: Goal }) {
  return (
    <div className="relative flex min-w-0 items-center gap-2 max-md:hidden">
      <ProgressBar value={g.progress} label={`${g.title} progress`} className="flex-1" />
      <span className="w-9 shrink-0 text-right text-ui text-fg-2 tabular">{g.progress}%</span>
      <Stepper goal={g} className="right-10 pl-1 @min-[680px]:hidden" />
    </div>
  );
}

/** Hover or focus reveals 24px − and + (§5.7); hidden on touch, where the Inspector slider steps. */
function Stepper({ goal: g, className }: { goal: Goal; className?: string }) {
  return (
    <span
      className={cx(
        "absolute inset-y-0 flex items-center gap-0.5 bg-(--row-bg)",
        "pointer-events-none opacity-0 group-focus-within/goal:pointer-events-auto group-focus-within/goal:opacity-100",
        "group-hover/goal:pointer-events-auto group-hover/goal:opacity-100 [@media(hover:none)]:hidden",
        className,
      )}
    >
      <IconButton
        size="xs"
        icon={Minus}
        label={`Decrease ${g.title} progress`}
        disabled={g.progress <= 0}
        onClick={own(() => stepProgress(g, -5))}
      />
      <IconButton
        size="xs"
        icon={Plus}
        label={`Increase ${g.title} progress`}
        disabled={g.progress >= 100}
        onClick={own(() => stepProgress(g, 5))}
      />
    </span>
  );
}

export function GoalListSkeleton() {
  return (
    <div aria-hidden className="flex flex-col">
      <div className="h-8" />
      {[1, 2, 1].map((rows, group) => (
        <Fragment key={group}>
          <div className="flex h-8 items-center">
            <Skeleton className="h-3.5 w-24" />
          </div>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex h-9 items-center gap-3">
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-1 w-30" />
            </div>
          ))}
        </Fragment>
      ))}
    </div>
  );
}

