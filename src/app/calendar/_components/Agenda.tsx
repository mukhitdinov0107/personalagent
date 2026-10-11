"use client";

import { useRef } from "react";
import { Flag } from "lucide-react";
import { Icon, KindGlyph, StatusCircle } from "@/components/ui/glyphs";
import { cx, focusRing } from "@/components/ui/utils";
import { areaBar } from "@/lib/area";
import { fmtDuration, fmtRange, fmtTime } from "@/lib/format";
import type { CalendarEvent, Task } from "@/lib/types";
import { WEEKDAYS, addDays, fromIso, isoDay, provisionalRange, shortDay, type CalendarModel, type GridItem, type LaneItem } from "./model";

/*
 * The phone calendar (docs/DESIGN.md §5.3 mobile): a week strip to swipe between weeks, then the
 * agenda, a list that starts at the chosen day with sticky day headers, 52px rows and a 56px time
 * column. Empty days collapse to one muted line.
 */

export function WeekStrip({
  week,
  selected,
  today,
  busy,
  onPick,
  onWeek,
}: {
  /** Monday, YYYY-MM-DD. */
  week: string;
  selected: string;
  today: string | null;
  busy: ReadonlySet<string>;
  onPick: (day: string) => void;
  onWeek: (by: number) => void;
}) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const days = Array.from({ length: 7 }, (_, i) => isoDay(addDays(fromIso(week), i)));
  return (
    <div
      role="group"
      aria-label="Week"
      className="grid touch-pan-y grid-cols-7"
      onPointerDown={(e) => {
        if (e.pointerType === "touch") start.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={(e) => {
        const s = start.current;
        start.current = null;
        if (!s) return;
        const dx = e.clientX - s.x;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(e.clientY - s.y) * 1.5) onWeek(dx < 0 ? 1 : -1);
      }}
      onPointerCancel={() => (start.current = null)}
    >
      {days.map((day) => {
        const d = fromIso(day);
        const isToday = day === today;
        const isSelected = day === selected;
        return (
          <button
            key={day}
            type="button"
            data-touch=""
            onClick={() => onPick(day)}
            aria-pressed={isSelected}
            aria-current={isToday ? "date" : undefined}
            className={cx("flex h-14 flex-col items-center justify-center gap-0.5 rounded-md", focusRing)}
          >
            {/* Named "Monday, October 5" by its own text, so the visible date is part of the name. */}
            <span aria-hidden className="text-caption text-fg-3">
              {WEEKDAYS[d.getDay()].slice(0, 1)}
            </span>
            <span className="sr-only">
              {d.toLocaleDateString("en-US", { weekday: "long" })}, {d.toLocaleDateString("en-US", { month: "long" })}{" "}
            </span>
            <span
              className={cx(
                "grid size-8 place-items-center rounded-full text-ui font-medium tabular",
                isToday ? "bg-accent text-on-accent" : isSelected ? "bg-selected text-fg" : today && day < today ? "text-fg-3" : "text-fg",
                isSelected && isToday && "font-semibold",
              )}
            >
              {d.getDate()}
            </span>
            <span aria-hidden className={cx("size-0.75 rounded-full", busy.has(day) ? "bg-fg-3" : "bg-transparent")} />
          </button>
        );
      })}
    </div>
  );
}

type Row =
  | { key: string; at: number; time: string; kind: "item"; item: GridItem }
  | { key: string; at: number; time: string; kind: "lane"; item: LaneItem };

export type AgendaProps = {
  days: readonly string[];
  today: string | null;
  model: CalendarModel | null;
  now: Date | null;
  /** Where the day headers stick (px): under the page's sticky sub-bar. */
  stickyTop?: number;
  onEvent: (event: CalendarEvent, el: HTMLElement) => void;
  onTask: (task: Task) => void;
  onComplete: (task: Task) => void;
  onLane: (item: LaneItem, el: HTMLElement) => void;
};

/** Day by day from the chosen day: what is due (deadlines, all-day), the tasks planned for it, then timed items in order. */
export function Agenda({ days, today, model, now, stickyTop = 0, onEvent, onTask, onComplete, onLane }: AgendaProps) {
  if (!model)
    return (
      <div aria-hidden className="flex flex-col gap-2 pt-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-13 rounded-sm bg-sunk" />
        ))}
      </div>
    );
  return (
    <div className="flex flex-col">
      {days.map((day) => {
        const rows: Row[] = [
          ...[...(model.lane.get(day) ?? []), ...(model.doOn.get(day) ?? [])].map((item): Row => ({ key: item.key, at: -1, time: "", kind: "lane", item })),
          ...(model.grid.get(day) ?? [])
            .map((item): Row => {
              const startsToday = isoDay(item.start) === day;
              return { key: item.key, at: startsToday ? item.start.getTime() : fromIso(day).getTime(), time: startsToday ? fmtTime(item.start) : "", kind: "item", item };
            })
            .sort((a, b) => a.at - b.at),
        ];
        const label = day === today ? `Today, ${shortDay(day)}` : day === (today && isoDay(addDays(fromIso(today), 1))) ? `Tomorrow, ${shortDay(day)}` : shortDay(day);
        if (!rows.length)
          return (
            <div key={day} className="flex h-11 items-center gap-3 text-ui text-fg-3">
              <span className="font-medium">{label}</span>
              <span>Nothing planned</span>
            </div>
          );
        return (
          <section key={day} aria-label={label}>
            {/* Measured as the pane's group header, so a row that focus scrolls to lands below it (2.4.11). */}
            <h2 data-group-header="" className="sticky z-5 flex h-11 items-center bg-surface text-ui font-semibold text-fg-2" style={{ top: stickyTop }}>
              {label}
            </h2>
            <ul className="flex flex-col pb-2">
              {rows.map((row) => (
                <li key={row.key} className="grid min-h-13 grid-cols-[56px_minmax(0,1fr)] items-start py-1.5">
                  <span className="pt-0.5 text-ui text-fg-2 tabular">{row.time}</span>
                  {row.kind === "lane" ? (
                    <LaneRow item={row.item} onLane={onLane} onComplete={onComplete} today={today} />
                  ) : (
                    <ItemRow item={row.item} now={now} onEvent={onEvent} onTask={onTask} onComplete={onComplete} />
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function ItemRow({
  item,
  now,
  onEvent,
  onTask,
  onComplete,
}: {
  item: GridItem;
  now: Date | null;
  onEvent: AgendaProps["onEvent"];
  onTask: AgendaProps["onTask"];
  onComplete: AgendaProps["onComplete"];
}) {
  // Past rows recede by their bar and --fg-3 titles, never by opacity on the text (4.5:1 holds).
  const past = now !== null && item.end.getTime() <= now.getTime();
  const range = fmtRange(item.start, item.end);
  if (item.type === "event") {
    const meta = [range, item.event.location].filter(Boolean).join(", ");
    return (
      <button
        type="button"
        onClick={(e) => onEvent(item.event, e.currentTarget)}
        className={cx("grid min-h-10 grid-cols-[20px_minmax(0,1fr)] items-start gap-x-3 rounded-sm text-left", focusRing)}
      >
        <span aria-hidden className={cx("mx-auto mt-0.5 w-0.75 self-stretch rounded-xs", areaBar(item.area), past && "opacity-55")} />
        <span className="min-w-0">
          <span className={cx("block text-touch font-medium", past ? "text-fg-3" : "text-fg")}>{item.title}</span>
          <span className="block truncate text-meta text-fg-3 tabular">{meta}</span>
        </span>
      </button>
    );
  }
  const task = item.task;
  return (
    <div className="relative grid min-h-10 grid-cols-[20px_minmax(0,1fr)] items-start gap-x-3">
      {task ? (
        <StatusCircle status={task.status} title={task.title} priority={task.priority} onToggle={() => onComplete(task)} className="z-1 mt-px" />
      ) : (
        <span aria-hidden className={cx("mx-auto mt-0.75 size-4 rounded-sm border border-dashed", past ? "border-line" : "border-line-strong")} />
      )}
      <span className="min-w-0">
        {task ? (
          <button
            type="button"
            onClick={() => onTask(task)}
            className={cx(
              "block w-full text-left text-touch before:absolute before:inset-0 before:rounded-sm",
              focusRing,
              past || task.status === "done" ? "text-fg-3" : "text-fg",
              task.status === "done" && "line-through",
            )}
          >
            {item.title}
          </button>
        ) : (
          <span className={cx("block text-touch", past ? "text-fg-3" : "text-fg-2")}>{item.title}</span>
        )}
        <span className="block text-meta text-fg-3 tabular">
          {item.type === "plan" ? `Planned ${range}` : fmtDuration(task?.estimate_min ?? 30)}
        </span>
      </span>
    </div>
  );
}

function LaneRow({
  item,
  today,
  onLane,
  onComplete,
}: {
  item: LaneItem;
  today: string | null;
  onLane: AgendaProps["onLane"];
  onComplete: AgendaProps["onComplete"];
}) {
  // Glyph, title and the time beside the row share the title's first line.
  const row = cx("grid min-h-10 w-full grid-cols-[20px_minmax(0,1fr)] items-start gap-x-3 rounded-sm text-left", focusRing);
  if (item.type === "scheduled")
    return (
      <div className="relative grid min-h-10 grid-cols-[20px_minmax(0,1fr)] items-start gap-x-3">
        <StatusCircle status={item.task.status} title={item.title} priority={item.task.priority} onToggle={() => onComplete(item.task)} className="z-1 mt-px" />
        <button
          type="button"
          onClick={(e) => onLane(item, e.currentTarget)}
          className={cx("text-left text-touch text-fg before:absolute before:inset-0 before:rounded-sm", focusRing)}
        >
          {item.title}
        </button>
      </div>
    );
  if (item.type === "allday")
    return (
      <button type="button" onClick={(e) => onLane(item, e.currentTarget)} className={row}>
        <span aria-hidden className={cx("mx-auto mt-0.5 w-0.75 self-stretch rounded-xs", areaBar(item.area))} />
        <span className="min-w-0">
          <span className="block text-touch font-medium text-fg">{item.title}</span>
          <span className="block text-meta text-fg-3">All day</span>
        </span>
      </button>
    );
  if (item.type === "deadline")
    return (
      <button type="button" onClick={(e) => onLane(item, e.currentTarget)} className={row}>
        <Icon icon={Flag} size={14} className={cx("mx-auto mt-1", item.overdue ? "text-bad" : "text-fg-3")} />
        <span className={cx("min-w-0 text-touch", item.overdue ? "text-bad" : "text-fg")}>{item.title}</span>
      </button>
    );
  const a = item.assessment;
  const settled = a.status !== "upcoming" || a.grade !== null;
  // A provisional date (§5.4 date windows) reads as its range instead of a time: "Oct 19–23, not confirmed".
  const range = provisionalRange(a);
  return (
    <button type="button" onClick={(e) => onLane(item, e.currentTarget)} className={row}>
      <KindGlyph kind={a.kind} className="mx-auto mt-1.5" />
      <span className="min-w-0">
        <span className={cx("block text-touch", settled ? "text-fg-3" : "text-fg", a.kind === "exam" && !settled && "font-semibold")}>{a.title}</span>
        <span className="block text-meta text-fg-3">
          {[
            a.course ?? "No course",
            a.weight ? `${a.weight}%` : null,
            range ? `${range}, not confirmed` : today && a.due_at && a.due_at.length > 10 && !a.due_at.endsWith("23:59") ? fmtTime(a.due_at.slice(11, 16)) : null,
          ]
            .filter(Boolean)
            .join(", ")}
        </span>
      </span>
    </button>
  );
}

