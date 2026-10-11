"use client";

import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type Ref } from "react";
import { Flag } from "lucide-react";
import { Icon, KindGlyph, StatusCircle } from "@/components/ui/glyphs";
import { Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { areaBar, areaFill, areaText, type Area } from "@/lib/area";
import { fmtDuration, fmtRange, fmtTime, longDate } from "@/lib/format";
import type { CalendarEvent, Task } from "@/lib/types";
import {
  DAY_MIN,
  WEEKDAYS,
  fromIso,
  layoutDay,
  minuteOf,
  monthName,
  provisionalRange,
  type CalendarModel,
  type GridItem,
  type LaneItem,
  type Placed,
} from "./model";

/*
 * The hour grid (docs/DESIGN.md §5.3): one column template for the day header, the Due lane (and
 * the Do on lane under it, when the range has tasks planned for a day) and the body, so nothing
 * drifts out of alignment. 24 hours, hour lines in --grid-hour, half hours
 * and day separators in --grid-half, weekend columns washed in --weekend. Today's now-line is the
 * calendar's accent: a 2px line and dot in today's column, a faint line across the other days, and
 * the live time in the gutter. Before the page knows what day it is (prerender, hydration) the
 * same frame draws with empty columns, so nothing moves when the week arrives.
 */

/** The Due lane holds at most two rows: two items, or one item and "+N more". The Do on lane too. */
export const LANE_ROWS = 2;
/** The two lanes over the grid: what is due on a day, and the tasks planned for it with no time. */
export type LaneKind = "lane" | "doOn";
// 24px chips (a full pointer target, WCAG 2.5.8) and the 2px gap between them.
const LANE_ROW_PX = 26;
const GUTTER = "w-13";
const COLS: Record<number, string> = {
  1: "grid-cols-[52px_minmax(0,1fr)]",
  7: "grid-cols-[52px_repeat(7,minmax(0,1fr))]",
};
const PLACEHOLDER_DAYS = 7;

// Literal class names, so Tailwind generates every area's ring and border.
const ONGOING: Record<Area, string> = {
  sea: "inset-ring-[1.5px] inset-ring-area-sea-bar",
  copper: "inset-ring-[1.5px] inset-ring-area-copper-bar",
  violet: "inset-ring-[1.5px] inset-ring-area-violet-bar",
  rose: "inset-ring-[1.5px] inset-ring-area-rose-bar",
  moss: "inset-ring-[1.5px] inset-ring-area-moss-bar",
  slate: "inset-ring-[1.5px] inset-ring-area-slate-bar",
};
const TASK_BORDER: Record<Area, string> = {
  sea: "border-area-sea-bar/45",
  copper: "border-area-copper-bar/45",
  violet: "border-area-violet-bar/45",
  rose: "border-area-rose-bar/45",
  moss: "border-area-moss-bar/45",
  slate: "border-area-slate-bar/45",
};

/*
 * Below 64px a block keeps only its title: no time line and no status circle (the whole block
 * still opens the task). Each block is a size container, so this follows the width it was actually
 * given; from 64px up the title truncates. Narrow, the title is NarrowTitle.
 */
const NARROW_HIDE = "@max-[64px]:hidden";
const LINE_PX = 16;

/** One word, or the rest of the title on the last line: never broken, an ellipsis when it is too wide. */
const WORD = "inline-block max-w-full truncate align-top [text-decoration-line:inherit]";

/**
 * A narrow block's title over the whole lines that fit: words wrap whole, a word wider than the
 * block ends in an ellipsis alone on its line ("Zamon…"), and when the title runs past the last
 * line, that line carries the rest and ends in one ("upper…"), so nothing splits between letters
 * or is cut mid-glyph. Below 36px not even a letter and its ellipsis read, so the block shows only
 * its fill and bar; the title stays in its name and tooltip. Hidden from 64px up.
 */
function NarrowTitle({ text, lines, className }: { text: string; lines: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const words = text.split(/\s+/).filter(Boolean);
  // `cut` is where the last line starts once the words have been laid out at this width (and for
  // this title and line count, `key`): null while they are measured (every word shown), -1 when
  // they all fit.
  const key = `${lines}|${text}`;
  const [fit, setFit] = useState<{ key: string; width: number; cut: number | null }>({ key, width: 0, cut: null });
  if (fit.key !== key) setFit({ key, width: fit.width, cut: null });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      setFit((f) => (f.width === width ? f : { ...f, width, cut: null }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !fit.width || fit.cut !== null || fit.key !== key) return;
    const line = [...el.children].map((w) => Math.round((w as HTMLElement).offsetTop / LINE_PX));
    const cut = (line.at(-1) ?? 0) < lines ? -1 : Math.max(0, line.findIndex((l) => l >= lines - 1));
    setFit({ ...fit, cut });
  }, [fit, key, lines]);

  const cut = fit.cut !== null && fit.cut >= 0 ? fit.cut : null;
  const shown = cut === null ? words : words.slice(0, cut);
  return (
    <span
      ref={ref}
      className={cx(
        "relative block min-w-0 flex-1 overflow-hidden [text-decoration-line:inherit] @min-[64px]:hidden @max-[36px]:text-transparent",
        className,
      )}
      style={{ maxHeight: lines * LINE_PX }}
    >
      {shown.map((word, i) => (
        <Fragment key={i}>
          {i > 0 && " "}
          <span className={WORD}>{word}</span>
        </Fragment>
      ))}
      {cut !== null && (
        <>
          {cut > 0 && " "}
          <span className={WORD}>{words.slice(cut).join(" ")}</span>
        </>
      )}
    </span>
  );
}

export type Draft = { day: string; start: number; end: number; title: string; allDay: boolean };

/** The draft's key in a day's layout: it takes a lane like any event, so nothing hides under it. */
const DRAFT_KEY = "draft";

export type TimeGridProps = {
  /** The days shown. Empty draws the week's frame with no days in it (the date isn't known yet). */
  days: readonly string[];
  today: string | null;
  now: Date | null;
  /** Null while the week loads: the grid draws empty, at its final size. */
  model: CalendarModel | null;
  hourPx: number;
  /** Where the sticky head sticks: under the header bar on desktop, under the phone's sub-bar (px). */
  stickyTop: "top-12" | number;
  /** Hide the weekday header (the phone's week strip names the day). */
  hideDayHeader?: boolean;
  draft: Draft | null;
  draftRef?: Ref<HTMLDivElement>;
  onSlot: (day: string, minute: number) => void;
  onEvent: (event: CalendarEvent, el: HTMLElement) => void;
  onTask: (task: Task) => void;
  onComplete: (task: Task) => void;
  onLane: (item: LaneItem, el: HTMLElement) => void;
  onMore: (day: string, el: HTMLElement, lane: LaneKind) => void;
  onDay?: (day: string) => void;
  bodyRef?: Ref<HTMLDivElement>;
  /** One-line notices (a calendar that failed to sync), pinned above the day header. */
  banner?: ReactNode;
  className?: string;
};

export function TimeGrid(props: TimeGridProps) {
  const { days, today, now, model, hourPx, stickyTop, hideDayHeader, bodyRef, banner, className } = props;
  const stick = typeof stickyTop === "number" ? { className: "", style: { top: stickyTop } } : { className: stickyTop, style: undefined };
  const cols = COLS[days.length] ?? COLS[7];
  const todayShown = today !== null && days.includes(today);
  const nowMin = now ? minuteOf(now) : null;
  const nowY = todayShown && nowMin !== null ? (nowMin / 60) * hourPx : null;
  // A fixed height whenever anything is due in the range, so paging between weeks never moves the hours.
  const laneRows = model && days.some((d) => model.lane.get(d)?.length) ? LANE_ROWS : 1;
  // The Do on lane shows only for a range with tasks planned for a day and no time, one row tall
  // unless a day has more than one.
  const doOnCounts = model ? days.map((d) => model.doOn.get(d)?.length ?? 0) : [];
  const doOnShown = doOnCounts.some((n) => n > 0);
  const doOnRows = doOnCounts.some((n) => n > 1) ? LANE_ROWS : 1;
  const placeholders = days.length ? null : Array.from({ length: PLACEHOLDER_DAYS }, (_, i) => i);

  return (
    <div className={cx("relative", className)}>
      {/* The head sticks over the grid like a list's group header, and is measured as one, so a block
          that focus scrolls to lands below it rather than under it (WCAG 2.4.11). */}
      <div data-group-header="" className={cx("sticky z-5 bg-surface", stick.className)} style={stick.style}>
        {banner}
        {!hideDayHeader && (
          <div className={cx("grid h-10", cols)}>
            <div />
            {placeholders
              ? placeholders.map((i) => (
                  <div key={i} className="flex items-center justify-center">
                    <Skeleton className="h-4 w-12" />
                  </div>
                ))
              : days.map((day) => <DayHead key={day} day={day} today={today} single={days.length === 1} onDay={props.onDay} />)}
          </div>
        )}
        <div className={cx("grid", !doOnShown && "border-b border-line", cols)}>
          <div className="pt-1.5 pr-2 text-right text-meta text-fg-3">Due</div>
          {placeholders
            ? placeholders.map((i) => <div key={i} style={{ minHeight: LANE_ROWS * LANE_ROW_PX + 8 }} />)
            : days.map((day) => <LaneCell key={day} {...props} lane="lane" day={day} items={model?.lane.get(day) ?? []} rows={laneRows} />)}
        </div>
        {doOnShown && (
          <div className={cx("grid border-t border-b border-t-grid-half border-b-line", cols)}>
            <div className="pt-1.5 pr-2 text-right text-meta text-fg-3">Do on</div>
            {days.map((day) => (
              <LaneCell key={day} {...props} lane="doOn" day={day} items={model?.doOn.get(day) ?? []} rows={doOnRows} />
            ))}
          </div>
        )}
      </div>

      <div ref={bodyRef} data-grid-body="" className={cx("relative grid", cols)} style={{ height: 24 * hourPx }}>
        <Backdrop weekends={placeholders ? [5, 6] : days.flatMap((day, i) => (isWeekend(day) && days.length > 1 ? [i] : []))} count={placeholders?.length ?? days.length} hourPx={hourPx} />
        <div className={cx("relative", GUTTER)} aria-hidden>
          {Array.from({ length: 23 }, (_, i) => i + 1).map((h) =>
            nowY !== null && Math.abs(h * hourPx - nowY) < 16 ? null : (
              <span
                key={h}
                className="absolute right-2 -translate-y-1/2 text-caption text-fg-3 tabular"
                style={{ top: h * hourPx }}
              >
                {String(h).padStart(2, "0")}
              </span>
            ),
          )}
          {nowY !== null && now && (
            <span
              className="absolute right-2 z-2 -translate-y-1/2 bg-surface text-caption font-semibold text-accent tabular"
              style={{ top: nowY }}
            >
              {fmtTime(now)}
            </span>
          )}
        </div>
        {placeholders
          ? placeholders.map((i) => <div key={i} aria-hidden className="border-l border-grid-half" />)
          : days.map((day) => <DayColumn key={day} {...props} day={day} nowY={nowY} isToday={day === today} />)}
      </div>
    </div>
  );
}

const isWeekend = (day: string) => {
  const dow = fromIso(day).getDay();
  return dow === 0 || dow === 6;
};

/** Weekend wash, half-hour and hour lines, behind the day columns. */
function Backdrop({ weekends, count, hourPx }: { weekends: number[]; count: number; hourPx: number }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 left-13">
      <div className="absolute inset-0 flex">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className={cx("flex-1", weekends.includes(i) && "bg-weekend")} />
        ))}
      </div>
      {Array.from({ length: 24 }, (_, h) => (
        <div key={h}>
          {h > 0 && <div className="absolute inset-x-0 h-px bg-grid-hour" style={{ top: h * hourPx }} />}
          <div className="absolute inset-x-0 h-px bg-grid-half" style={{ top: h * hourPx + hourPx / 2 }} />
        </div>
      ))}
    </div>
  );
}

/**
 * "Thu 8" over a week column, a button that opens that day. Day view's one column reads
 * "Thursday 8" in the same two treatments, from the blocks' text edge; the month is in the page
 * title, and there is no other day to open, so it is plain text.
 */
function DayHead({ day, today, single, onDay }: { day: string; today: string | null; single: boolean; onDay?: (day: string) => void }) {
  const d = fromIso(day);
  const isToday = day === today;
  const past = today !== null && day < today;
  const weekday = single ? d.toLocaleDateString("en-US", { weekday: "long" }) : WEEKDAYS[d.getDay()];
  // The name starts with the visible label ("Mon 5"), so a voice command naming it finds it.
  const name = `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${monthName(d)}${isToday ? ", today" : ""}. Show this day`;
  const tone = isToday ? "bg-accent text-on-accent" : past ? "text-fg-3" : "text-fg";
  // The space between the parts makes the visible text read "Mon 5" (flex drops it from layout).
  const label = (
    <>
      <span className="text-meta text-fg-3">{weekday}</span>{" "}
      {single && <span className="sr-only">{monthName(d)} </span>}
      <span className={cx("grid h-5.5 min-w-5.5 place-items-center rounded-full px-1 text-ui font-semibold tabular", tone)}>{d.getDate()}</span>
    </>
  );
  return (
    <div className={cx("flex items-center", single ? "justify-start pl-1" : "justify-center")}>
      {onDay && !single ? (
        <button
          type="button"
          onClick={() => onDay(day)}
          aria-label={name}
          aria-current={isToday ? "date" : undefined}
          className="flex h-8 items-center gap-1.5 rounded-md px-2 transition-colors duration-150 hover:bg-hover hover:duration-0 focus-ring"
        >
          {label}
        </button>
      ) : (
        <span className="flex items-center gap-1.5 px-2" aria-current={isToday ? "date" : undefined}>
          {label}
        </span>
      )}
    </div>
  );
}

// ---------- Due lane ----------

/** A lane's name for a day: "Due Monday, October 12", "Do on Monday, October 12". */
export const laneName = (lane: LaneKind, name: string) => `${lane === "lane" ? "Due" : "Do on"} ${name}`;

function LaneCell({
  lane,
  day,
  items,
  rows,
  today,
  onLane,
  onMore,
  onComplete,
}: TimeGridProps & { lane: LaneKind; day: string; items: LaneItem[]; rows: number }) {
  // Two rows at most: both items when there are two, else the first and "+N more".
  const shown = items.length > LANE_ROWS ? items.slice(0, LANE_ROWS - 1) : items;
  const extra = items.length - shown.length;
  const name = longDate(fromIso(day));
  // A group per day, so a screen reader names the day of every chip in it (1.3.1).
  return (
    <div
      role={items.length ? "group" : undefined}
      aria-label={items.length ? laneName(lane, name) : undefined}
      className="flex min-w-0 flex-col gap-0.5 px-0.5 py-1"
      style={{ minHeight: rows * LANE_ROW_PX + 8 }}
      data-lane-day={day}
      data-lane={lane}
    >
      {shown.map((item) => (
        <LaneChip key={item.key} item={item} today={today} onLane={onLane} onComplete={onComplete} />
      ))}
      {extra > 0 && (
        <button
          type="button"
          onClick={(e) => onMore(day, e.currentTarget, lane)}
          aria-label={`${extra} more ${lane === "lane" ? "due" : "to do on"} ${name}`}
          className="flex h-6 shrink-0 items-center rounded-sm px-1.5 text-left text-meta text-fg-3 transition-colors duration-150 hover:bg-hover hover:text-fg-2 hover:duration-0 focus-ring"
        >
          +{extra} more
        </button>
      )}
    </div>
  );
}

/** The 12px slot every lane glyph sits in, so titles in a column start at one x. */
function GlyphSlot({ children }: { children: ReactNode }) {
  return <span className="grid w-3 shrink-0 place-items-center">{children}</span>;
}

/** One lane entry: an all-day event, a deadline or an assessment (Due), or a date-only scheduled task (Do on). */
export function LaneChip({
  item,
  today,
  onLane,
  onComplete,
}: {
  item: LaneItem;
  today: string | null;
  onLane: (item: LaneItem, el: HTMLElement) => void;
  onComplete: (task: Task) => void;
}) {
  // Each chip is a size container: in a narrow day column the weight steps aside so the title
  // reads, and the whole title (with the weight) shows on hover.
  const base = cx(
    "@container flex h-6 min-w-0 shrink-0 items-center gap-1.5 rounded-sm px-1.5 text-left text-meta focus-ring",
    "transition-colors duration-150 hover:duration-0",
  );
  const title = <span className="min-w-0 truncate">{item.title}</span>;
  if (item.type === "allday")
    return (
      <button
        type="button"
        title={item.title}
        onClick={(e) => onLane(item, e.currentTarget)}
        className={cx(base, "font-medium", areaFill(item.area), areaText(item.area))}
      >
        <GlyphSlot>
          <span aria-hidden className={cx("h-3.5 w-0.75 rounded-xs", areaBar(item.area))} />
        </GlyphSlot>
        {title}
      </button>
    );
  if (item.type === "deadline")
    return (
      <button
        type="button"
        title={item.title}
        onClick={(e) => onLane(item, e.currentTarget)}
        aria-label={`Deadline: ${item.title}${item.overdue ? ", overdue" : ""}`}
        className={cx(base, "hover:bg-hover", item.overdue ? "text-bad" : "text-fg-2")}
      >
        <GlyphSlot>
          <Icon icon={Flag} size={12} className={item.overdue ? undefined : "text-fg-3"} />
        </GlyphSlot>
        {title}
      </button>
    );
  if (item.type === "assessment") {
    const a = item.assessment;
    const settled = a.status !== "upcoming" || a.grade !== null;
    // A date the syllabus gave only as a range sits on its provisional day (§5.4 date windows): the
    // chip says so in full on hover and to a screen reader, and in words where it has the room. At
    // any width (a week column is about 100px) it has a 1px dashed outline, as dashed means proposed
    // (law 9); a pseudo-element draws it, so the title keeps its x in the column.
    const range = provisionalRange(a);
    const provisional = range ? `, ${range}, not confirmed` : "";
    return (
      <button
        type="button"
        title={`${a.course ? `${a.course} ` : ""}${a.title}${a.weight ? `, ${a.weight}%` : ""}${provisional}`}
        onClick={(e) => onLane(item, e.currentTarget)}
        aria-label={`${a.course ? `${a.course} ` : ""}${a.kind} ${a.title}${a.weight ? `, ${a.weight}%` : ""}${provisional}`}
        className={cx(
          base,
          "hover:bg-hover",
          settled ? "text-fg-3" : "text-fg-2",
          range && "relative before:pointer-events-none before:absolute before:inset-0 before:rounded-sm before:border before:border-dashed before:border-line-strong",
        )}
      >
        <GlyphSlot>
          <KindGlyph kind={a.kind} />
        </GlyphSlot>
        <span className={cx("min-w-0 truncate", a.kind === "exam" && !settled && "font-semibold text-fg")}>{a.title}</span>
        {range ? (
          <>
            {" "}
            <span className="shrink-0 text-fg-3 @max-[240px]:hidden">not confirmed</span>
          </>
        ) : null}
        {a.weight ? (
          <>
            {" "}
            <span className="ml-auto shrink-0 pl-1 text-fg-3 tabular @max-[112px]:hidden">{a.weight}%</span>
          </>
        ) : null}
      </button>
    );
  }
  const past = today !== null && item.day < today;
  return (
    <div className={cx(base, "relative hover:bg-hover", past ? "text-fg-3" : "text-fg-2")}>
      <GlyphSlot>
        <StatusCircle status={item.task.status} title={item.title} priority={item.task.priority} size="sm" onToggle={() => onComplete(item.task)} className="z-1" />
      </GlyphSlot>
      <button
        type="button"
        title={item.title}
        onClick={(e) => onLane(item, e.currentTarget)}
        className="min-w-0 truncate rounded-sm text-left before:absolute before:inset-0 before:rounded-sm focus-ring"
      >
        {item.title}
      </button>
    </div>
  );
}

// ---------- Day column ----------

function DayColumn({
  day,
  days,
  nowY,
  isToday,
  model,
  hourPx,
  now,
  draft,
  draftRef,
  onSlot,
  onEvent,
  onTask,
  onComplete,
  onLane,
}: TimeGridProps & { day: string; nowY: number | null; isToday: boolean }) {
  const ownDraft = draft && draft.day === day && !draft.allDay ? draftItem(draft) : null;
  const items = [...(model?.grid.get(day) ?? []), ...(ownDraft ? [ownDraft] : [])];
  const placed = items.length ? layoutDay(items, day, Math.max(20, (18 / hourPx) * 60)) : [];
  const markers = model?.markers.get(day) ?? [];
  const y = (minute: number) => (minute / 60) * hourPx;
  const nowMs = now?.getTime() ?? null;
  // The column's own plane: what a stacked block and a marker label sit on.
  const plane = days.length > 1 && isWeekend(day) ? "weekend" : "surface";

  return (
    // A group per day, so a screen reader names the day of every block in it (1.3.1).
    <div
      role="group"
      aria-label={longDate(fromIso(day))}
      data-column={day}
      className="relative border-l border-grid-half"
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const minute = Math.floor(((e.clientY - rect.top) / hourPx) * 2) * 30;
        onSlot(day, Math.max(0, Math.min(DAY_MIN - 30, minute)));
      }}
    >
      {placed.map((p) =>
        p.item.key === DRAFT_KEY && draft ? (
          <DraftBlock key={DRAFT_KEY} p={p} draft={draft} hourPx={hourPx} />
        ) : (
          <Block key={`${p.item.key}-${day}`} p={p} plane={plane} hourPx={hourPx} nowMs={nowMs} onEvent={onEvent} onTask={onTask} onComplete={onComplete} />
        ),
      )}

      {markers.map((m) => (
        <div key={m.key} className="pointer-events-none absolute inset-x-0 z-4" style={{ top: y(m.minute) - 1 }}>
          <div className={cx("h-0.5 w-full", areaBar(m.area))} />
          <button
            type="button"
            title={provisionalRange(m.assessment) ? `${m.assessment.title}, ${fmtTime(m.minute)}, ${provisionalRange(m.assessment)}, not confirmed` : undefined}
            onClick={(e) => onLane({ type: "assessment", key: m.key, day, title: m.assessment.title, assessment: m.assessment }, e.currentTarget)}
            className={cx(
              "pointer-events-auto absolute -top-4.5 left-1 flex max-w-[calc(100%-8px)] items-center gap-1 rounded-sm px-1 text-meta text-fg-2 focus-ring",
              plane === "weekend" ? "bg-weekend" : "bg-surface",
            )}
          >
            <KindGlyph kind={m.assessment.kind} />
            <span className="truncate">
              {m.assessment.title}, {fmtTime(m.minute)}
              {provisionalRange(m.assessment) ? ", not confirmed" : ""}
            </span>
          </button>
        </div>
      ))}

      {/* The editor's anchor spans the whole day, so it opens beside the column, never over its events. */}
      {ownDraft && draft && (
        <div
          ref={draftRef}
          aria-hidden
          className="pointer-events-none absolute inset-x-0"
          style={{ top: y(draft.start) + 1, height: Math.max(18, y(draft.end - draft.start) - 2) }}
        />
      )}

      {/* The now-line runs under the blocks (z-0), so it never strikes through a title; its dot stays on top.
          Fills only: forced colors would repaint them to Canvas, so they keep their own color (§4.15). */}
      {nowY !== null &&
        (isToday ? (
          <>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 z-0 h-0.5 -translate-y-1/2 bg-accent forced-color-adjust-none"
              style={{ top: nowY }}
            />
            <span
              aria-hidden
              className="pointer-events-none absolute -left-1 z-4 size-2 -translate-y-1/2 rounded-full bg-accent forced-color-adjust-none"
              style={{ top: nowY }}
            />
          </>
        ) : (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 z-0 h-px bg-accent-faint forced-color-adjust-none"
            style={{ top: nowY }}
          />
        ))}
    </div>
  );
}

/** The draft as a grid item, laid out in the overlap lanes with the day's events. */
function draftItem(draft: Draft): GridItem {
  const d = fromIso(draft.day);
  const at = (minute: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minute);
  return { type: "plan", key: DRAFT_KEY, start: at(draft.start), end: at(draft.end), title: draft.title, area: "slate", task: null };
}

/** The slot a new event will take: dashed, in its own lane beside anything it overlaps. */
function DraftBlock({ p, draft, hourPx }: { p: Placed; draft: Draft; hourPx: number }) {
  const height = Math.max(18, ((p.bottom - p.top) / 60) * hourPx - 2);
  return (
    <div
      aria-hidden
      className="@container pointer-events-none absolute z-4 overflow-hidden rounded-sm border border-dashed border-edge bg-selected px-1.5 py-0.5 text-meta text-fg-2"
      style={{ top: (p.top / 60) * hourPx + 1, height, left: `calc(${p.left * 100}% + 1px)`, width: `calc(${p.width * 100}% - 4px)` }}
    >
      <span className="block truncate font-medium text-fg">{draft.title.trim() || "New event"}</span>
      {draft.end - draft.start > 30 && height >= 2 * LINE_PX + 4 && (
        <span className={cx("block truncate tabular", NARROW_HIDE)}>{fmtRange(draft.start, draft.end)}</span>
      )}
    </div>
  );
}

/** A stacked block sits on its column's plane, with a 1px edge in that plane where it covers another. */
const STACKED: Record<"surface" | "weekend", string> = {
  surface: "bg-surface ring-1 ring-surface",
  weekend: "bg-weekend ring-1 ring-weekend",
};

function Block({
  p,
  plane,
  hourPx,
  nowMs,
  onEvent,
  onTask,
  onComplete,
}: {
  p: Placed;
  plane: "surface" | "weekend";
  hourPx: number;
  nowMs: number | null;
  onEvent: TimeGridProps["onEvent"];
  onTask: TimeGridProps["onTask"];
  onComplete: TimeGridProps["onComplete"];
}) {
  const { item } = p;
  const minutes = p.bottom - p.top;
  const height = Math.max(18, (minutes / 60) * hourPx - 2);
  // The part that shows: all of it, or down to the 1px edge of a block stacked on it. Text lines
  // are fitted to this, so a covering block never slices one in half.
  const room = p.covered === null ? height : Math.max(LINE_PX + 2, Math.min(height, ((p.covered - p.top) / 60) * hourPx - 1));
  const oneLine = item.end.getTime() - item.start.getTime() <= 30 * 60_000 || room < 34;
  // 16px lines inside 2px padding: the title takes what the time line leaves, up to two lines.
  const titleLines = Math.max(1, Math.min(2, Math.floor((room - 4) / LINE_PX) - 1));
  // A narrow block's wrapped title shows only the lines that fit whole.
  const fit = Math.max(1, Math.floor((room - 2) / LINE_PX));
  const past = nowMs !== null && item.end.getTime() <= nowMs;
  const ongoing = nowMs !== null && item.start.getTime() <= nowMs && nowMs < item.end.getTime();
  const style: CSSProperties = {
    top: (p.top / 60) * hourPx + 1,
    height,
    left: `calc(${p.left * 100}% + 1px)`,
    width: `calc(${p.width * 100}% - 4px)`,
    // A stacked block covers the one it sits on; it stays under markers, the draft and the now-line.
    zIndex: 1 + Math.min(p.depth, 2),
  };
  const stacked = p.depth > 0 && STACKED[plane];
  const range = fmtRange(item.start, item.end);

  if (item.type === "event") {
    const e = item.event;
    // The time line, and the place on its own line, only when they fit whole above any cover.
    // Lines start 2px down; one fits when its bottom is inside the room.
    const when = oneLine || room >= (titleLines + 1) * LINE_PX + 2;
    const where = !oneLine && e.location && room >= (titleLines + 2) * LINE_PX + 2 ? e.location : null;
    // Past blocks recede by their fill and bar only; text keeps full contrast (fg-3 at least).
    const meta = past ? undefined : "opacity-80";
    return (
      <BlockShell
        as="button"
        style={style}
        data-event-id={e.id}
        aria-label={[item.title, range, e.location].filter(Boolean).join(", ")}
        onClick={(ev) => onEvent(e, ev.currentTarget)}
        className={stacked || undefined}
      >
        <span className="relative flex min-w-0 flex-1 rounded-sm" title={item.title}>
          <span aria-hidden className={cx("absolute inset-0 rounded-sm", areaFill(item.area), past && "opacity-55", ongoing && ONGOING[item.area])} />
          <span aria-hidden className={cx("relative my-0.5 ml-0.5 w-0.75 shrink-0 self-stretch rounded-xs", areaBar(item.area), past && "opacity-55")} />
          <span
            className={cx(
              "relative min-w-0 flex-1 self-start px-1.5 text-meta [overflow-wrap:normal] @max-[64px]:px-1",
              oneLine ? "flex items-center @max-[64px]:items-start @max-[64px]:pt-0.5" : "py-0.5",
              past ? "text-fg-3" : areaText(item.area),
            )}
            style={{ height: room }}
          >
            {oneLine ? (
              <>
                <span className={cx("block truncate", NARROW_HIDE)}>
                  <span className="font-medium">{item.title}</span>
                  <span className={cx("tabular", meta)}> {fmtTime(item.start)}</span>
                </span>
                <NarrowTitle text={item.title} lines={fit} className="font-medium" />
              </>
            ) : (
              <>
                <span className={cx("block overflow-hidden font-medium", titleLines > 1 ? "line-clamp-2" : "truncate", NARROW_HIDE)}>
                  {item.title}
                </span>
                <NarrowTitle text={item.title} lines={fit} className="font-medium" />
                {/* Spaces between the lines, so the text a voice command reads matches the name. */}
                {when && (
                  <>
                    {" "}
                    <span className={cx("block truncate tabular", meta, NARROW_HIDE)}>{range}</span>
                  </>
                )}
                {where && (
                  <>
                    {" "}
                    <span className={cx("block truncate", meta, NARROW_HIDE)}>{where}</span>
                  </>
                )}
              </>
            )}
          </span>
        </span>
      </BlockShell>
    );
  }

  // Plan blocks are dashed (proposed); scheduled tasks carry a 45% area border. Both open the task.
  // Past ones recede by a lighter border and --fg-3 text, never by opacity on the text.
  const task = item.task;
  const label = task ? `${item.title}, ${range}` : undefined;
  const when = !oneLine && room >= 2 * LINE_PX + 2;
  return (
    <BlockShell as="div" style={style} className={stacked || undefined}>
      <span
        title={item.title}
        className={cx(
          "flex min-w-0 flex-1 rounded-sm border px-1.5 text-meta [overflow-wrap:normal] @max-[64px]:px-1",
          item.type === "plan" ? cx("border-dashed", past ? "border-line" : "border-line-strong") : TASK_BORDER[item.area],
          past ? "text-fg-3" : "text-fg-2",
        )}
      >
        {/* The content fits the part that shows (room), inside the 1px border. */}
        <span className={cx("flex min-w-0 flex-1 gap-1.5 self-start", oneLine ? "items-center" : "items-start py-0.5")} style={{ height: room - 2 }}>
          {task && (
            <StatusCircle
              status={task.status}
              title={task.title}
              priority={task.priority}
              size="sm"
              onToggle={() => onComplete(task)}
              className={cx("relative z-1", !oneLine && "mt-0.5", NARROW_HIDE)}
            />
          )}
          <span className="min-w-0 flex-1">
            {task ? (
              <button
                type="button"
                aria-label={label}
                onClick={() => onTask(task)}
                className={cx(
                  "block w-full rounded-sm text-left before:absolute before:inset-0 before:rounded-sm focus-ring",
                  task.status === "done" && "text-fg-3 line-through",
                )}
              >
                <span className={cx("block truncate", NARROW_HIDE)}>{item.title}</span>
                <NarrowTitle text={item.title} lines={fit} />
              </button>
            ) : (
              <>
                <span className={cx("block truncate", NARROW_HIDE)}>{item.title}</span>
                <NarrowTitle text={item.title} lines={fit} />
              </>
            )}
            {when && (
              <span className={cx("block truncate text-fg-3 tabular", NARROW_HIDE)}>
                {item.type === "task" ? fmtDuration(task?.estimate_min ?? 30) : range}
              </span>
            )}
          </span>
          {oneLine && item.type === "task" && (
            <span className={cx("shrink-0 text-fg-3 tabular", NARROW_HIDE)}>{fmtDuration(task?.estimate_min ?? 30)}</span>
          )}
        </span>
      </span>
    </BlockShell>
  );
}

type ShellProps = {
  as: "button" | "div";
  style: CSSProperties;
  className?: string;
  children: ReactNode;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  "aria-label"?: string;
  "data-event-id"?: number;
};

/**
 * The positioned box every block shares; a button for events, a group for task blocks. It is a
 * size container, so its text can drop the time line when the block is narrow.
 */
function BlockShell({ as, className, children, ...rest }: ShellProps) {
  const cls = cx("@container absolute flex overflow-hidden rounded-sm text-left focus-ring", className);
  return as === "button" ? (
    <button {...rest} type="button" data-block="" className={cls}>
      {children}
    </button>
  ) : (
    <div style={rest.style} data-block="" className={cls}>
      {children}
    </div>
  );
}

