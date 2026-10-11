// The fit check behind the Now block and its strip (docs/DESIGN.md §4.18). Pure and isomorphic:
// given the clock, the task's estimate, the calendar's free window and any running focus session,
// it answers "does it fit before my next commitment?" in minutes, segments, ticks and sentences.

import { areaOf, type Area } from "@/lib/area";
import { coverSlot, dayPhase, normalizeHm, workdayOf, type WorkingHours } from "@/lib/day";
import { fmtDuration, fmtTime, pluralize } from "@/lib/format";
import { isoDate, parseDate } from "@/lib/time";

export { dayPhase, type DayPhase, type WorkingHours } from "@/lib/day";

const MIN = 60_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The event fields the Today composites read (a CalendarEvent satisfies it). */
export type TimedItem = { title: string; kind: string; start_at: string; end_at: string | null };

/** snapshot.freeWindow: local "YYYY-MM-DDTHH:MM" times and the commitment that ends it (null at workday end). */
export type FitWindow = { start: string; end: string; minutes: number; nextEvent: TimedItem | null };

/** A focus session as the shell and the snapshot report it. */
export type FocusInfo = { task_id: number | null; started_at: string; planned_min: number | null };

/** One painted piece of the strip, in minutes from the strip's left edge. */
export type Segment =
  /** The task as proposed: dashed accent outline on --accent-subtle. */
  | { kind: "proposed"; from: number; to: number; cut: boolean }
  /** The proposed block's part past the free window: dashed --warn outline. */
  | { kind: "overrun"; from: number; to: number }
  /** Focus: elapsed time, solid accent. */
  | { kind: "elapsed"; from: number; to: number }
  /** Focus: the rest of the planned session, accent outline. */
  | { kind: "remaining"; from: number; to: number }
  /** Focus: time past the planned end, solid --warn. */
  | { kind: "over"; from: number; to: number }
  /**
   * A fixed commitment: area fill with a 2px area bar. `lane` splits the track when commitments
   * overlap (0 the top half, 1 the bottom half), assigned in start order; with no overlap every
   * commitment is lane 0 and fills the track's height.
   */
  | { kind: "commitment"; from: number; to: number; area: Area; title: string; lane: 0 | 1 };

/**
 * A time under the strip. `name` is the commitment that starts there (or, on the origin, the one
 * running now): its course code when the title starts with one ("CSC 263"), else the title. The
 * strip shows it only when it fits whole.
 */
export type Tick = { role: "origin" | "start" | "commitment" | "horizon"; at: number; label: string; name?: string };

export type Fit = {
  /** The strip's left edge: now, or the focus session's start. */
  origin: Date;
  /** Minutes from the origin to the horizon. */
  span: number;
  segments: Segment[];
  ticks: Tick[];
  /** Free minutes in the window the task would run in. */
  free: number;
  /** Minutes from now until that window starts (0 unless an event is in progress). */
  startsIn: number;
  /** When the window ends, and what ends it. */
  until: { at: Date; title: string | null };
  /** Minutes the estimate runs past the window (0 when it fits or there is no estimate). */
  overrun: number;
  /** The trimmed session, floor((free − 2) / 5) × 5, when the task overruns and that is ≥ 10 (12 min free or more). */
  trimmed: number | null;
  /** The visible fit sentence, split so the duration can be emphasized. */
  label: { strong?: string; text: string };
  /** The --warn line under the strip, if any. */
  warning: string | null;
  /** The strip's role="img" label. */
  aria: string;
};

export type FitInput = {
  now: Date;
  title: string;
  /** The task's estimate in minutes; null draws no proposed block. */
  estimate: number | null;
  window: FitWindow | null;
  /** Timed events around now (today's are enough); drawn to scale when they fall inside the strip. */
  events?: readonly TimedItem[];
  hours: WorkingHours;
  /** A running session on this task: the strip starts at its start and shows elapsed time. */
  focus?: FocusInfo | null;
  /**
   * What a window with no commitment ends with: the workday (default), or a plan slot running past
   * working hours (`hours` stretched by coverSlot), so the sentence reads "when this slot ends"
   * instead of claiming the workday runs to 23:15.
   */
  endsWith?: "workday" | "slot";
};

const at = (s: string) => parseDate(s) ?? new Date(NaN);
const floorMinute = (d: Date) => new Date(Math.floor(d.getTime() / MIN) * MIN);
const minutesBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / MIN;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
/** Rounds a clock time up to the next quarter hour (10:18 → 10:30). */
const ceilQuarter = (d: Date) => new Date(Math.ceil(d.getTime() / (15 * MIN)) * 15 * MIN);
const words = (min: number) => pluralize(Math.round(min), "minute");
const COURSE_CODE = /^[A-Z]{2,4} ?[A-Z]?\d{2,3}[A-Z0-9]*(?=\s|$)/;
/** "CSC 263" for "CSC 263 lecture"; a title that starts with no course code is its own name. */
export const shortName = (title: string) => COURSE_CODE.exec(title.trim())?.[0] ?? title.trim();
const hm = (d: Date) => fmtTime(d);

/** "Monday", "tomorrow", "today" or "Oct 17": how a day reads in a sentence, relative to now. */
export function dayPhrase(d: Date, now: Date): string {
  const days = Math.round(
    (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
      86_400_000,
  );
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days > 1 && days <= 6) return `on ${WEEKDAYS[d.getDay()]}`;
  return `on ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

/**
 * The ranking line, one wording for the Now block's eyebrow and /tasks: "Ranked for 47 min free",
 * "Ranked for 1 h, set by you", "Ranked for 47 min free and low energy". Before the workday the
 * free time is the first window of the day and says when it starts (`from`, "HH:MM"): "Ranked for
 * 1 h free from 09:00". With no free time and no energy to rank for (after the workday), it names
 * the input that is left: "Ranked by priority".
 */
export function rankedFor(day: { available_min: number | null; energy?: string | null }, free: number | null, from?: string | null): string {
  const manual = day.available_min;
  const time =
    manual != null ? `${fmtDuration(manual, "sentence")}, set by you` : free != null ? `${fmtDuration(free, "sentence")} free${from ? ` from ${from}` : ""}` : "";
  const energy = day.energy ? `${day.energy} energy` : "";
  if (!time && !energy) return "Ranked by priority";
  if (!energy) return `Ranked for ${time}`;
  if (!time) return `Ranked for ${energy}`;
  return `Ranked for ${time}${manual != null ? ", and" : " and"} ${energy}`;
}

/** The server's free window as the shell and the snapshot carry it (`start` may be missing from an older shell). */
export type RankingWindow = { start?: string; end: string; minutes: number } | null | undefined;

/**
 * The free time the ranking assumed, counted live: the server's window (currentFreeWindow, which
 * the ranking used) from the current minute, or from its start while that is ahead. One function
 * for the Now block's eyebrow and the Tasks page's ranking line, so both say the same at the same
 * moment. `from` ("HH:MM") is set before the workday, when the window waits for the workday to
 * start. Null when there is no window, or it has already ended.
 */
export function rankingFree(window: RankingWindow, now: Date, hours: WorkingHours): { minutes: number; from: string | null } | null {
  if (!window) return null;
  const end = parseDate(window.end);
  const start = window.start ? parseDate(window.start) : null;
  if (!end) return null;
  if (!start) return window.minutes > 0 ? { minutes: window.minutes, from: null } : null;
  const clock = floorMinute(now);
  const from = start > clock ? start : clock;
  const minutes = Math.round(minutesBetween(from, end));
  if (minutes <= 0) return null;
  return { minutes, from: start > clock && dayPhase(now, hours) === "before" ? hm(start) : null };
}

/** A plan slot with less left than this no longer leads the Now block (§4.18, erratum round 2). */
export const MIN_SLOT = 15;

/**
 * The hours the Now task's plan slot runs in. When its block spans now (with MIN_SLOT or more left,
 * so it leads the Now block) outside working hours, they stretch to cover it (lib/day coverSlot):
 * an 08:00–08:45 block before a 09:00 start is working time in the Now block and the spine alike.
 * Otherwise `hours`.
 */
export function slotHours(
  hours: WorkingHours,
  blocks: readonly { start: string; end: string; task_id?: number | null }[] | null | undefined,
  taskId: number | null | undefined,
  now: Date,
): WorkingHours {
  if (taskId == null) return hours;
  const today = isoDate(now);
  const slot = (blocks ?? []).find((b) => {
    const s = normalizeHm(b.start);
    const e = normalizeHm(b.end);
    if (b.task_id !== taskId || !s || !e) return false;
    return at(`${today}T${s}`) <= now && Math.floor(minutesBetween(now, at(`${today}T${e}`))) >= MIN_SLOT;
  });
  return slot ? coverSlot(hours, slot, now) : hours;
}

/** True once today's working hours are over, until the day rolls over (lib/day): 22:30 and 03:00 with 09:00–22:00 hours. */
export function isAfterWorkday(now: Date, hours: WorkingHours): boolean {
  return dayPhase(now, hours) === "after";
}

/** True before today's workday starts, from the day's rollover (lib/day): 05:00 and 08:59 with 09:00–22:00 hours. */
export function isBeforeWorkday(now: Date, hours: WorkingHours): boolean {
  return dayPhase(now, hours) === "before";
}

/** Timed events that overlap [from, to), in start order. All-day events never block time. */
export function eventsBetween<E extends TimedItem>(events: readonly E[], from: Date, to: Date) {
  return events
    .filter((e) => e.start_at.length > 10)
    .map((e) => {
      const start = at(e.start_at);
      const end = e.end_at ? at(e.end_at) : start;
      return { e, start, end };
    })
    .filter((x) => x.start < to && x.end > from && !isNaN(x.start.getTime()))
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Below this the trim is no session worth offering; the Now block offers what fits instead (§4.18). */
export const MIN_TRIM = 10;

/**
 * The fit check for the Now task, or null when there is nothing to draw (after the workday with no
 * session running). Horizon: origin + clamp(reach + 15, 60, cap) minutes, rounded up to the quarter
 * hour, where reach is max(gap, estimate) and then the end of every commitment that starts before
 * that first horizon (so none is cut short), and cap is 240, or more when a running session or the
 * proposed block itself reaches further. Everything is in whole minutes from the strip's left edge.
 */
export function computeFit({ now, title, estimate, window, events = [], hours, focus, endsWith = "workday" }: FitInput): Fit | null {
  const ends = endsWith === "slot" ? "this slot ends" : "your workday ends";
  const clock = floorMinute(now);
  const focusStart = focus ? new Date(focus.started_at) : null;
  const focusing = !!focusStart && !isNaN(focusStart.getTime());
  if (!window && !focusing) return null;

  const origin = focusing ? floorMinute(focusStart!) : clock;
  const nowAt = minutesBetween(origin, now);
  const planned = focusing ? (focus!.planned_min ?? estimate) : estimate;

  // The free window the task runs in. While focusing it is the one the session started in.
  let windowStart: number;
  let until: { at: Date; title: string | null };
  if (focusing) {
    const next = eventsBetween(events, origin, new Date(origin.getTime() + 24 * 60 * MIN)).find((x) => x.start >= origin);
    const workdayEnd = endOfWorkday(origin, hours);
    until =
      next && (!workdayEnd || next.start <= workdayEnd)
        ? { at: next.start, title: next.e.title }
        : { at: workdayEnd ?? new Date(origin.getTime() + 24 * 60 * MIN), title: null };
    windowStart = 0;
  } else {
    windowStart = Math.max(0, Math.round(minutesBetween(origin, at(window!.start))));
    until = { at: at(window!.end), title: window!.nextEvent?.title ?? null };
  }
  const gap = Math.round(minutesBetween(origin, until.at));
  const free = Math.max(0, gap - windowStart);

  const elapsed = focusing ? Math.max(0, nowAt) : 0;
  // The window's own commitment is drawn even when the caller passes no event list.
  const known = window?.nextEvent;
  const all =
    known && !events.some((e) => e.start_at === known.start_at && e.title === known.title) ? [...events, known] : events;
  // Never past 4 h, unless a running session or the proposed block (up to the window's end, or 30
  // min with no estimate) reaches further: the block is always inside the strip.
  const cap = Math.max(240, elapsed + 15, windowStart + Math.min(planned ?? 30, Math.max(0, gap - windowStart)) + 15);
  const horizon = (reach: number) =>
    Math.round(minutesBetween(origin, ceilQuarter(new Date(origin.getTime() + clamp(reach + 15, 60, cap) * MIN))));
  let reach = Math.max(gap, windowStart + (planned ?? 0), elapsed);
  // A commitment that starts inside the strip is drawn whole (within the cap), never cut at the edge.
  for (const x of eventsBetween(all, origin, new Date(origin.getTime() + horizon(reach) * MIN)))
    reach = Math.max(reach, minutesBetween(origin, x.end));
  const span = horizon(reach);
  const horizonAt = new Date(origin.getTime() + span * MIN);

  const segments: Segment[] = [];
  // A commitment beyond the cap is outside the strip; the sentence carries its time. Overlapping
  // commitments share the track in two lanes, assigned in start order, so neither paints over the other.
  const laneEnds: [number, number] = [-Infinity, -Infinity];
  const commitments = eventsBetween(all, origin, horizonAt)
    .map((x) => ({
      kind: "commitment" as const,
      from: Math.max(0, minutesBetween(origin, x.start)),
      to: Math.min(span, minutesBetween(origin, x.end)),
      area: areaOf(x.e.kind),
      title: x.e.title,
    }))
    .filter((c) => c.to > c.from)
    .map((c) => {
      const lane: 0 | 1 = c.from >= laneEnds[0] ? 0 : c.from >= laneEnds[1] ? 1 : laneEnds[0] <= laneEnds[1] ? 0 : 1;
      laneEnds[lane] = Math.max(laneEnds[lane], c.to);
      return { ...c, lane };
    });
  segments.push(...commitments);

  let overrun = 0;
  if (focusing) {
    const end = planned ?? Infinity;
    segments.push({ kind: "elapsed", from: 0, to: Math.min(elapsed, end) });
    if (planned && elapsed < planned) segments.push({ kind: "remaining", from: elapsed, to: Math.min(planned, span) });
    if (planned && elapsed > planned) segments.push({ kind: "over", from: planned, to: Math.min(elapsed, span) });
  } else if (planned) {
    const end = windowStart + planned;
    overrun = Math.max(0, end - gap);
    segments.push({ kind: "proposed", from: windowStart, to: Math.min(end, gap, span), cut: overrun > 0 });
    if (overrun > 0) segments.push({ kind: "overrun", from: gap, to: Math.min(end, span) });
  }

  const trim = Math.floor((free - 2) / 5) * 5;
  const trimmed = !focusing && overrun > 0 && trim >= MIN_TRIM ? trim : null;

  // Ticks: the left edge (named for a commitment running now), where the proposed block starts when
  // it waits for a later window, every later commitment's start with its name (placeTicks keeps the
  // next one first and drops any that collide), and the horizon.
  const running = commitments.find((c) => c.from <= 0 && c.to > 0);
  const ticks: Tick[] = [{ role: "origin", at: 0, label: hm(origin), name: running ? shortName(running.title) : undefined }];
  if (!focusing && planned && windowStart > 0)
    ticks.push({ role: "start", at: windowStart, label: hm(new Date(origin.getTime() + windowStart * MIN)) });
  const starts = new Set<number>();
  for (const c of commitments) {
    if (c.from <= 0 || starts.has(Math.round(c.from))) continue;
    starts.add(Math.round(c.from));
    ticks.push({ role: "commitment", at: c.from, label: hm(new Date(origin.getTime() + c.from * MIN)), name: shortName(c.title) });
  }
  ticks.push({ role: "horizon", at: span, label: hm(horizonAt) });

  // Sentences.
  const atTime = hm(until.at);
  let label: Fit["label"];
  if (focusing) {
    label = { text: "" };
  } else if (windowStart > 0) {
    label = {
      strong: fmtDuration(free, "sentence"),
      text: until.title
        ? ` free from ${hm(at(window!.start))}, until ${until.title} at ${atTime}`
        : ` free from ${hm(at(window!.start))}, until ${ends} at ${atTime}`,
    };
  } else if (until.title) {
    label = { strong: fmtDuration(gap, "sentence"), text: ` until ${until.title} at ${atTime}` };
  } else {
    label = { text: `Free until ${atTime}, when ${ends}` };
  }

  let warning: string | null = null;
  if (focusing) {
    if (planned && elapsed > planned && until.title && now >= until.at)
      warning = `${until.title} started at ${atTime}.`;
  } else if (overrun > 0) {
    const dur = fmtDuration(overrun, "sentence");
    if (!until.title) warning = `Runs ${dur} past the end of ${endsWith === "slot" ? "this slot" : "your workday"}.`;
    else {
      // "Runs 20 min into CSC 263 lecture." only while the overrun ends inside that commitment;
      // past its end the sentence names what the block runs through.
      const endAt = new Date(origin.getTime() + (windowStart + planned!) * MIN);
      const through = eventsBetween(all, until.at, endAt);
      const inside = !through.length || through[0].end >= endAt;
      warning = inside ? `Runs ${dur} into ${until.title}.` : `Runs ${dur} past ${atTime}, through ${nameList(through.map((x) => x.e.title))}.`;
    }
  }

  const ariaParts = focusing
    ? [
        `${title}: focusing for ${words(elapsed)}${planned ? ` of ${planned}` : ""}.`,
        planned && elapsed > planned ? `Over by ${words(elapsed - planned)}.` : "",
        until.title ? `${until.title} at ${atTime}.` : "",
      ]
    : [
        planned ? `${title}: ${words(planned)}.` : `${title}: no estimate.`,
        until.title
          ? windowStart > 0
            ? `${words(free)} free from ${hm(at(window!.start))} until ${until.title} at ${atTime}.`
            : `${words(gap)} free until ${until.title} at ${atTime}.`
          : windowStart > 0
            ? `${words(free)} free from ${hm(at(window!.start))} until ${ends} at ${atTime}.`
            : `Free until ${atTime}, when ${ends}.`,
        overrun > 0 ? `Runs ${words(overrun)} over.` : "",
      ];

  return {
    origin,
    span,
    segments,
    ticks,
    free,
    startsIn: windowStart,
    until,
    overrun,
    trimmed,
    label,
    warning,
    aria: ariaParts.filter(Boolean).join(" "),
  };
}

/** "A", "A and B", "A, B and 2 more": at most two names. */
function nameList(names: readonly string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** When the workday of `d`'s day ends (lib/day workdayOf), or null if `d` is already past it. */
function endOfWorkday(d: Date, hours: WorkingHours): Date | null {
  const day = workdayOf(d, hours);
  return day.phase === "after" ? null : day.end;
}

/** The first timed event that starts after `now`, for "Next: CSC 263 lecture tomorrow at 10:00." */
export function nextEventAfter<E extends TimedItem>(events: readonly E[], now: Date): { e: E; start: Date } | null {
  const found = events
    .filter((e) => e.start_at.length > 10)
    .map((e) => ({ e, start: at(e.start_at) }))
    .filter((x) => x.start > now)
    .sort((a, b) => a.start.getTime() - b.start.getTime())[0];
  return found ?? null;
}

/** "CSC 263 lecture tomorrow at 10:00", or "Quiz 3 on Saturday" for a date-only due. */
export function whenPhrase(title: string, when: string, now: Date): string {
  const d = at(when);
  const timed = when.length > 10;
  return `${title} ${dayPhrase(d, now)}${timed ? ` at ${hm(d)}` : ""}`;
}

