"use client";

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { CalendarClock, ChevronDown, ChevronRight, Ellipsis, PenLine } from "lucide-react";
import { useAssistantOffline } from "@/components/assistant/store";
import { EventPopover } from "@/components/calendar/EventPopover";
import { OFFLINE_HINT } from "@/components/shell/useShell";
import type { AnyTask } from "@/components/task/options";
import { IconButton } from "@/components/ui/Button";
import { AreaDot, Icon, StatusCircle } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { cx } from "@/components/ui/utils";
import { areaBar, areaOf, type Area } from "@/lib/area";
import { useNow } from "@/lib/client";
import { normalizeHm, workdayOf } from "@/lib/day";
import { fmtDuration, fmtRange, fmtTime, pluralize } from "@/lib/format";
import { freeWindows } from "@/lib/freewindow";
import { isoDate, parseDate } from "@/lib/time";
import type { CalendarEvent, PlanBlock } from "@/lib/types";
import { useTodayActions } from "./actions";
import { dayPhrase, isAfterWorkday, nextEventAfter, slotHours, whenPhrase, type WorkingHours } from "./fit";
import { FitsPopover, type FitsWindow } from "./FitsPopover";

/*
 * DaySpine (docs/DESIGN.md §4.18): today as a vertical agenda hanging off a time gutter. Not to
 * scale, and capped: what ended folds into one Earlier row, what is running now sits just above
 * the Now line ("Until 15:30"), the Now line marks the present with the live time, the Now block
 * hangs under it, then the next 4 items (3 on phones) and a cap row. Solid rail for fixed
 * commitments, dashed for what is proposed or free.
 */

/** Every element in Today's main column starts at the spine's content edge (84px; the phone layout uses the page edge). */
export const SPINE_INDENT = "md:pl-21";
/**
 * The title edge: spine titles, the Now block's text (its 32px padding) and the spine's own lines
 * share it. Desktop 84 + 32px; phones 48 + 16 + 32px.
 */
const TITLE_INDENT = "pl-24 md:pl-29";
/**
 * The Earlier and cap rows on the item grid: a 20px glyph column (the chevron, where a row has its
 * circle or bar), 12px, then the text on the title edge. Below md the Earlier row is a plain flex row.
 */
const UTILITY_ROW = cx(
  "-mx-2 flex h-7 items-center gap-1 rounded-md px-2 text-left text-ui text-fg-3",
  "md:grid md:grid-cols-[20px_minmax(0,1fr)] md:gap-x-3",
  "transition-colors duration-150 hover:bg-hover hover:text-fg-2 hover:duration-0 focus-ring-inset",
);

const GRID = "grid grid-cols-[64px_20px_minmax(0,1fr)] max-md:grid-cols-[48px_16px_minmax(0,1fr)]";
const TIME = "pr-3 text-right text-meta font-medium text-fg-3 tabular";
const DESKTOP_CAP = 4; // SPINE_CAP.desktop
const MOBILE_CAP = 3; // SPINE_CAP.phone
const MIN_FREE = 15;

export type SpineEvent = Pick<CalendarEvent, "id" | "title" | "start_at" | "end_at" | "kind" | "location" | "notes" | "source_id">;
type SpineTask = AnyTask & { blocked?: boolean };

type Item =
  | { kind: "event"; key: string; start: Date; end: Date; event: SpineEvent; area: Area }
  | {
      kind: "task";
      key: string;
      start: Date;
      end: Date;
      title: string;
      taskId: number;
      task: SpineTask | null;
      done: boolean;
      /** The first calendar event the block runs into: the plan predates it, so the row says so. */
      clash: { title: string; start: Date; end: Date } | null;
    }
  | { kind: "block"; key: string; start: Date; end: Date; title: string; area: Area }
  | { kind: "free"; key: string; start: Date; end: Date; minutes: number }
  | { kind: "end"; key: string; start: Date; end: Date };

export type DaySpineProps = {
  /** snapshot.events: today's and the next days' events. Only today's timed events are drawn. */
  events: readonly SpineEvent[];
  /** snapshot.plan: today's plan blocks ("HH:MM"). */
  plan: { blocks: readonly PlanBlock[] } | null;
  /** Ranked open tasks (snapshot.topTasks): resolve planned tasks and feed the Fits popover. */
  tasks?: readonly SpineTask[];
  /**
   * Planned tasks already done (they are no longer among the open `tasks`): their rows show checked
   * and struck through instead of falling back to an open circle.
   */
  doneTaskIds?: Iterable<number>;
  /** profile.workday_start and workday_end. */
  hours: WorkingHours;
  /** shell.doneToday, counted in the Earlier row. */
  doneToday?: number;
  /**
   * The Now block's task: its plan block is not repeated in the spine. After the workday the Now
   * block names the next commitment itself, so with a Now task the spine only says when the
   * workday ended (every object appears once).
   */
  nowTaskId?: number | null;
  /**
   * Calendar sources, to name where a synced event comes from and when it last synced. A source
   * whose url starts "file:" was imported from a downloaded .ics file (lib/calendar FILE_URL).
   */
  sources?: readonly { id: number; name: string; last_synced?: string | null; url?: string | null }[];
  /** A fixed clock (specimens). Defaults to the live clock, every 30s. */
  now?: Date;
  /** Start with the Earlier row unfolded (specimens). Default false: what ended stays folded. */
  defaultEarlierOpen?: boolean;
  /** The approval banner, above the Earlier row at the content edge. */
  banner?: ReactNode;
  /** The Now block, hung 12px under the Now line. */
  children?: ReactNode;
  className?: string;
};

/** A plan block's "HH:MM" ("9:30" too) on `day`, or null when it is not a time. */
const at = (day: string, hm: string) => {
  const t = normalizeHm(hm);
  return t ? parseDate(`${day}T${t}`) : null;
};

/** Today's "Re-plan from now" (the header verb and the palette's ask:replan), from a row that clashes. */
const REPLAN = { label: "Re-plan from now", message: "Re-plan the rest of my day from now.", mode: "plan" };

/** What the spine's items are built from. */
export type SpineInput = Pick<DaySpineProps, "events" | "plan" | "tasks" | "hours" | "nowTaskId" | "doneTaskIds">;

/**
 * Today's items around now: events, plan blocks (deduplicated against events) and free windows
 * ≥15 min, split into what ended, what is running now and what is still to come. "Today" is the
 * day that holds now (lib/day): from its rollover to the next, so at 00:30 in a workday that runs
 * to 01:00 the evening's events are still today's, and tomorrow's are not.
 */
function buildItems(p: SpineInput, now: Date) {
  const today = isoDate(now);
  const { dayStart, dayEnd } = workdayOf(now, p.hours);
  // The Now task's slot running outside working hours is working time, as in the Now block.
  const hours = slotHours(p.hours, p.plan?.blocks, p.nowTaskId, now);
  const { phase } = workdayOf(now, hours);
  const byId = new Map((p.tasks ?? []).map((t) => [t.id, t]));
  const doneIds = new Set(p.doneTaskIds ?? []);

  const events: Item[] = p.events
    .filter((e) => e.start_at.length > 10)
    .map((e) => {
      const start = parseDate(e.start_at)!;
      const end = (e.end_at && parseDate(e.end_at)) || start;
      return { kind: "event" as const, key: `e${e.id}`, start, end, event: e, area: areaOf(e.kind) };
    })
    .filter((x) => x.start < dayEnd && x.end > dayStart);

  const overlapsEvent = (s: Date, e: Date) => events.some((x) => x.start < e && x.end > s);
  const blocks: Item[] = [];
  // The Now task's block is the Now block's, never a row. Before the workday it still holds its time
  // (nothing is proposed until the day starts, so the slot is when it runs: "10:00 Free" after a
  // 09:00–10:00 block, as the ranking's window says); inside it, starting now is its slot.
  const nowSlots: { start_at: string; end_at: string }[] = [];
  for (const [i, b] of (p.plan?.blocks ?? []).entries()) {
    const kind = (b.kind ?? "").toLowerCase();
    const start = at(today, b.start);
    const end = at(today, b.end);
    if (kind === "free" || !start || !end || !(end > start) || start >= dayEnd || end <= dayStart) continue;
    // The plan mirrors calendar events; the calendar's own block wins.
    if ((kind === "class" || kind === "event") && overlapsEvent(start, end)) continue;
    if (b.task_id != null) {
      if (b.task_id === p.nowTaskId) {
        if (phase === "before") nowSlots.push({ start_at: `${today}T${fmtTime(start)}`, end_at: `${today}T${fmtTime(end)}` });
        continue;
      }
      const task = byId.get(b.task_id) ?? null;
      const clash = events.find((x) => x.start < end && x.end > start);
      blocks.push({
        kind: "task",
        key: `p${i}`,
        start,
        end,
        title: task?.title ?? b.title,
        taskId: b.task_id,
        task,
        done: task?.status === "done" || (!task && doneIds.has(b.task_id)),
        clash: clash && clash.kind === "event" ? { title: clash.event.title, start: clash.start, end: clash.end } : null,
      });
    } else {
      blocks.push({ kind: "block", key: `p${i}`, start, end, title: b.title, area: areaOf(kind) });
    }
  }

  // Free time between commitments and plan blocks, after the current gap (the Now block covers that
  // one). Before the workday the first gap starts when the workday does; after it there is none.
  const busy = [
    ...p.events,
    ...blocks.map((b) => ({ start_at: `${isoDate(b.start)}T${fmtTime(b.start)}`, end_at: `${isoDate(b.end)}T${fmtTime(b.end)}` })),
    ...nowSlots,
  ];
  const free: Item[] = freeWindows(busy, now, hours)
    .filter((w) => w.minutes >= MIN_FREE && (parseDate(w.start)?.getTime() ?? 0) > now.getTime() + 60_000)
    .map((w) => ({ kind: "free" as const, key: `f${w.start}`, start: parseDate(w.start)!, end: parseDate(w.end)!, minutes: w.minutes }));

  const byStart = (a: Item, b: Item) => a.start.getTime() - b.start.getTime() || (a.kind === "free" ? 1 : 0) - (b.kind === "free" ? 1 : 0);
  const fixed = [...events, ...blocks];
  return {
    earlier: fixed.filter((x) => x.end <= now).sort(byStart),
    // Running now (an event that started before the Now line): above the line, "Until 15:30".
    current: fixed.filter((x) => x.start <= now && x.end > now).sort(byStart),
    upcoming: [...fixed.filter((x) => x.start > now), ...free].sort(byStart),
  };
}

/**
 * The planned tasks the spine shows as rows right now (the first `cap` upcoming items: 4 on
 * desktop, 3 on phones), so Up next and Coming up can leave them out (law 5). Tasks planned further
 * out sit under "Rest of day, N more" and keep their own rows. After the workday the spine shows no
 * items, so the set is empty.
 */
export function spineVisibleTaskIds(p: SpineInput, now: Date, cap: number): ReadonlySet<number> {
  const { current, upcoming } = buildItems(p, now);
  const rows = isAfterWorkday(now, p.hours) ? current : [...current, ...upcoming.slice(0, cap)];
  return new Set(rows.flatMap((x) => (x.kind === "task" ? [x.taskId] : [])));
}

/** The spine's caps: upcoming rows before "Rest of day, N more" (desktop) or Full day (phones). */
export const SPINE_CAP = { desktop: 4, phone: 3 } as const;

/**
 * The upcoming rows around the terminator ("22:00 Workday ends"), which sits in time order: what is
 * planned past the workday's end (a late gym block) lists after it, never above it. `ends` is its
 * place among the upcoming items (sorted by start). It shows when the rest is expanded, when every
 * item fits under the cap, or when a row past it shows; `endOnPhone` is the same under the phone cap.
 */
export function spineRows<T extends { start: Date }>(upcoming: readonly T[], endAt: Date, restOpen: boolean) {
  const shown = upcoming.slice(0, restOpen ? undefined : DESKTOP_CAP);
  const ends = upcoming.filter((x) => x.start < endAt).length;
  return {
    beforeEnd: shown.slice(0, ends),
    pastEnd: shown.slice(ends),
    ends,
    endShown: restOpen || upcoming.length <= DESKTOP_CAP || shown.length > ends,
    endOnPhone: restOpen || upcoming.length <= MOBILE_CAP || ends < MOBILE_CAP,
  };
}

/** "Earlier today: 1 event, 2 plan blocks, 2 tasks done". */
function earlierSummary(earlier: Item[], doneToday: number): string | null {
  const events = earlier.filter((x) => x.kind === "event").length;
  const planned = earlier.length - events;
  const parts = [
    events ? pluralize(events, "event") : "",
    planned ? pluralize(planned, "plan block") : "",
    doneToday ? `${pluralize(doneToday, "task")} done` : "",
  ].filter(Boolean);
  return parts.length ? `Earlier today: ${parts.join(", ")}` : null;
}

/**
 * Where a synced event comes from, as its popover's Lock line says it, the way Calendar's does:
 * the calendar's name, when it last synced, and whether it was imported from a downloaded .ics
 * file ("From ACORN timetable, imported 2 days ago."). Nothing for a local event.
 */
export function eventSource(
  sources: DaySpineProps["sources"],
  event: Pick<CalendarEvent, "source_id"> | null,
): { sourceName: string | null; sourceSyncedAt: string | null; sourceFile: boolean } {
  const source = event?.source_id != null ? sources?.find((s) => s.id === event.source_id) : undefined;
  return { sourceName: source?.name ?? null, sourceSyncedAt: source?.last_synced ?? null, sourceFile: !!source?.url?.startsWith("file:") };
}

export function DaySpine(props: DaySpineProps) {
  const { hours, doneToday = 0, sources, banner, children, className } = props;
  const live = useNow();
  const now = props.now ?? live;
  const actions = useTodayActions();
  const [earlierOpen, setEarlierOpen] = useState(props.defaultEarlierOpen ?? false);
  const [restOpen, setRestOpen] = useState(false);
  const [completed, setCompleted] = useState<readonly number[]>([]);
  const [fits, setFits] = useState<FitsWindow | null>(null);
  const [event, setEvent] = useState<SpineEvent | null>(null);
  const anchor = useRef<HTMLElement | null>(null);

  if (!now) return null;
  const { earlier, current, upcoming } = buildItems(props, now);
  // One day model (lib/day): after the workday until the day rolls over, so 03:00 is still the
  // evening before; the terminator is this workday's end, on the next date when it runs past midnight.
  const workday = workdayOf(now, hours);
  const after = workday.phase === "after";
  const summary = earlierSummary(earlier, doneToday);
  const endAt = workday.end;
  const terminator: Item = { kind: "end", key: "end", start: endAt, end: endAt };

  const open = (el: HTMLElement) => (anchor.current = el);
  /** One spine row. `phoneHidden` keeps a row past the phone cap out of the 390 layout. */
  const row = (item: Item, { faded = false, phoneHidden = false, running = false } = {}) => {
    const li = cx(GRID, phoneHidden && "max-md:hidden");
    switch (item.kind) {
      case "event":
        return (
          <EventRow
            key={item.key}
            className={li}
            item={item}
            faded={faded}
            running={running}
            onOpen={(el) => {
              open(el);
              setEvent(item.event);
            }}
          />
        );
      case "task":
        return (
          <TaskRow
            key={item.key}
            className={li}
            item={item}
            faded={faded}
            running={running}
            done={completed.includes(item.taskId) || item.done}
            onComplete={(t) => {
              setCompleted((c) => [...c, t.id]);
              actions.complete(t);
            }}
            onOpen={() => actions.openTask(item.taskId)}
            onReplan={() => actions.ask(REPLAN)}
          />
        );
      case "block":
        return <BlockRow key={item.key} className={li} item={item} faded={faded} running={running} />;
      case "free":
        return (
          <FreeRow
            key={item.key}
            className={li}
            item={item}
            onOpen={(el) => {
              open(el);
              setFits({ start: `${isoDate(item.start)}T${fmtTime(item.start)}`, end: `${isoDate(item.end)}T${fmtTime(item.end)}` });
            }}
          />
        );
      case "end":
        return <EndRow key={item.key} className={li} at={item.start} />;
    }
  };

  const hiddenDesktop = upcoming.length - DESKTOP_CAP;
  const { beforeEnd, pastEnd, ends, endShown, endOnPhone } = spineRows(upcoming, endAt, restOpen);
  const nextTomorrow = after ? nextEventAfter(props.events, now) : null;

  return (
    <div className={className}>
      {banner && <div className={cx("mb-3", SPINE_INDENT)}>{banner}</div>}

      {summary && (
        // Desktop: on the item grid, the chevron in the glyph column and the text on the title edge,
        // with the Now block's text below. Phones: at the Now block's text edge (20px in), the
        // chevron after the words, since the full-width block is the column's top edge there.
        <div className={cx("mb-2 max-md:pl-5", SPINE_INDENT)}>
          <button
            type="button"
            aria-expanded={earlierOpen}
            onClick={() => setEarlierOpen((o) => !o)}
            className={cx(UTILITY_ROW, "max-md:h-11")}
          >
            <span className="flex justify-center max-md:order-last">
              <Icon icon={earlierOpen ? ChevronDown : ChevronRight} size={14} />
            </span>
            <span className="min-w-0">{summary}</span>
          </button>
        </div>
      )}
      {summary && earlierOpen && earlier.length > 0 && (
        <ol aria-label="Earlier today" className="mb-2">
          {earlier.map((item) => row(item, { faded: true }))}
        </ol>
      )}
      {current.length > 0 && (
        <ol aria-label="Happening now" className="mb-2">
          {current.map((item) => row(item, { running: true }))}
        </ol>
      )}

      <div className="relative h-0.5">
        {/* The live time hangs in the gutter, centred on the 2px line; the dot sits on the rail. */}
        <time
          dateTime={now.toISOString()}
          className="absolute top-1/2 left-0 w-16 -translate-y-1/2 pr-3 text-right text-ui font-semibold text-accent tabular max-md:w-12"
        >
          <span className="sr-only">Now, </span>
          {fmtTime(now)}
        </time>
        {/* Fills only: forced colors would repaint them to Canvas, so they keep their own color. */}
        <span aria-hidden className="absolute inset-y-0 right-0 left-14 bg-accent forced-color-adjust-none max-md:left-10" />
        <span aria-hidden className="absolute top-1/2 left-15 size-2 -translate-y-1/2 rounded-full bg-accent forced-color-adjust-none max-md:left-11" />
      </div>

      <div className={cx(GRID, "max-md:block")}>
        <span className="max-md:hidden" />
        <span aria-hidden className="border-l border-line-strong max-md:hidden" />
        <div className="min-w-0 pt-3 pb-3">{children}</div>
      </div>

      {after ? (
        // It stands in for the whole spine: on the title edge on desktop (with the Now block's text),
        // and on phones, where no spine item is left to align with, at the Now block's text edge.
        <p className="text-ui text-fg-3 max-md:pl-5 md:pl-29">
          Your workday ended at {fmtTime(workday.end)}.
          {/* A Now task's block already says what's next ("Next: CSC 263 lecture tomorrow at 10:00."). */}
          {nextTomorrow &&
            props.nowTaskId == null &&
            (dayPhrase(nextTomorrow.start, now) === "tomorrow"
              ? ` Tomorrow starts with ${nextTomorrow.e.title} at ${fmtTime(nextTomorrow.start)}.`
              : ` Next: ${whenPhrase(nextTomorrow.e.title, nextTomorrow.e.start_at, now)}.`)}
        </p>
      ) : (
        <>
          {upcoming.length === 0 && (
            // A plan whose blocks have all ended is not "no plan".
            <p className={cx("py-1 text-ui text-fg-3", TITLE_INDENT)}>
              {props.plan?.blocks.some((b) => (b.kind ?? "").toLowerCase() !== "free") ? "Nothing else planned today." : "No plan yet."}
            </p>
          )}
          {beforeEnd.length > 0 && (
            <ol aria-label="Rest of today">{beforeEnd.map((item, i) => row(item, { phoneHidden: !restOpen && i >= MOBILE_CAP }))}</ol>
          )}
          {endShown && (
            <ol aria-label="End of workday" className={cx(!endOnPhone && "max-md:hidden")}>
              {row(terminator)}
            </ol>
          )}
          {pastEnd.length > 0 && (
            <ol aria-label="After your workday">
              {pastEnd.map((item, i) => row(item, { phoneHidden: !restOpen && ends + i >= MOBILE_CAP }))}
            </ol>
          )}
          {hiddenDesktop > 0 && (
            <div className={cx("max-md:hidden", SPINE_INDENT)}>
              <button type="button" aria-expanded={restOpen} onClick={() => setRestOpen((o) => !o)} className={UTILITY_ROW}>
                <span className="flex justify-center">
                  <Icon icon={ChevronDown} size={14} className={cx(restOpen && "rotate-180")} />
                </span>
                <span className="min-w-0">{restOpen ? "Show less" : `Rest of day, ${hiddenDesktop} more`}</span>
              </button>
            </div>
          )}
          {upcoming.length > MOBILE_CAP && (
            // On the phone spine's title edge (48 + 16 + 32px), like the items above it.
            <div className="pl-24 md:hidden">
              <Link
                href="/calendar?view=day"
                data-touch=""
                className="-mx-2 flex h-11 w-fit items-center gap-1 rounded-md px-2 text-ui text-fg-3 focus-ring-inset"
              >
                Full day
                <Icon icon={ChevronRight} size={14} />
              </Link>
            </div>
          )}
        </>
      )}

      {fits && (
        <FitsPopover
          open={!!fits}
          onOpenChange={(o) => !o && setFits(null)}
          anchor={anchor}
          window={fits}
          tasks={props.tasks ?? []}
          now={now}
        />
      )}
      <EventPopover
        event={event}
        open={!!event}
        onOpenChange={(o) => !o && setEvent(null)}
        anchor={anchor}
        {...eventSource(sources, event)}
      />
    </div>
  );
}

// ---------- Rows ----------

function Rail({ dashed = false }: { dashed?: boolean }) {
  return <span aria-hidden className={cx("border-l border-line-strong", dashed && "border-dashed")} />;
}

type RowProps<K extends Item["kind"]> = { item: Extract<Item, { kind: K }>; className: string };

/** The row's time line: "10:00–11:30", or "Until 11:30" while it runs. */
const when = (item: { start: Date; end: Date }, running: boolean) => (running ? `Until ${fmtTime(item.end)}` : fmtRange(item.start, item.end));

function EventRow({
  item,
  className,
  faded,
  running,
  onOpen,
}: RowProps<"event"> & { faded: boolean; running: boolean; onOpen: (el: HTMLElement) => void }) {
  const e = item.event;
  return (
    <li className={className}>
      {/* The button names its times; the gutter's start time is for the eye only. */}
      <time aria-hidden className={cx(TIME, "pt-1.5")}>
        {fmtTime(item.start)}
      </time>
      <Rail />
      <div className="min-w-0">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={(ev) => onOpen(ev.currentTarget)}
          className="-mx-2 grid w-[calc(100%+16px)] grid-cols-[20px_minmax(0,1fr)] gap-x-3 rounded-md px-2 py-1 text-left transition-colors duration-150 hover:bg-hover hover:duration-0 focus-ring-inset"
        >
          <span aria-hidden className="flex justify-center">
            <span className={cx("w-0.75 rounded-xs", areaBar(item.area), faded && "opacity-40")} />
          </span>
          <span className="min-w-0">
            <span className={cx("block truncate text-body font-medium", faded ? "text-fg-3" : "text-fg")}>{e.title}</span>
            <span className="block truncate text-meta text-fg-3 tabular">
              {when(item, running)}
              {e.location && `, ${e.location}`}
            </span>
          </span>
        </button>
      </div>
    </li>
  );
}

function TaskRow({
  item,
  className,
  faded,
  running,
  done,
  onComplete,
  onOpen,
  onReplan,
}: RowProps<"task"> & {
  faded: boolean;
  running: boolean;
  done: boolean;
  onComplete: (t: AnyTask) => void;
  onOpen: () => void;
  onReplan: () => void;
}) {
  const t = item.task;
  const offline = useAssistantOffline();
  // A block planned before a class was added runs into it: the row says so in --warn, and its ⋯
  // offers the way out. Not on what already ended, nor on a task already done.
  const clash = !faded && !done ? item.clash : null;
  return (
    <li className={className}>
      <time aria-hidden className={cx(TIME, "pt-1.5")}>
        {fmtTime(item.start)}
      </time>
      <Rail dashed />
      <div className="min-w-0">
        <div
          className={cx(
            "-mx-2 grid gap-x-3 rounded-md px-2 py-1 transition-colors duration-150 hover:bg-hover hover:duration-0",
            clash ? "grid-cols-[20px_minmax(0,1fr)_auto] max-md:-mr-3" : "grid-cols-[20px_minmax(0,1fr)]",
          )}
        >
          <span className="flex h-5 items-center justify-center">
            <StatusCircle
              status={done ? "done" : (t?.status ?? "todo")}
              title={item.title}
              priority={t?.priority}
              onToggle={t && !done ? () => onComplete(t) : undefined}
            />
          </span>
          <button type="button" onClick={onOpen} className="min-w-0 rounded-sm text-left focus-ring">
            <span
              className={cx(
                "block truncate text-body transition-colors duration-150",
                done ? "text-fg-3 line-through" : faded ? "text-fg-3" : "text-fg",
              )}
            >
              {item.title}
            </span>
            <span className="block truncate text-meta text-fg-3 tabular">{when(item, running)}</span>
            {clash && (
              <span className="line-clamp-2 text-meta text-warn">
                Overlaps {clash.title}, <span className="tabular">{fmtRange(clash.start, clash.end)}</span>
              </span>
            )}
          </button>
          {clash && (
            <span className="-my-0.5 self-start max-md:-my-2.5">
              <Menu label={`${item.title} actions`} placement="bottom-end" trigger={<IconButton icon={Ellipsis} label="More actions" size="sm" />}>
                <MenuItem icon={CalendarClock} data-ask="" disabled={offline} hint={offline ? OFFLINE_HINT : undefined} onSelect={onReplan}>
                  Re-plan from now
                </MenuItem>
                <MenuItem icon={PenLine} onSelect={onOpen}>
                  Edit
                </MenuItem>
              </Menu>
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

function BlockRow({ item, className, faded, running }: RowProps<"block"> & { faded: boolean; running: boolean }) {
  return (
    <li className={className}>
      <time className={cx(TIME, "pt-1.5")}>{fmtTime(item.start)}</time>
      <Rail dashed />
      <div className="grid h-7 min-w-0 grid-cols-[20px_minmax(0,1fr)] items-center gap-x-3">
        <span className="flex justify-center">
          <AreaDot area={item.area} className={cx(faded && "opacity-40")} />
        </span>
        <span className="truncate text-ui text-fg-3">
          {item.title}
          {running && <span className="tabular">, until {fmtTime(item.end)}</span>}
        </span>
      </div>
    </li>
  );
}

function FreeRow({ item, className, onOpen }: RowProps<"free"> & { onOpen: (el: HTMLElement) => void }) {
  return (
    <li className={className}>
      <time className={cx(TIME, "pt-1.5 max-md:pt-3.5")}>{fmtTime(item.start)}</time>
      <Rail dashed />
      <div className="min-w-0">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={(e) => onOpen(e.currentTarget)}
          className="-mx-2 grid h-7 w-[calc(100%+16px)] grid-cols-[20px_minmax(0,1fr)] items-center gap-x-3 rounded-md px-2 text-left transition-colors duration-150 hover:bg-hover hover:duration-0 focus-ring-inset max-md:h-11"
        >
          <span />
          <span className="truncate text-ui font-medium text-fg-3">
            Free, <span className="tabular">{fmtDuration(item.minutes)}</span>
          </span>
        </button>
      </div>
    </li>
  );
}

function EndRow({ at: endAt, className }: { at: Date; className: string }) {
  return (
    <li className={className}>
      <time className={cx(TIME, "pt-1.5")}>{fmtTime(endAt)}</time>
      <span />
      <div className="grid h-7 grid-cols-[20px_minmax(0,1fr)] items-center gap-x-3">
        <span />
        <span className="text-ui text-fg-3">Workday ends</span>
      </div>
    </li>
  );
}

