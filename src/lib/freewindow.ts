// Free time between calendar commitments (docs/DESIGN.md §4.18, §8.3). Pure and isomorphic: the
// server feeds it events for the snapshot, ranking and nudges; the client can reuse it for the spine.
// Free time only exists inside the workday (lib/day): the night is never free.

import { normalizeHm, workdayOf, type WorkingHours } from "./day";
import { isoDateTime, parseDate } from "./time";

export { isWorkingTime, type WorkingHours } from "./day";

export type TimedEvent = { start_at: string; end_at: string | null };

/** A gap from `start` to `end` (local "YYYY-MM-DDTHH:MM"). `nextEvent` is the commitment that ends it, or null at workday end. */
export type FreeWindow<E extends TimedEvent = TimedEvent> = { start: string; end: string; minutes: number; nextEvent: E | null };

/**
 * Every gap in today's workday from now (or, before the workday, from its start) until it ends, in
 * order. At 03:00 with 09:00–22:00 hours that is nothing (the night belongs to the day before); at
 * 07:30 the first gap starts at 09:00. Events in progress push the first gap to their end; all-day
 * events are ignored. A workday past midnight (10:00–01:00) runs to 01:00 on the next date.
 */
export function freeWindows<E extends TimedEvent>(events: readonly E[], now: Date, hours: WorkingHours): FreeWindow<E>[] {
  const day = workdayOf(now, hours);
  if (day.phase === "after") return [];
  const end = day.end;
  const timed = events
    .filter((e) => e.start_at.length > 10)
    .map((e) => {
      const start = parseDate(e.start_at);
      return { e, start, end: (e.end_at && parseDate(e.end_at)) || start };
    })
    .filter((x): x is { e: E; start: Date; end: Date } => !!x.start && !!x.end)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const busyUntil = (t: Date) => timed.find((x) => x.start <= t && x.end > t)?.end;

  const windows: FreeWindow<E>[] = [];
  // From the current minute, or from the workday's start while it is still ahead.
  let cursor = day.phase === "before" ? day.start : new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
  while (cursor < end) {
    for (let until = busyUntil(cursor); until; until = busyUntil(cursor)) cursor = until;
    if (cursor >= end) break;
    const next = timed.find((x) => x.start > cursor && x.start < end);
    const stop = next ? next.start : end;
    windows.push({
      start: isoDateTime(cursor),
      end: isoDateTime(stop),
      minutes: Math.round((stop.getTime() - cursor.getTime()) / 60_000),
      nextEvent: next ? next.e : null,
    });
    if (!next) break;
    cursor = next.start;
  }
  return windows;
}

/** The current gap, or the first one after the event in progress. Null after the workday ends. */
export function freeWindow<E extends TimedEvent>(events: readonly E[], now: Date, hours: WorkingHours): FreeWindow<E> | null {
  return freeWindows(events, now, hours)[0] ?? null;
}

/**
 * A plan block that holds time the way a calendar event does, as a timed item. A task block that
 * has not started yet is a soft commitment (`soft`, with its `task_id` when it has a task): the
 * free window stops at it, but it is the plan's own proposal, not a fixed event.
 */
export type PlanCommitment = { title: string; kind: string; start_at: string; end_at: string; task_id?: number; soft?: boolean };

/** Plan block kinds that are work the plan proposes, not time it holds: they stay flexible. */
const WORK_KINDS = new Set(["task", "focus"]);

/**
 * True for a plan block kind that holds its time like an event: everything the plan puts in the
 * day except free time and work (a meal, the gym, a break, a class, an event, a commute). An empty
 * kind reads as work.
 */
export function holdsTime(kind: string | null | undefined): boolean {
  const k = (kind ?? "").trim().toLowerCase();
  return k !== "" && k !== "free" && !WORK_KINDS.has(k);
}

type PlanBlockLike = { start: string; end: string; title: string; kind?: string | null; task_id?: number | null };

/**
 * Today's plan blocks that hold time like an event (holdsTime: a meal, the gym, a break, a class,
 * with no task), so the free window and the fit check stop at "Lunch at 12:00" as they would at a
 * lecture. `day` is the plan's local "YYYY-MM-DD"; free blocks never hold time, and a block whose
 * times are not "HH:MM" ("9:30" reads as 09:30) is skipped.
 *
 * With `now`, today's work blocks that start after now hold their time too, as soft commitments:
 * with "Script first YouTube video" planned at 19:00, the window reads "until Script first YouTube
 * video at 19:00", not past it to the end of the workday. A block already running is the Now task's
 * own slot and holds nothing. `skipTask` leaves out a block whose task no longer needs its slot
 * (done, or moved to a later day). The server's free window and the Now block pass the same `now`,
 * so both name the same end.
 */
export function planCommitments(
  blocks: readonly PlanBlockLike[] | null | undefined,
  day: string,
  now?: Date,
  skipTask?: (taskId: number) => boolean,
): PlanCommitment[] {
  const after = now ? isoDateTime(now) : null;
  return (blocks ?? []).flatMap((b): PlanCommitment[] => {
    const kind = (b.kind ?? "").toLowerCase();
    const start = normalizeHm(b.start);
    const end = normalizeHm(b.end);
    if (!start || !end || !(end > start) || kind === "free") return [];
    const start_at = `${day}T${start}`;
    const end_at = `${day}T${end}`;
    if (b.task_id == null && holdsTime(kind)) return [{ title: b.title, kind, start_at, end_at }];
    if (!after || start_at <= after || (b.task_id != null && skipTask?.(b.task_id))) return [];
    return [{ title: b.title, kind: kind || "task", start_at, end_at, ...(b.task_id != null ? { task_id: b.task_id } : {}), soft: true }];
  });
}

/** Ranking follows the calendar unless they set their free time by hand (and it hasn't expired). */
export function effectiveAvailableMin(day: { available_min: number | null }, window: FreeWindow | null): number | null {
  return day.available_min ?? window?.minutes ?? null;
}

