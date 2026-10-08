"use client";

import { useState, type ComponentPropsWithRef } from "react";
import { ChevronLeft, ChevronRight, PenLine, Plus } from "lucide-react";
import { Button, IconButton } from "@/components/ui/Button";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { GroupHeader, SectionHeader } from "@/components/ui/SectionHeader";
import { cx } from "@/components/ui/utils";
import type { NutritionLog } from "@/lib/types";
import { addDays, foodByDay, fromIso, mondayOf, shortDay, weekRange, type DayFood } from "./fitness";

/*
 * Nutrition (§5.10): one Mon–Sun week as a table with every day visible, stepping back through
 * earlier weeks. Each day is one column button: an empty day logs meals for that date, a day with
 * one log opens it, and a day with several opens a menu of its logs (each editable, so each can be
 * deleted) plus Log more. A water row appears once any day of the week has water.
 */

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CELL = "flex h-9 items-center justify-end border-b border-line pr-2 max-md:h-11 max-md:pr-1";
const n = (v: number | null, digits = 0) => (v === null ? null : v.toLocaleString("en-US", { maximumFractionDigits: digits }));

/** "600 kcal, 40 g protein": one log as a menu item. */
function logText(l: NutritionLog): string {
  const parts = [
    l.calories !== null && l.calories !== undefined && `${n(l.calories)} kcal`,
    l.protein !== null && l.protein !== undefined && `${n(l.protein)} g protein`,
    l.water_l !== null && l.water_l !== undefined && `${n(l.water_l, 1)} L water`,
  ].filter(Boolean);
  return parts.join(", ") || "No amounts";
}

export function Nutrition({
  logs,
  today,
  onLog,
  onEdit,
  className,
}: {
  logs: NutritionLog[];
  today: string;
  onLog: (date?: string) => void;
  onEdit: (log: NutritionLog) => void;
  className?: string;
}) {
  // 0 is this week; each step goes back seven days.
  const [back, setBack] = useState(0);
  const monday = addDays(mondayOf(today), -7 * back);
  const days = foodByDay(
    logs,
    Array.from({ length: 7 }, (_, i) => addDays(monday, i)),
  );
  const water = days.some((d) => d.water !== null);
  const rows: Row[] = [
    { key: "calories", label: "kcal", short: "kcal", digits: 0 },
    { key: "protein", label: "Protein, g", short: "g", digits: 0 },
    ...(water ? [{ key: "water" as const, label: "Water, L", short: "L", digits: 1 }] : []),
  ];
  const week = weekRange(monday);

  return (
    <section aria-labelledby="nutrition-title" className={cx("min-w-0", className)}>
      {/* On phones the Segmented above names the section, and Log ▾ in the header logs meals. */}
      <SectionHeader
        id="nutrition-title"
        title="Nutrition"
        className="max-md:sr-only"
        action={
          <Button variant="ghost" size="sm" onClick={() => onLog()} flush="end" className="max-md:hidden">
            Log meals
          </Button>
        }
      />
      <GroupHeader
        title={<span className="tabular">{back === 0 ? `This week, ${week}` : week}</span>}
        action={
          <span className="-mr-1.5 flex gap-0.5">
            <IconButton size="sm" icon={ChevronLeft} label="Previous week" onClick={() => setBack((b) => b + 1)} />
            <IconButton size="sm" icon={ChevronRight} label="Next week" disabled={back === 0} onClick={() => setBack((b) => Math.max(0, b - 1))} />
          </span>
        }
      />
      <div
        role="group"
        aria-label={`Nutrition, ${week}`}
        className="grid grid-cols-[minmax(64px,auto)_repeat(7,minmax(0,1fr))] text-ui tabular max-md:grid-cols-[32px_repeat(7,minmax(0,1fr))]"
      >
        <div aria-hidden className="flex flex-col text-meta font-medium text-fg-3">
          <span className="h-8 border-b border-line" />
          {rows.map((r) => (
            <span key={r.key} className="flex h-9 items-center border-b border-line max-md:h-11">
              <span className="max-md:hidden">{r.label}</span>
              <span className="md:hidden">{r.short}</span>
            </span>
          ))}
        </div>
        {days.map((d) => {
          const name = shortDay(d.date);
          const amounts = [
            d.calories !== null && `${n(d.calories)} kcal`,
            d.protein !== null && `${n(d.protein)} g protein`,
            d.water !== null && `${n(d.water, 1)} L water`,
          ].filter(Boolean);
          const label =
            d.logs.length === 0
              ? `${name}: nothing logged. Log meals`
              : `${name}: ${amounts.join(", ") || "no amounts"}. ${d.logs.length > 1 ? `Edit, ${d.logs.length} logs` : "Edit"}`;
          if (d.logs.length <= 1)
            return (
              <DayButton
                key={d.date}
                day={d}
                today={today}
                rows={rows}
                aria-label={label}
                onClick={() => (d.logs[0] ? onEdit(d.logs[0]) : onLog(d.date))}
              />
            );
          return (
            <Menu key={d.date} label={`${name} meals`} placement="bottom-end" trigger={<DayButton day={d} today={today} rows={rows} aria-label={label} />}>
              {[...d.logs].sort((x, y) => x.id - y.id).map((l) => (
                <MenuItem key={l.id} icon={PenLine} onSelect={() => onEdit(l)}>
                  {logText(l)}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem icon={Plus} onSelect={() => onLog(d.date)}>
                Log more
              </MenuItem>
            </Menu>
          );
        })}
      </div>
    </section>
  );
}

type Row = { key: keyof Pick<DayFood, "calories" | "protein" | "water">; label: string; short: string; digits: number };

/**
 * One day's column as a button: the weekday, then a cell per row. A future day with nothing logged
 * is disabled. As a Menu trigger it receives the menu's ref, ARIA state and handlers.
 */
function DayButton({ day: d, today, rows, ...props }: { day: DayFood; today: string; rows: Row[] } & ComponentPropsWithRef<"button">) {
  const future = d.date > today;
  return (
    <button
      type="button"
      disabled={future && d.logs.length === 0}
      {...props}
      className="flex min-w-0 flex-col text-right hover:bg-hover focus-ring-inset disabled:pointer-events-none aria-expanded:bg-hover"
    >
      <span className={cx("flex h-8 items-center justify-end border-b border-line pr-2 text-meta font-medium max-md:pr-1", d.date === today ? "text-fg" : "text-fg-3")}>
        {WEEKDAY[fromIso(d.date).getDay()]}
      </span>
      {rows.map((r) => {
        const v = n(d[r.key], r.digits);
        return (
          <span key={r.key} className={cx(CELL, v === null ? "text-fg-3" : "text-fg-2")}>
            {v ?? (future ? "" : "—")}
          </span>
        );
      })}
    </button>
  );
}
