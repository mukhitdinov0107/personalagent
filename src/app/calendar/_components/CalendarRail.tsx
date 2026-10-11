"use client";

import { Flag } from "lucide-react";
import { MiniMonth } from "@/components/ui/DateInput";
import { Icon, KindGlyph } from "@/components/ui/glyphs";
import { ErrorRow, Skeleton } from "@/components/ui/States";
import { cx, focusRing } from "@/components/ui/utils";
import { shortDay } from "@/lib/format";
import type { Assessment, Course, Task } from "@/lib/types";
import { fromIso, isHardDeadline, isoDay, provisionalRange } from "./model";
import { CalendarsList, type CalendarsListProps } from "./Sources";

/*
 * The 240px in-pane rail (docs/DESIGN.md §5.3), shown from 64rem of page width: a 1280 window,
 * but not beside a pushed Inspector at 1440 (CalendarView owns the query). A month to jump around
 * in, the hard dates coming up (§6: "Coming up", as on Today) that the grid beside it does not
 * already show, and the calendars with their toggles. Every heading, date and swatch starts on
 * the rail's one left edge; rows reach 6px past it only for their hover fill.
 */

export type DueSoonItem =
  | { type: "task"; key: string; due: string; title: string; task: Task }
  | { type: "assessment"; key: string; due: string; title: string; assessment: Assessment; course: Pick<Course, "id" | "code" | "name"> | null };

const OPEN = new Set(["todo", "in_progress"]);
const DUE_SOON = 5;
/** Assessments worth this much always make the list: a midterm never loses its slot to a task. */
const HEAVY = 20;

/** A date-only deadline counts as due at the end of its day, after anything timed that day. */
const sortKey = (due: string) => (due.length > 10 ? due : `${due}T23:59`);

/** Days, both ends included ("YYYY-MM-DD"). */
export type DayRange = { from: string; to: string };

/**
 * The next hard dates, from today to `horizon`: open task deadlines and upcoming assessments.
 * Overdue deadlines stay out (they are red in the Due lane and in Today's Overdue group), and so
 * do the days in `skip`: the days the grid beside the list shows, whose Due lane already draws
 * them (law 5). After the cut to five, every assessment weighing 20% or more still makes it, in
 * place of the latest tasks.
 */
export function dueSoon(
  tasks: readonly Task[],
  assessments: readonly Assessment[],
  courses: readonly Pick<Course, "id" | "code" | "name">[],
  today: string,
  horizon: string,
  skip?: DayRange | null,
): DueSoonItem[] {
  const items: DueSoonItem[] = [];
  const inRange = (due: string) => {
    const day = due.slice(0, 10);
    return day >= today && day <= horizon && !(skip && day >= skip.from && day <= skip.to);
  };
  // A prep step's deadline is the day it is planned for, not a hard date (model isHardDeadline).
  const dueOf = new Map(assessments.map((a) => [a.id, a.due_at]));
  for (const t of tasks)
    if (t.deadline && OPEN.has(t.status) && inRange(t.deadline) && isHardDeadline(t, (id) => dueOf.get(id)))
      items.push({ type: "task", key: `t${t.id}`, due: t.deadline, title: t.title, task: t });
  for (const a of assessments)
    if (a.due_at && a.status === "upcoming" && a.grade === null && inRange(a.due_at))
      items.push({ type: "assessment", key: `a${a.id}`, due: a.due_at, title: a.title, assessment: a, course: courses.find((c) => c.id === a.course_id) ?? null });
  const sorted = items.sort((a, b) => sortKey(a.due).localeCompare(sortKey(b.due)));
  const kept = sorted.slice(0, DUE_SOON);
  for (const heavy of sorted.slice(DUE_SOON)) {
    if (heavy.type !== "assessment" || (heavy.assessment.weight ?? 0) < HEAVY) continue;
    const lastTask = kept.findLastIndex((i) => i.type === "task");
    if (lastTask < 0) break;
    kept.splice(lastTask, 1);
    kept.push(heavy);
  }
  return kept.sort((a, b) => sortKey(a.due).localeCompare(sortKey(b.due)));
}

/**
 * A hard date's day: "Today" and "Tomorrow" in words, "Sat 10" beyond, toned as DueLabel is
 * (today --bad, within two days --warn). Overdue items never reach this list.
 */
function comingDay(due: string, now: Date): { text: string; tone: string } {
  const days = Math.round((fromIso(due).getTime() - fromIso(isoDay(now)).getTime()) / 86_400_000);
  const text = days === 0 ? "Today" : days === 1 ? "Tomorrow" : shortDay(due);
  return { text, tone: days === 0 ? "text-bad" : days <= 2 ? "text-warn" : "text-fg-3" };
}

export type DueSoonProps = {
  /** Null while the deadlines load, or when they failed (`error`). */
  items: DueSoonItem[] | null;
  /** Why the tasks or the assessments didn't load: the list can't be told, so it says so. */
  error?: string | null;
  onRetry?: () => void;
  /** The empty line: "Nothing else in the next two weeks." when the grid holds the rest. */
  empty?: string;
  now: Date | null;
  onOpen: (item: DueSoonItem) => void;
  className?: string;
};

export function DueSoon({ items, error, onRetry, empty = "Nothing in the next two weeks.", now, onOpen, className }: DueSoonProps) {
  return (
    <section aria-labelledby="coming-up-heading" className={className}>
      <h2 id="coming-up-heading" className="flex h-7 items-center text-meta font-medium text-fg-3">
        Coming up
      </h2>
      {!items ? (
        error ? (
          <ErrorRow message="Couldn't load deadlines." detail={error} onRetry={onRetry} />
        ) : (
          <div aria-hidden className="flex flex-col gap-2 py-1">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-4 w-full" />
            ))}
          </div>
        )
      ) : items.length === 0 ? (
        <p className="text-ui text-fg-3">{empty}</p>
      ) : (
        <ul className="-mx-1.5 flex flex-col">
          {items.map((item) => {
            const due = now ? comingDay(item.due, now) : null;
            const a = item.type === "assessment" ? item.assessment : null;
            // The weight carries the emphasis, as on Today: 600 from 20% up.
            const heavy = (a?.weight ?? 0) >= 20;
            // A provisional date (§5.4 date windows): its day has a dashed outline, as on the Due
            // lane (dashed means proposed, law 9), and the range shows on hover and to a screen reader.
            const range = a ? provisionalRange(a) : null;
            const unconfirmed = range ? `${item.title}, ${range}, not confirmed` : undefined;
            return (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => onOpen(item)}
                  className={cx(
                    "grid h-7 w-full grid-cols-[56px_12px_minmax(0,1fr)_auto] items-center gap-2 rounded-md px-1.5 text-left text-ui transition-colors duration-150 hover:bg-hover hover:duration-0 max-md:h-11",
                    focusRing,
                  )}
                >
                  <span
                    title={unconfirmed}
                    className={cx(
                      "text-meta tabular",
                      due ? due.tone : "text-fg-3",
                      range && "relative justify-self-start before:pointer-events-none before:absolute before:-inset-x-1 before:-inset-y-0.5 before:rounded-xs before:border before:border-dashed before:border-line-strong",
                    )}
                  >
                    {due?.text ?? ""}
                  </span>
                  {a ? <KindGlyph kind={a.kind} className="mx-auto" /> : <Icon icon={Flag} size={12} className="text-fg-3" />}
                  <span className="truncate text-fg-2" title={unconfirmed}>
                    {item.title}
                    {range && <span className="sr-only">, {range}, not confirmed</span>}
                  </span>
                  <span className={cx("text-meta tabular", heavy ? "font-semibold text-fg" : "text-fg-3")}>{a?.weight ? `${a.weight}%` : ""}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export type CalendarRailProps = CalendarsListProps & {
  /** The day to mark in the month: the viewed day in day view, nothing in week view. */
  selected: string | null;
  /** The month the grid shows, so the mini month follows paging. */
  month: string;
  /** The viewed week's Monday in week view, banded in the mini month. */
  week?: string | null;
  onPick: (day: string) => void;
  /** Coming up: its items, load error, Retry and empty line. */
  due: Omit<DueSoonProps, "now" | "onOpen" | "className">;
  onOpenDue: (item: DueSoonItem) => void;
};

export function CalendarRail({ selected, month, week, onPick, due, onOpenDue, className, ...list }: CalendarRailProps) {
  return (
    <aside aria-label="Calendar tools" className={cx("flex w-60 shrink-0 flex-col gap-6", className)}>
      {list.now ? (
        <div className="-mx-1.5">
          <MiniMonth month={month || undefined} week={week} value={selected} accentToday onChange={onPick} />
        </div>
      ) : (
        <Skeleton className="h-50 w-49" />
      )}
      <DueSoon {...due} now={list.now} onOpen={onOpenDue} />
      <CalendarsList {...list} />
    </aside>
  );
}

/** The rail at its final size before the page knows the date (the route's loading frame). */
export function CalendarRailFrame({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cx("flex w-60 shrink-0 flex-col gap-6", className)}>
      <Skeleton className="h-50 w-49" />
      <div>
        <p className="flex h-7 items-center text-meta font-medium text-fg-3">Coming up</p>
        <div className="flex flex-col gap-2 py-1">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-4 w-full" />
          ))}
        </div>
      </div>
      <div>
        <p className="flex h-7 items-center text-meta font-medium text-fg-3">Calendars</p>
        <div className="flex flex-col gap-2 py-1">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-4 w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}

