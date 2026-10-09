"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { Tooltip } from "./Tooltip";
import { cx, focusRing } from "./utils";

export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export type HeatCell = {
  /** YYYY-MM-DD, local. */
  date: string;
  /** 0 is a missed day (outlined), 1 to 4 climb the neutral ink ramp. */
  level: HeatLevel;
  /** Spoken and shown on hover: "Tue Oct 6, done", "Fri Oct 2, Upper body, 55 min". */
  label: string;
  /** Days after today keep their slot as a faint --line outline (never a button), their initial in --fg-4. */
  future?: boolean;
};

export type HeatGridProps = {
  cells: HeatCell[];
  /** Names the grid ("Gym, last 12 weeks"). */
  label: string;
  /**
   * "row": one line of days with initials above (habits).
   * "weeks": Monday-first columns of seven, initials down the left (Fitness, 12 weeks).
   */
  layout?: "row" | "weeks";
  /** sm 10px, md 14px (Fitness), lg 28px (habits on touch). */
  size?: "sm" | "md" | "lg";
  /** YYYY-MM-DD of today, which gets a 1px --fg outline. */
  today?: string;
  /** Makes each cell a button, for backfilling. */
  onCellClick?: (cell: HeatCell) => void;
  /** The buttons toggle a day on and off (a habit): each says whether it is on with aria-pressed. */
  toggle?: boolean;
  /**
   * Weeks only: the grid fills its container's width (the Fitness grid on a phone). The week
   * columns share it and every cell is a square as wide as its column; `size` is then ignored.
   */
  fill?: boolean;
  className?: string;
};

const SIZE = { sm: "size-2.5", md: "size-3.5", lg: "size-7" } as const;
const ROW = { sm: "h-2.5", md: "h-3.5", lg: "h-7" } as const;
const COLUMN = { sm: "w-2.5", md: "w-3.5", lg: "w-7" } as const;
const LEVEL: Record<HeatLevel, string> = {
  0: "inset-ring-1 inset-ring-edge",
  1: "bg-heat-1",
  2: "bg-heat-2",
  3: "bg-heat-3",
  4: "bg-heat-4",
};
const INITIALS = ["S", "M", "T", "W", "T", "F", "S"];

const weekday = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
};

/**
 * Frequency on the one neutral ramp (§4.15): 3px gaps, missed days outlined, today ringed. With
 * onCellClick the days are buttons in one tab stop (roving tabindex): today's, or the one last
 * focused. In a row ← and → move a day; in weeks ← and → move a week and ↑ and ↓ a day; Home and
 * End go to the first and last day.
 */
export function HeatGrid({
  cells,
  label,
  layout = "row",
  size = "sm",
  today,
  onCellClick,
  toggle = false,
  fill = false,
  className,
}: HeatGridProps) {
  const lead = layout === "weeks" && cells.length ? (weekday(cells[0].date) + 6) % 7 : 0;
  const filled = fill && layout === "weeks";
  const groupRef = useRef<HTMLDivElement>(null);

  // The one tab stop: the last focused day while it is still shown, else today, else the latest day.
  const days = cells.filter((c) => !c.future);
  const [focused, setFocused] = useState<string | null>(null);
  const stop =
    (focused && days.some((c) => c.date === focused) ? focused : null) ??
    (today && days.some((c) => c.date === today) ? today : (days.at(-1)?.date ?? null));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!onCellClick) return;
    const at = days.findIndex((c) => c.date === (e.target as HTMLElement).dataset?.heatDate);
    if (at < 0) return;
    const week = layout === "weeks" ? 7 : 1;
    const moves: Record<string, number> = {
      ArrowLeft: at - week,
      ArrowRight: at + week,
      ...(layout === "weeks" ? { ArrowUp: at - 1, ArrowDown: at + 1 } : {}),
      Home: 0,
      End: days.length - 1,
    };
    if (!(e.key in moves)) return;
    e.preventDefault();
    const next = days[Math.max(0, Math.min(days.length - 1, moves[e.key]))];
    groupRef.current?.querySelector<HTMLElement>(`[data-heat-date="${next.date}"]`)?.focus();
  };

  const cell = (c: HeatCell) => {
    // forced-color-adjust-none: a contrast theme would repaint every fill to Canvas and drop the
    // inset rings, erasing the data; the cells keep their own colors.
    const look = cx(
      "block shrink-0 rounded-xs forced-color-adjust-none",
      filled ? "aspect-square w-full" : SIZE[size],
      c.future ? "inset-ring-1 inset-ring-line" : LEVEL[c.level],
      c.date === today && "outline-1 outline-offset-1 outline-fg",
    );
    if (c.future) return <span key={c.date} aria-hidden className={look} />;
    if (!onCellClick) {
      return (
        <Tooltip key={c.date} label={c.label}>
          <span role="img" aria-label={c.label} className={look} />
        </Tooltip>
      );
    }
    return (
      <Tooltip key={c.date} label={c.label}>
        <button
          type="button"
          data-heat-date={c.date}
          tabIndex={c.date === stop ? 0 : -1}
          aria-label={c.label}
          aria-pressed={toggle ? c.level > 0 : undefined}
          onFocus={() => setFocused(c.date)}
          onClick={() => onCellClick(c)}
          className={cx(look, "relative hover:inset-ring-fg-3 before:absolute before:-inset-0.5", focusRing)}
        />
      </Tooltip>
    );
  };

  if (layout === "row") {
    return (
      <div
        ref={groupRef}
        role="group"
        aria-label={label}
        onKeyDown={onKeyDown}
        className={cx("inline-flex", size === "lg" ? "gap-1.5" : "gap-0.75", className)}
      >
        {cells.map((c) => (
          <span key={c.date} className={cx("flex flex-col items-center gap-1", COLUMN[size])}>
            <span aria-hidden className={cx("text-caption", c.future ? "text-fg-4" : "text-fg-3")}>
              {INITIALS[weekday(c.date)]}
            </span>
            {cell(c)}
          </span>
        ))}
      </div>
    );
  }

  const initials = [1, 2, 3, 4, 5, 6, 0].map((d, i) => (
    <span key={`initial-${i}`} aria-hidden className={cx("flex items-center text-caption leading-none text-fg-3", !filled && ROW[size])}>
      {filled || size !== "sm" || (i % 2 === 0 && i < 6) ? INITIALS[d] : ""}
    </span>
  ));
  const leading = Array.from({ length: lead }, (_, i) => <span key={`lead-${i}`} aria-hidden className={filled ? "w-full" : SIZE[size]} />);

  if (filled) {
    // One grid: the initials column, then a 1fr column per week; the rows take the squares' height.
    const weeks = Math.max(1, Math.ceil((lead + cells.length) / 7));
    return (
      <div
        ref={groupRef}
        role="group"
        aria-label={label}
        onKeyDown={onKeyDown}
        style={{ gridTemplateColumns: `auto repeat(${weeks}, minmax(0, 1fr))` }}
        className={cx("grid w-full grid-flow-col grid-rows-7 gap-0.75", className)}
      >
        {initials}
        {leading}
        {cells.map(cell)}
      </div>
    );
  }

  // Weeks: initials for every row at md and up; Mon, Wed and Fri at sm, where rows are 10px.
  return (
    <div ref={groupRef} role="group" aria-label={label} onKeyDown={onKeyDown} className={cx("inline-flex gap-1.5", className)}>
      <span aria-hidden className="grid grid-rows-7 gap-0.75">
        {initials}
      </span>
      <span className="grid grid-flow-col grid-rows-7 gap-0.75">
        {leading}
        {cells.map(cell)}
      </span>
    </div>
  );
}
