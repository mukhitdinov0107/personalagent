"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { habitToday, setHabitDay } from "@/app/goals/_components/actions";
import { HabitToggle } from "@/app/goals/_components/Habits";
import { buttonClass } from "@/components/ui/Button";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useData } from "@/lib/client";
import type { HabitStatus } from "@/lib/types";

/*
 * Habits (§5.1 rail): one row per active habit with the Goals toggle (20px, a plus for a weekly habit
 * not yet logged today) that marks today done through the one habit write, `setHabitDay`: optimistic,
 * with Undo. "3-day streak", "0 of 3 this week" or "Done" beside it. The 7-day grid lives on /goals;
 * this rail only answers "what's left today".
 */

const HABITS = "/api/habits";

/** A weekly habit counts as done once this week's target is met. */
const finished = (h: HabitStatus) => h.doneToday || (h.cadence === "weekly" && h.thisWeek >= h.target_per_week);

function status(h: HabitStatus): string {
  if (h.cadence === "weekly") return h.thisWeek >= h.target_per_week ? "Done" : `${h.thisWeek} of ${h.target_per_week} this week`;
  if (h.doneToday) return "Done";
  return h.streak > 0 ? `${h.streak}-day streak` : "";
}

export function HabitsRail({ className }: { className?: string }) {
  const { data, error, reload } = useData<HabitStatus[]>(HABITS);
  // A ticked training habit's toast offers Log workout (/fitness).
  const router = useRouter();
  const left = data?.filter((h) => !finished(h)).length ?? 0;
  return (
    <section aria-labelledby="habits-title" className={className}>
      <SectionHeader
        id="habits-title"
        title="Habits"
        count={data && data.length > 0 ? (left ? `${left} left` : "All done") : undefined}
        link={{ label: "All habits", href: "/goals#habits" }}
      />
      {!data ? (
        error ? (
          <ErrorRow message="Couldn't load habits." detail={error} onRetry={reload} />
        ) : (
          <div className="flex flex-col gap-0.5">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-8 max-md:h-11" />
            ))}
          </div>
        )
      ) : data.length === 0 ? (
        <EmptyState
          size="section"
          title="No habits yet."
          action={
            <Link href="/goals?new=habit" data-touch="" className={buttonClass({ variant: "ghost", size: "sm" })}>
              Add one
            </Link>
          }
        />
      ) : (
        <ul className="flex flex-col gap-0.5">
          {data.map((h) => (
            <li key={h.id} className="grid h-8 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 max-md:h-11">
              <HabitToggle
                habit={h}
                onToggle={() => {
                  const now = new Date();
                  void setHabitDay(h, habitToday(h, now), !h.doneToday, now, false, (href) => router.push(href));
                }}
              />
              <span className={cx("truncate text-body", h.doneToday ? "text-fg-3" : "text-fg")} title={h.name}>
                {h.name}
              </span>
              <span className="text-right text-meta text-fg-3 tabular">{status(h)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

