"use client";

import { useId, useState } from "react";
import { Popover, type PopoverProps } from "@/components/ui/Popover";
import { Segmented } from "@/components/ui/Segmented";
import { workdayOf, type WorkingHours } from "@/lib/day";
import { fmtDuration, fmtTime } from "@/lib/format";
import { isoDateTime } from "@/lib/time";
import type { Placement } from "@/lib/ui/position";
import { useTodayActions } from "./actions";

/*
 * RankingPopover (docs/DESIGN.md §4.18): what the ranking assumes about right now. Free time
 * follows the calendar unless they set it; a set value expires at the next event. Energy is never
 * a prompt: unset ranks neutrally. Changes save with PUT /api/profile {day} and re-rank.
 */

export type Energy = "low" | "medium" | "high";

/** snapshot.day: today's self-reported state. */
export type DayInput = { energy: Energy | null; available_min: number | null; available_until?: string | null };

/** "custom" is a manual value none of the options shows (set from the palette): nothing is selected. */
type FreeValue = "calendar" | "30" | "60" | "120" | "240" | "custom";
const MANUAL = [30, 60, 120, 240] as const;

const DEEP_WORK: Record<string, string> = {
  morning: "You usually do deep work in the morning.",
  afternoon: "You usually do deep work in the afternoon.",
  evening: "You usually do deep work in the evening.",
};

export type RankingContentProps = {
  day: DayInput;
  /** The calendar's free minutes right now (snapshot.freeWindow.minutes), shown beside the Free time heading. */
  calendarMin: number | null;
  /** When a value set now expires: the current free window's end (snapshot.freeWindow.end). */
  windowEnd?: string | null;
  /**
   * Working hours, for when a value set with no window left expires: the workday's end, or after it
   * the day's rollover, as the server stamps it (profile.saveDayState).
   */
  hours?: WorkingHours;
  /** profile.deep_work, for the energy hint. */
  deepWork?: string | null;
};

/**
 * When a free time set now expires, as the server stamps it (profile.manualExpiry): the current
 * window's end, else the workday's end, else after it the rollover. Unknown without hours.
 */
export function expiryOf(windowEnd: string | null | undefined, hours: WorkingHours | undefined, now: Date): string | null {
  if (windowEnd) return windowEnd;
  if (!hours) return null;
  const day = workdayOf(now, hours);
  return isoDateTime(day.phase === "after" ? day.dayEnd : day.end);
}

/** Free time (Calendar, 30m, 1h, 2h, 4h) and energy (Low, Medium, High, or unset). */
export function RankingContent({ day, calendarMin, windowEnd, hours, deepWork }: RankingContentProps) {
  const actions = useTodayActions();
  const id = useId();
  // Local state answers at once; the props catch up when the dashboard revalidates.
  const [local, setLocal] = useState<DayInput | null>(null);
  const [synced, setSynced] = useState(day);
  if (synced !== day) {
    setSynced(day);
    setLocal(null);
  }
  const current = local ?? day;

  const update = (patch: Partial<DayInput>) => {
    const next: DayInput = { ...current, ...patch };
    // The same expiry the server will stamp, so "Resets at 04:00." shows at once rather than after a revalidation.
    if ("available_min" in patch) next.available_until = patch.available_min == null ? null : expiryOf(windowEnd, hours, new Date());
    setLocal(next);
    actions.setDay(patch, { day: next, availableMin: next.available_min ?? calendarMin });
  };

  const free: FreeValue =
    current.available_min == null
      ? "calendar"
      : (MANUAL as readonly number[]).includes(current.available_min)
        ? (String(current.available_min) as FreeValue)
        : "custom";
  const resets = current.available_until ? `Resets at ${fmtTime(current.available_until)}.` : "Resets tomorrow.";

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby={`${id}-free`} className="flex flex-col gap-1.5">
        {/* The calendar's figure sits on the heading row, as Energy's "Not set" does, so the five
            options fit the track instead of the last one sliding under the edge fade. They size
            to their labels ("Calendar" needs more than a fifth of 296px), sharing what is left. */}
        <div className="flex items-baseline justify-between gap-3">
          <h3 id={`${id}-free`} className="text-meta font-medium text-fg-2">
            Free time
          </h3>
          {calendarMin != null && <span className="text-meta text-fg-3 tabular">Calendar says {fmtDuration(calendarMin)}</span>}
        </div>
        <Segmented
          label="Free time"
          fit="content"
          className="w-full"
          value={free}
          onChange={(v) => update({ available_min: v === "calendar" ? null : Number(v) })}
          options={[
            { value: "calendar", label: "Calendar" },
            ...MANUAL.map((m) => ({ value: String(m) as FreeValue, label: fmtDuration(m) })),
          ]}
        />
        {current.available_min != null && <p className="text-meta text-fg-3">Set by you. {resets}</p>}
      </section>
      <section aria-labelledby={`${id}-energy`} className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <h3 id={`${id}-energy`} className="text-meta font-medium text-fg-2">
            Energy
          </h3>
          {current.energy == null && <span className="text-meta text-fg-3">Not set</span>}
        </div>
        <Segmented
          label="Energy"
          allowUnset
          className="w-full"
          value={current.energy}
          onChange={(energy) => update({ energy })}
          options={[
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
          ]}
        />
        {deepWork && DEEP_WORK[deepWork] && <p className="text-meta text-fg-3">{DEEP_WORK[deepWork]}</p>}
      </section>
    </div>
  );
}

export type RankingPopoverProps = RankingContentProps & {
  /** The control that opens it: the Now block eyebrow, or the ranking line on /tasks. */
  trigger: NonNullable<PopoverProps["trigger"]>;
  placement?: Placement;
};

/** 320px, from the Now block's eyebrow and the ranking line on /tasks. */
export function RankingPopover({ trigger, placement = "bottom-start", ...content }: RankingPopoverProps) {
  return (
    <Popover trigger={trigger} label="Ranking" width={320} placement={placement}>
      <RankingContent {...content} />
    </Popover>
  );
}

