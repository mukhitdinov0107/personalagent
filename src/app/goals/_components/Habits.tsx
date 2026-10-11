"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, Target } from "lucide-react";
import { EntityForm } from "@/components/EntityForm";
import { Button, IconButton } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { HeatGrid, type HeatCell } from "@/components/ui/HeatGrid";
import { GroupHeader, SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useData } from "@/lib/client";
import { pluralize } from "@/lib/format";
import { addDays, isoDate } from "@/lib/time";
import type { Goal, Habit, HabitStatus } from "@/lib/types";
import { habitClock, restoreHabit, setHabitDay, weekStart } from "./actions";
import { shortDay, weekRange } from "./dates";
import { habitFields } from "./goals";

/*
 * Habits (§5.7): Daily and This week groups. A 20px toggle marks today; the 7-day HeatGrid's cells
 * (28px, filling the row on phones) backfill any day through the existing `{date}` parameter.
 * Weekly habits show their Mon–Sun week and a plus toggle that logs one. The name opens the habit
 * form; archived habits list on demand with Restore.
 */

export type HabitForm = Partial<Habit> | undefined;

export function Habits({
  goals,
  now,
  form,
  onForm,
  className,
}: {
  goals: readonly Goal[];
  now: Date | null;
  form: HabitForm;
  onForm: (form: HabitForm) => void;
  className?: string;
}) {
  const { data: habits, error, reload } = useData<HabitStatus[]>("/api/habits");
  const [archived, setArchived] = useState(false);
  const goalName = new Map(goals.map((g) => [g.id, g.title]));
  const newHabit = () => onForm({ cadence: "daily", target_per_week: 7, active: 1 });

  const daily = habits?.filter((h) => h.cadence !== "weekly") ?? [];
  const weekly = habits?.filter((h) => h.cadence === "weekly") ?? [];

  let body;
  if (error && !habits) body = <ErrorRow message="Couldn't load habits." detail={error} onRetry={() => void reload()} />;
  else if (!habits || !now)
    body = (
      <div aria-hidden className="flex flex-col gap-3">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  else if (!habits.length)
    body = (
      <EmptyState
        size="section"
        title="Small things you want to do daily or weekly."
        action={
          <Button variant="ghost" size="sm" onClick={newHabit}>
            New habit
          </Button>
        }
      />
    );
  else
    body = (
      <>
        {daily.length > 0 && (
          <div>
            <GroupHeader
              stickTo="subbar"
              title="Daily"
              action={<span className="text-meta text-fg-3 tabular">{shortDay(isoDate(habitClock(now, daily[0].day)))}</span>}
            />
            <div role="list" aria-label="Daily habits">
              {daily.map((h) => (
                <HabitRow key={h.id} habit={h} goal={h.goal_id ? goalName.get(h.goal_id) : undefined} now={now} onEdit={() => onForm(h)} />
              ))}
            </div>
          </div>
        )}
        {weekly.length > 0 && (
          <div className={daily.length ? "mt-4" : undefined}>
            <GroupHeader
              stickTo="subbar"
              title="This week"
              action={<span className="text-meta text-fg-3 tabular">{weekRange(weekStart(habitClock(now, weekly[0].day)))}</span>}
            />
            <div role="list" aria-label="Weekly habits">
              {weekly.map((h) => (
                <HabitRow key={h.id} habit={h} goal={h.goal_id ? goalName.get(h.goal_id) : undefined} now={now} onEdit={() => onForm(h)} />
              ))}
            </div>
          </div>
        )}
      </>
    );

  return (
    <section id="habits" aria-labelledby="habits-title" className={cx("min-w-0 scroll-mt-24", className)}>
      <SectionHeader id="habits-title" title="Habits" action={<IconButton icon={Plus} label="New habit" onClick={newHabit} />} />
      {body}
      {habits && (
        <div className="mt-3">
          <Button variant="ghost" size="sm" aria-expanded={archived} onClick={() => setArchived((a) => !a)} flush="start">
            {archived ? "Hide archived" : "Show archived"}
          </Button>
          {archived && <Archived />}
        </div>
      )}
      {form !== undefined && (
        <EntityForm
          table="habits"
          title={form.id ? "Edit habit" : "New habit"}
          fields={habitFields(goals)}
          initial={form}
          onClose={() => onForm(undefined)}
        />
      )}
    </section>
  );
}

function Archived() {
  const { data, error, reload } = useData<Habit[]>("/api/data/habits?active=0");
  if (error && !data) return <ErrorRow message="Couldn't load archived habits." detail={error} onRetry={() => void reload()} />;
  if (!data) return <Skeleton className="mt-1 h-9 w-full" />;
  if (!data.length) return <EmptyState size="section" title="No archived habits." />;
  return (
    <ul aria-label="Archived habits" className="mt-1">
      {data.map((h) => (
        <li key={h.id} className="flex min-h-9 items-center gap-3 max-md:min-h-11">
          <span className="min-w-0 flex-1 truncate text-body text-fg-3">{h.name}</span>
          <Button variant="ghost" size="sm" onClick={() => restoreHabit(h)}>
            Restore
          </Button>
        </li>
      ))}
    </ul>
  );
}

function HabitRow({ habit: h, goal, now: clock, onEdit }: { habit: HabitStatus; goal?: string; now: Date; onEdit: () => void }) {
  // A ticked training habit's toast offers Log workout (/fitness).
  const router = useRouter();
  const go = (href: string) => router.push(href);
  // The habit's day (after the rollover, so at 01:00 still the evening before), not the calendar's.
  const now = habitClock(clock, h.day);
  const today = isoDate(now);
  const weekly = h.cadence === "weekly";
  const doneOn = (date: string) => {
    const back = Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${date}T12:00:00`)) / 86_400_000);
    return back >= 0 && back <= 6 ? h.last7[6 - back] : false;
  };
  // Daily: the last seven days ending today. Weekly: this Mon–Sun week, later days kept as empty slots.
  const start = weekly ? weekStart(now) : isoDate(addDays(now, -6));
  const cells: HeatCell[] = Array.from({ length: 7 }, (_, i) => {
    const [y, m, d] = start.split("-").map(Number);
    const date = isoDate(new Date(y, m - 1, d + i));
    const done = doneOn(date);
    return { date, level: done ? 4 : 0, label: `${shortDay(date)}, ${done ? "done" : "not done"}`, future: date > today };
  });
  const backfill = (c: HeatCell) => void setHabitDay(h, c.date, c.level === 0, now, false, go);
  const streak = h.streak > 0 ? (weekly ? `${h.streak}-week streak` : `${h.streak}-day streak`) : null;

  return (
    <div role="listitem" className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-x-3 py-2 max-md:py-2.5">
      <HabitToggle habit={h} onToggle={() => void setHabitDay(h, today, !h.doneToday, now, false, go)} className="mt-px" />
      <div className="min-w-0">
        {/* On phones the whole name line is a 44px edit target that keeps the 22px line in the layout. */}
        <button
          type="button"
          data-touch=""
          onClick={onEdit}
          className={cx(
            "block max-w-full truncate rounded-sm text-left text-body text-fg hover:underline focus-ring",
            "max-md:-my-2.75 max-md:flex max-md:min-h-11 max-md:w-full max-md:items-center max-md:text-touch",
          )}
        >
          <span className="truncate">{h.name}</span>
        </button>
        {(streak || goal) && (
          <p className="mt-0.5 flex min-w-0 items-center gap-3 text-meta text-fg-3">
            {streak && <span className="shrink-0 tabular">{streak}</span>}
            {goal && (
              <span className="flex min-w-0 items-center gap-1">
                <Icon icon={Target} size={12} className="shrink-0" />
                <span className="truncate">{goal}</span>
              </span>
            )}
          </p>
        )}
      </div>
      <span className="h-5 text-ui text-fg-2 tabular">{weekly ? `${h.thisWeek} of ${h.target_per_week}` : null}</span>
      {/* The cells are the only way to backfill a day, so each is a real target: 28px in the rail
          (7 × 28 plus gaps is 232px, inside 320px), and on phones the week fills the row so each day
          is a 44px tap target (law 10), as the Fitness grid does. */}
      <div className="col-start-2 col-end-4 mt-2">
        <HeatGrid
          cells={cells}
          size="lg"
          today={today}
          label={`${h.name}, ${weekly ? "this week" : "last 7 days"}`}
          onCellClick={backfill}
          className="max-md:hidden"
        />
        <HeatGrid
          cells={cells}
          size="lg"
          fill
          today={today}
          label={`${h.name}, ${weekly ? "this week" : "last 7 days"}`}
          onCellClick={backfill}
          className="md:hidden"
        />
      </div>
    </div>
  );
}

/**
 * The 20px circle (32px hit, 44px on touch). Done is an inverted check that fills in 120ms. A weekly
 * habit not yet logged today shows a plus (the [+1] action) instead of an empty ring. "md" is the
 * Goals list and Today's Habits rail; "row" is the goal Inspector's list: the task circle's size
 * beside it (16px, 20px on touch), same hit areas.
 */
export function HabitToggle({
  habit: h,
  onToggle,
  size = "md",
  className,
}: {
  habit: HabitStatus;
  onToggle: () => void;
  size?: "md" | "row";
  className?: string;
}) {
  const row = size === "row";
  const glyph = row ? "size-2.5 max-md:size-3" : undefined;
  const weekly = h.cadence === "weekly";
  const label = h.doneToday
    ? `Unmark ${h.name} for today`
    : weekly
      ? `Log ${h.name} for today, ${h.thisWeek} of ${pluralize(h.target_per_week, "time")} this week`
      : `Mark ${h.name} done today`;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={h.doneToday}
      onClick={onToggle}
      className={cx(
        "relative flex items-center justify-center rounded-full focus-ring before:absolute",
        row ? "size-4 before:-inset-2 max-md:size-5 max-md:before:-inset-3" : "size-5 before:-inset-1.5 max-md:before:-inset-3",
        "transition-colors duration-120 ease-out",
        h.doneToday ? "bg-fg text-surface" : "text-fg-2 inset-ring-[1.5px] inset-ring-fg-3 hover:inset-ring-fg-2",
        className,
      )}
    >
      {h.doneToday ? (
        <Icon icon={Check} size={12} strokeWidth={2.5} className={glyph} />
      ) : (
        weekly && <Icon icon={Plus} size={12} strokeWidth={2} className={glyph} />
      )}
    </button>
  );
}

