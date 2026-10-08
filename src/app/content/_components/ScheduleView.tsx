"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { usePanel } from "@/components/shell/Inspector";
import { Button, IconButton } from "@/components/ui/Button";
import { StagePie } from "@/components/ui/glyphs";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { cx, focusRing } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import { formatDay } from "@/lib/format";
import type { ContentItem } from "@/lib/types";
import { localDay, platformLabel, riskOf, stageLabel } from "./content";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Monday-first weeks covering the month, as YYYY-MM-DD days. */
function monthGrid(year: number, month: number): string[][] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7));
  const weeks: string[][] = [];
  for (let d = new Date(start); weeks.length < 6;) {
    const week: string[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(localDay(d));
      d.setDate(d.getDate() + 1);
    }
    weeks.push(week);
    if (d.getMonth() !== month) break;
  }
  return weeks;
}

/** Schedule (§5.9): a month by publish date, each piece with its stage. Undated pieces sit below. */
export function ScheduleView({ items }: { items: ContentItem[] }) {
  const now = useNow(60_000);
  const panel = usePanel();
  const [offset, setOffset] = useState(0);
  const base = now ?? new Date(0);
  const view = new Date(base.getFullYear(), base.getMonth() + offset, 1);
  const year = view.getFullYear();
  const month = view.getMonth();
  const prefix = `${year}-${String(month + 1).padStart(2, "0")}`;
  const today = now ? localDay(now) : null;
  const byDay = new Map<string, ContentItem[]>();
  for (const i of items)
    if (i.publish_date) byDay.set(i.publish_date.slice(0, 10), [...(byDay.get(i.publish_date.slice(0, 10)) ?? []), i]);
  const undated = items.filter((i) => !i.publish_date && i.status !== "published");
  const thisMonth = [...byDay.entries()].filter(([d]) => d.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b));

  const piece = (i: ContentItem, compact: boolean) => {
    const risk = riskOf(i, now);
    return (
      <button
        key={i.id}
        type="button"
        onClick={() => panel.open("content", i.id)}
        title={`${i.title}, ${stageLabel[i.status]}`}
        className={cx(
          "flex w-full min-w-0 items-center gap-1.5 rounded-sm text-left hover:bg-hover",
          compact ? "h-6 px-1 text-meta" : "min-h-11 px-0 text-touch",
          risk === "bad" ? "text-bad" : risk === "warn" ? "text-warn" : "text-fg",
          focusRing,
        )}
      >
        <StagePie stage={i.status} labelled />
        <span className="truncate">{i.title}</span>
      </button>
    );
  };

  return (
    <>
      {/* Paged like the Calendar: a secondary jump back that stays enabled, then the chevrons. */}
      <div className="mb-4 flex items-center gap-2">
        <h2 className="min-w-0 flex-1 text-heading text-fg tabular">
          {MONTHS[month]} {year}
        </h2>
        <span className="flex items-center gap-1">
          <Button size="sm" onClick={() => setOffset(0)}>
            This month
          </Button>
          <IconButton icon={ChevronLeft} label="Previous month" onClick={() => setOffset((o) => o - 1)} />
          <IconButton icon={ChevronRight} label="Next month" onClick={() => setOffset((o) => o + 1)} />
        </span>
      </div>

      {/* Desktop: the month grid. */}
      <div className="max-md:hidden">
        <div aria-hidden className="grid grid-cols-7 border-b border-line">
          {WEEKDAYS.map((d) => (
            <span key={d} className="flex h-7 items-center px-2.5 text-caption text-fg-3">
              {d}
            </span>
          ))}
        </div>
        {monthGrid(year, month).map((week) => (
          <div key={week[0]} className="grid grid-cols-7 border-b border-line">
            {week.map((day, i) => {
              const inMonth = day.startsWith(prefix);
              const list = byDay.get(day) ?? [];
              return (
                <div
                  key={day}
                  className={cx(
                    "flex min-h-24 min-w-0 flex-col gap-0.5 p-1.5",
                    i > 0 && "border-l border-line",
                    i >= 5 && "bg-weekend",
                  )}
                >
                  {/* The number sits under its weekday (both 10px in); today is a neutral disc. */}
                  <span
                    className={cx(
                      "text-meta tabular",
                      day === today
                        ? "-my-1 inline-flex size-6 items-center justify-center self-start rounded-full bg-selected font-semibold text-fg"
                        : cx("px-1", inMonth ? "text-fg" : "text-fg-3"),
                    )}
                  >
                    <span className="sr-only">{formatDay(day, now)}</span>
                    <span aria-hidden>{Number(day.slice(8))}</span>
                  </span>
                  {list.map((it) => piece(it, true))}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {/* Phone: the month as an agenda. */}
      <div className="md:hidden">
        {thisMonth.length === 0 ? (
          <p className="text-ui text-fg-3">Nothing publishes this month.</p>
        ) : (
          thisMonth.map(([day, list]) => (
            <section key={day} aria-label={formatDay(day, now)} className="mb-4">
              <h3 className={cx("text-meta font-medium tabular", day === today ? "text-fg" : "text-fg-3")}>
                {formatDay(day, now)}
              </h3>
              {list.map((it) => piece(it, false))}
            </section>
          ))
        )}
      </div>

      {undated.length > 0 && (
        <section aria-labelledby="undated" className="mt-10">
          <SectionHeader id="undated" title="No publish date" count={undated.length} />
          <ul className="flex flex-col gap-0.5">
            {undated.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  onClick={() => panel.open("content", i.id)}
                  className={cx(
                    "-mx-2 grid h-9 w-[calc(100%+16px)] grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-2 rounded-md px-2 text-left hover:bg-hover max-md:h-11",
                    focusRing,
                  )}
                >
                  <StagePie stage={i.status} labelled />
                  <span className="truncate text-body text-fg">{i.title}</span>
                  <span className="text-meta text-fg-3">{platformLabel(i.platform)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

