"use client";

import { Fragment } from "react";
import { useRouter } from "next/navigation";
import { AskButton } from "@/components/assistant/AskButton";
import { signalActions } from "@/components/assistant/signalActions";
import { HeatGrid, type HeatCell } from "@/components/ui/HeatGrid";
import { StatLine } from "@/components/ui/Stats";
import { cx } from "@/components/ui/utils";
import { fmtDuration } from "@/lib/format";
import type { Workout } from "@/lib/types";
import { GAP_DAYS, addDays, heatLevel, mondayOf, sessionName, shortDay, statusSentence } from "./fitness";

/*
 * The status sentence and the training grid (§5.10): days since the last session, neutral, with
 * "Find a slot" once the gap is five days or more and today holds no workout yet; then Mon–Sun
 * columns over 12 weeks (6 on phones, filling the width) on the neutral ink ramp by minutes, today
 * outlined. A day opens its session, or logs one.
 */

/**
 * `workoutToday`: today's plan, calendar or task list already holds a workout (lib/workout
 * `workoutPlannedToday`), so the gap needs no action, as on Today and in the Inbox. Null while
 * that is unknown, which keeps the action back rather than flash it.
 */
export function StatusLine({ last, today, workoutToday }: { last: Workout | null; today: string; workoutToday: boolean | null }) {
  const router = useRouter();
  const { text, gap } = statusSentence(last, today);
  // The workout gap's own verb from the one signal action map (§4.19), so Fitness, Today's Worth a
  // look and the Inbox say and do the same thing.
  const action = gap !== null && gap >= GAP_DAYS && workoutToday === false ? signalActions("workout_gap", { go: (href) => router.push(href) })[0] : null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <p className="text-ui text-fg-2">{text}</p>
      {action && (
        <AskButton variant="ghost" size="sm" onClick={action.onClick} flush="start">
          {action.label}
        </AskButton>
      )}
    </div>
  );
}

export function TrainingGrid({
  workouts,
  today,
  weeks,
  fill = false,
  onDay,
  className,
}: {
  workouts: readonly Workout[];
  today: string;
  weeks: number;
  /**
   * Phones: the weeks share the column's full width as square cells (about 54px on a 390px
   * screen), so every day is a real tap target (§5.10 mobile, law 10). Otherwise 14px cells.
   */
  fill?: boolean;
  onDay: (date: string, sessions: Workout[]) => void;
  className?: string;
}) {
  const start = addDays(mondayOf(today), -7 * (weeks - 1));
  const byDay = new Map<string, Workout[]>();
  for (const w of workouts) if (w.date >= start) byDay.set(w.date, [...(byDay.get(w.date) ?? []), w]);
  const cells: HeatCell[] = Array.from({ length: weeks * 7 }, (_, i) => {
    const date = addDays(start, i);
    const day = byDay.get(date) ?? [];
    const minutes = day.reduce((a, w) => a + (w.duration_min ?? 0), 0);
    const what = day.length
      ? day.map((w) => `${sessionName(w)}${w.duration_min ? `, ${fmtDuration(w.duration_min, "sentence")}` : ""}`).join("; ")
      : "no session";
    return { date, level: heatLevel(minutes, day.length), label: `${shortDay(date)}, ${what}`, future: date > today };
  });
  return (
    <HeatGrid
      cells={cells}
      layout="weeks"
      size="md"
      fill={fill}
      today={today}
      label={`Training, last ${weeks} weeks`}
      onCellClick={(c) => onDay(c.date, byDay.get(c.date) ?? [])}
      className={className}
    />
  );
}

/** Sessions a week, to one decimal, over the grid's full weeks plus this one. */
export function weeklyAverage(workouts: readonly Workout[], today: string, weeks: number): number {
  const start = addDays(mondayOf(today), -7 * (weeks - 1));
  const n = workouts.filter((w) => w.date >= start && w.date <= today).length;
  return Math.round((n / weeks) * 10) / 10;
}

/** "Last 12 weeks  2.3 sessions a week": the grid's window and its average as one readout line. */
export function GridReadout({ workouts, today, weeks, className }: { workouts: readonly Workout[]; today: string; weeks: number; className?: string }) {
  const avg = weeklyAverage(workouts, today, weeks);
  return (
    <StatLine
      label={`Last ${weeks} weeks`}
      items={[{ value: avg.toLocaleString("en-US"), label: `${avg === 1 ? "session" : "sessions"} a week` }]}
      className={className}
    />
  );
}

// ---------- Stat columns ----------

/** A headline number and its quiet unit. */
export type Figure = { value: string | null; unit?: string };

export type Stat = {
  label: string;
  /** Up to two headline values. A value of several figures ("1 h 27 min") stays together on one line. */
  values: (Figure | Figure[])[];
  /** Quiet lines under the values: denominators and windows. */
  notes: string[];
};

const figures = (v: Figure | Figure[]) => (Array.isArray(v) ? v : [v]);

/**
 * Three stat columns split by hairlines (§4.16 KpiStrip styling, with two values per column):
 * text-stat values, --fg-3 units, honest denominators. Phones stack them as rows.
 */
export function StatColumns({ stats, className }: { stats: Stat[]; className?: string }) {
  return (
    <dl className={cx("grid grid-cols-3 max-md:grid-cols-1 max-md:gap-y-4", className)}>
      {stats.map((s, i) => (
        <div key={s.label} className={cx("min-w-0", i > 0 && "border-l border-line pl-6 max-md:border-l-0 max-md:pl-0", i < stats.length - 1 && "pr-6")}>
          <dt className="text-ui text-fg-3">{s.label}</dt>
          <dd className="mt-1 flex flex-wrap items-baseline gap-x-4">
            {(s.values.every((v) => figures(v)[0].value === null) ? s.values.slice(0, 1) : s.values).map((v, j) => (
              <span key={j} className="whitespace-nowrap">
                {figures(v).map((f, k) => (
                  <Fragment key={k}>
                    {k > 0 && " "}
                    <span className={cx("text-stat tabular", f.value === null || f.value === "0" ? "text-fg-3" : "text-fg")}>{f.value ?? "—"}</span>
                    {f.unit && f.value !== null && <span className="text-ui text-fg-3"> {f.unit}</span>}
                  </Fragment>
                ))}
              </span>
            ))}
          </dd>
          {s.notes.map((n) => (
            <dd key={n} className="mt-1 text-meta text-fg-3 tabular">
              {n}
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}


