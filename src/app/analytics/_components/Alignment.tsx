"use client";

import { useState } from "react";
import Link from "next/link";
import { Info } from "lucide-react";
import { usePanel } from "@/components/shell/Inspector";
import { IconButton } from "@/components/ui/Button";
import { Popover } from "@/components/ui/Popover";
import { BulletBar } from "@/components/ui/Progress";
import { EmptyState } from "@/components/ui/States";
import { cx, focusRing, hoverFill } from "@/components/ui/utils";
import type { Analytics } from "@/lib/analytics";
import { fmtDuration } from "@/lib/format";

const MINUS = "−";
/** A gap worth naming (§5.12): at least 10 points under target, and only with time tracked. */
const GAP_PTS = 10;
/**
 * Goal, bar, hours, share, gap, note. The bar is capped so the grey tracks carry less ink, and the
 * columns switch on the section's own width (the review reading panel can narrow it), not the window's.
 */
const GRID =
  "grid grid-cols-[240px_minmax(0,28rem)_72px_56px_72px_88px] justify-between gap-x-4 @max-4xl:grid-cols-[180px_minmax(0,1fr)_64px_48px_64px_80px] @max-4xl:justify-normal";

const pts = (n: number) => `${n > 0 ? "+" : n < 0 ? MINUS : ""}${Math.abs(n)} pts`;
/** The phone row's gap in words, since it has no column headers: "16 pts over target". */
const gapWords = (n: number) => (n === 0 ? "On target" : `${Math.abs(n)} pts ${n > 0 ? "over" : "under"} target`);

function Method() {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="How this is worked out"
      width={320}
      placement="bottom-end"
      trigger={<IconButton icon={Info} label="How this is worked out" />}
    >
      <p className="text-ui font-medium text-fg">How this is worked out</p>
      <p className="mt-1 text-ui text-fg-2">
        Target share comes from each active goal&apos;s priority: Critical counts 5, High 4, down to 1 for Someday.
      </p>
      <p className="mt-2 text-ui text-fg-2">
        Actual share is the time you tracked on work linked to the goal, through the task or its project: finished
        tasks, logged focus time and workouts. Time on work with no goal is counted separately.
      </p>
      <p className="mt-2 text-ui text-fg-2">
        Sub-goals count toward the goal they belong to: their time adds to its row, and they take no target share of
        their own.
      </p>
    </Popover>
  );
}

/**
 * Time against what matters (§5.12): one BulletBar per active goal, actual share against its
 * target tick, then hours, share and the gap in points. A row opens the goal in the Inspector,
 * over Review. (Tasks can't filter by goal yet, so neither the rows nor the unlinked time link
 * there; the time with no goal is stated, not linked.)
 */
export function Alignment({ a, days }: { a: Analytics; days: number }) {
  const panel = usePanel();
  const goals = a.alignment;
  const tracked = a.totals.minutes;
  const max = Math.max(10, Math.ceil(Math.max(0, ...goals.flatMap((g) => [g.actualShare, g.expectedShare])) / 10) * 10);
  const gaps = goals.map((g) => g.actualShare - g.expectedShare);
  const worst = Math.min(0, ...gaps);
  const biggest = tracked > 0 && worst <= -GAP_PTS ? goals[gaps.indexOf(worst)]?.id : null;

  return (
    <section aria-labelledby="review-alignment">
      <div className="mb-3 flex min-h-6 flex-wrap items-center gap-x-4 gap-y-1">
        <h2 id="review-alignment" className="text-heading text-fg">
          Time against what matters
        </h2>
        {/* On a phone the method's Info sits at the end of the title line and the window and totals take the next line. */}
        <p className="flex flex-wrap items-center gap-x-4 text-ui text-fg-3 max-md:order-last max-md:basis-full md:ml-auto">
          <span>Last {days} days</span>
          <span>
            <span className="font-medium text-fg tabular">{fmtDuration(tracked)}</span> tracked
          </span>
          {a.unassignedMinutes > 0 && (
            <span>
              <span className="font-medium text-fg tabular">{fmtDuration(a.unassignedMinutes)}</span> not linked to a goal
            </span>
          )}
        </p>
        <span className="flex max-md:-mr-3 max-md:ml-auto">
          <Method />
        </span>
      </div>

      {!goals.length ? (
        <EmptyState
          size="section"
          title="Add goals to see where your time goes against them."
          action={
            <Link href="/goals?new=goal" className={cx("rounded-sm text-ui text-fg-2 hover:text-fg hover:underline", focusRing)}>
              New goal
            </Link>
          }
        />
      ) : (
        <div className="flex flex-col">
          <div aria-hidden className={cx(GRID, "h-8 items-center border-b border-line text-meta font-medium text-fg-3 max-md:hidden")}>
            <span>Goal</span>
            <span>Actual against target</span>
            <span className="text-right">Hours</span>
            <span className="text-right">Share</span>
            <span className="text-right">Gap</span>
            <span />
          </div>
          <ul aria-label="Goals by share of tracked time" className="flex flex-col">
            {goals.map((g, i) => {
              const gap = gaps[i];
              const open = panel.kind === "goal" && panel.id === g.id;
              // Zero reads in --fg-3 (§4.16), so the eye skips goals with no time.
              const figure = g.minutes === 0 ? "text-fg-3" : "text-fg-2";
              const bar = (
                <BulletBar
                  value={g.actualShare}
                  max={max}
                  target={g.expectedShare}
                  label={`${g.title}: share of goal time`}
                  valueText={`${g.actualShare}% of goal time, target ${g.expectedShare}%`}
                />
              );
              return (
                <li key={g.id} className="border-b border-line">
                  <button
                    type="button"
                    aria-current={open || undefined}
                    onClick={() => panel.open("goal", g.id)}
                    className={cx(
                      GRID,
                      "-mx-3 w-[calc(100%+24px)] items-center rounded-md px-3 text-left transition-colors duration-150 hover:duration-0 focus-ring-inset",
                      "md:min-h-9 md:py-1",
                      "max-md:flex max-md:min-h-11 max-md:flex-col max-md:items-stretch max-md:gap-1.5 max-md:py-3",
                      open ? "bg-selected" : hoverFill,
                    )}
                  >
                    <span className="flex min-w-0 items-baseline gap-2 text-body text-fg">
                      <span className="min-w-0 flex-1">{g.title}</span>
                      {g.id === biggest && <span className="shrink-0 text-meta font-medium text-fg-2 md:hidden">Biggest gap</span>}
                      <span className={cx("shrink-0 text-ui tabular md:hidden", figure)}>{fmtDuration(g.minutes)}</span>
                    </span>
                    <span className="flex items-center max-md:hidden">{bar}</span>
                    <span className={cx("text-right text-ui tabular max-md:hidden", figure)}>{fmtDuration(g.minutes)}</span>
                    <span className={cx("text-right text-ui tabular max-md:hidden", figure)}>{g.actualShare}%</span>
                    <span className={cx("text-right text-ui tabular max-md:hidden", figure)}>{pts(gap)}</span>
                    <span className="text-meta font-medium text-fg-2 max-md:hidden">{g.id === biggest ? "Biggest gap" : ""}</span>
                    {/*
                      Phones: there are no column headers, so the gap is worded against the bar's
                      target tick. Every track is the same width, so the bars share one scale.
                    */}
                    <span className="flex items-center gap-3 md:hidden">
                      <span aria-hidden className="flex min-w-0 flex-1 items-center">
                        {bar}
                      </span>
                      <span className="w-31 shrink-0 text-right text-meta text-fg-3 tabular">{gapWords(gap)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

