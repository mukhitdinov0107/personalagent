import { shellCounts } from "./counts";
import { dayKey, workdayOf } from "./day";
import { db } from "./db";
import { activeSession } from "./focus";
import { reasonSentence } from "./format";
import { habitDue, habitStatuses } from "./habits";
import { leadNow } from "./lead";
import { readyNow, scoreTasks } from "./priority";
import { getProfile, rankingInputs } from "./profile";
import { addDays, isoDate, parseDate } from "./time";
import type { CalendarEvent, FocusSession } from "./types";

/*
 * What now, at a glance (GET /api/glance): the Mac app's menu bar and notch island poll it every
 * minute. It ranks with Today's inputs and picks Today's Now task (lib/priority readyNow, as
 * buildSnapshot does), and adds only what a glance shows: the next few tasks, the graded item
 * Today leads with when no task does, the calendar until the end of tomorrow, the free window,
 * today's habits, the running session and the Inbox counts. Unlike the snapshot it changes nothing:
 * no prep refresh, no import tidying, no nudges dismissed (the shell and the scheduler do that).
 */

export type GlanceEvent = {
  id: number;
  title: string;
  kind: string;
  start_at: string;
  end_at: string | null;
  /** The start and end as instants (epoch ms), read as the free window reads them. */
  start_ms: number;
  end_ms: number | null;
  all_day: boolean;
};

export type Glance = {
  now: string;
  /** Today's day key (lib/day). */
  day: string;
  next: { id: number; title: string; estimate_min: number | null; deadline: string | null; context: string | null; reason: string | null } | null;
  upNext: { id: number; title: string; estimate_min: number | null }[];
  lead: { title: string; due: string; context: string | null } | null;
  events: GlanceEvent[];
  freeWindow: { start?: string; end: string; minutes: number } | null;
  habits: { id: number; name: string; doneToday: boolean }[];
  focus: (FocusSession & { task_title: string | null }) | null;
  inbox: { unread: number; pending: number };
};

const UP_NEXT = 3;
const MAX_EVENTS = 12;

/** Local midnight of "YYYY-MM-DD". */
function midnight(day: string): Date {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

/**
 * An event's times as instants. A timed one ("YYYY-MM-DDTHH:MM", local) reads as lib/time parseDate
 * reads it for the free window; an all-day one ("YYYY-MM-DD") runs from its day's midnight to its
 * end's, which is the day after its last (or one day, with no end).
 */
export function eventSpan(e: Pick<CalendarEvent, "start_at" | "end_at">): { start: Date; end: Date | null; until: Date; allDay: boolean } | null {
  const allDay = e.start_at.length <= 10;
  const start = allDay ? midnight(e.start_at) : parseDate(e.start_at);
  if (!start || isNaN(start.getTime())) return null;
  const end = e.end_at ? (allDay ? midnight(e.end_at) : parseDate(e.end_at)) : null;
  const valid = end && !isNaN(end.getTime()) ? end : null;
  // When it's over, for the window: a timed event with no end is a moment.
  const until = valid ?? (allDay ? addDays(start, 1) : start);
  return { start, end: valid, until, allDay };
}

/** Events in progress at `now` or starting before `until`, in order (all-day first on a tie). */
function eventsAhead(now: Date, until: Date): GlanceEvent[] {
  // Wide on purpose (an event that started days ago and ends today or later still runs); the spans decide.
  const rows = db()
    .prepare(`SELECT * FROM events WHERE start_at < @to AND (start_at >= @since OR end_at >= @since) ORDER BY start_at ASC`)
    .all({ since: isoDate(addDays(now, -1)), to: isoDate(addDays(until, 1)) }) as CalendarEvent[];
  return rows
    .flatMap((e) => {
      const span = eventSpan(e);
      if (!span || span.start >= until || span.until <= now) return [];
      return [
        {
          id: e.id,
          title: e.title,
          kind: e.kind,
          start_at: e.start_at,
          end_at: e.end_at,
          start_ms: span.start.getTime(),
          end_ms: span.end?.getTime() ?? null,
          all_day: span.allDay,
        },
      ];
    })
    .sort((a, b) => a.start_ms - b.start_ms || Number(b.all_day) - Number(a.all_day) || a.id - b.id)
    .slice(0, MAX_EVENTS);
}

export function glance(now = new Date()): Glance {
  const profile = getProfile();
  // Today's ranking, with the inputs buildSnapshot ranks with. The free window is read first, which
  // also brings classes from course schedules up to date (lib/classes): a lecture is never free time.
  const { freeWindow, availableMin, energy } = rankingInputs(now);
  const ready = readyNow(scoreTasks({ now, availableMin, energy }));
  const top = ready.at(0) ?? null;
  const lead = leadNow(now);
  // The end of tomorrow, in the day model: tomorrow's rollover into the day after.
  const tomorrowEnd = workdayOf(workdayOf(now, profile).dayEnd, profile).dayEnd;
  const counts = shellCounts(now);

  return {
    now: now.toISOString(),
    day: dayKey(now, profile),
    next: top && {
      id: top.id,
      title: top.title,
      estimate_min: top.estimate_min,
      deadline: top.deadline,
      // The course's code, else the project, as a task row names it.
      context: top.course_name ?? top.project_name ?? null,
      // The Now block's WHY line (lib/format reasonSentence over the engine's reasons).
      reason: reasonSentence(top.reasons, { deadline: top.ranked_due ?? top.deadline, now }) || null,
    },
    upNext: ready.slice(1, 1 + UP_NEXT).map((t) => ({ id: t.id, title: t.title, estimate_min: t.estimate_min })),
    lead: lead && { title: lead.title, due: lead.due, context: lead.course },
    events: eventsAhead(now, tomorrowEnd),
    freeWindow: freeWindow && { start: freeWindow.start, end: freeWindow.end, minutes: freeWindow.minutes },
    habits: habitStatuses(now, profile)
      .filter(habitDue)
      .map((h) => ({ id: h.id, name: h.name, doneToday: h.doneToday })),
    focus: activeSession(),
    inbox: { unread: counts.unread, pending: counts.pending },
  };
}
