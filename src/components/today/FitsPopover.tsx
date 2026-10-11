"use client";

import { CalendarClock, ChevronRight, Play } from "lucide-react";
import { AskButton } from "@/components/assistant/AskButton";
import type { AnyTask } from "@/components/task/options";
import { Icon } from "@/components/ui/glyphs";
import { Kbd } from "@/components/ui/Kbd";
import { Popover } from "@/components/ui/Popover";
import { cx, hoverFill } from "@/components/ui/utils";
import { fmtDuration, fmtRange, fmtTime } from "@/lib/format";
import { useShortcut } from "@/lib/keys";
import { isoDate, parseDate } from "@/lib/time";
import type { Anchor, Placement } from "@/lib/ui/position";
import { useTodayActions } from "./actions";

/*
 * FitsPopover (docs/DESIGN.md §4.18): "what fits in this window?" Opened by W, a click on the
 * fit strip, or a click on a free-window row. Up to three ranked open tasks whose estimate fits;
 * in the current window a row starts focus at once (F starts the first), in a later one it opens.
 * Each row names its verb where a tap can reach it: "Start" or "Open" in words on phones.
 */

/** A free window: local "YYYY-MM-DDTHH:MM" times (snapshot.freeWindow, or a spine row's gap). */
export type FitsWindow = { start: string; end: string };

type FitTask = AnyTask & { blocked?: boolean; shelved?: boolean };

const MAX_ROWS = 3;

/**
 * Ranked open tasks with an estimate that fits `minutes`, best first. Unestimated tasks are left
 * out, and with `now`, so are tasks moved to a later day (Not today): they wait for that day.
 * Tasks of an archived or done project (shelved) never fit: that work was stopped.
 */
export function tasksThatFit<T extends FitTask>(tasks: readonly T[], minutes: number, now?: Date): T[] {
  const today = now ? isoDate(now) : null;
  return tasks
    .filter(
      (t) =>
        (t.status === "todo" || t.status === "in_progress") &&
        !t.blocked &&
        !t.shelved &&
        t.estimate_min != null &&
        t.estimate_min <= minutes &&
        !(today && t.scheduled_for && t.scheduled_for.slice(0, 10) > today),
    )
    .slice(0, MAX_ROWS);
}

export type FitsContentProps = {
  window: FitsWindow;
  /** Ranked open tasks (snapshot.topTasks). */
  tasks: readonly FitTask[];
  now: Date;
  /** Called after an action, to close the popover. */
  onDone?: () => void;
  /** Binds F to Start while shown (the popover's keyboard scope). */
  keys?: boolean;
};

/** The popover's content: header, up to three rows, the empty line and "Plan this window". */
export function FitsContent({ window, tasks, now, onDone, keys = false }: FitsContentProps) {
  const actions = useTodayActions();
  const start = parseDate(window.start) ?? now;
  const end = parseDate(window.end) ?? now;
  const current = start <= now;
  // From the current minute, as the Now block's fit counts (fit.ts floors the clock): both say "17 min".
  const from = current ? new Date(Math.floor(now.getTime() / 60_000) * 60_000) : start;
  const minutes = Math.max(0, Math.floor((end.getTime() - from.getTime()) / 60_000));
  const rows = tasksThatFit(tasks, minutes, now);
  const range = fmtRange(from, end);

  const sessionFor = (t: AnyTask) => Math.max(5, Math.min(t.estimate_min ?? minutes, minutes - 2));
  const begin = (t: AnyTask) => {
    onDone?.();
    actions.startFocus(t, sessionFor(t));
  };

  // F starts the row that has focus, else the first one. The popover owns the keyboard while open.
  useShortcut(
    "dialog",
    "f",
    () => {
      const focused = document.activeElement?.closest<HTMLElement>("[data-fits-row]");
      const t = rows.find((r) => String(r.id) === focused?.dataset.fitsRow) ?? rows[0];
      if (t) begin(t);
    },
    { label: "Start focus", enabled: keys && current && rows.length > 0 },
  );

  return (
    <div className="flex flex-col">
      <p className="text-ui font-medium text-fg">
        <span className="tabular">{fmtDuration(minutes, "sentence")}</span> free, <span className="tabular">{range}</span>
      </p>
      {!current && <p className="mt-0.5 text-meta text-fg-3">Starts at {fmtTime(start)}</p>}
      {rows.length ? (
        <ul className="-mx-2 mt-2 flex flex-col">
          {rows.map((t) => {
            const session = sessionFor(t);
            return (
              <li key={t.id}>
                {/* The whole row is the action: titles are what they choose by, so they get the width. */}
                <button
                  type="button"
                  data-fits-row={t.id}
                  aria-label={
                    current
                      ? `Start ${t.title} for ${fmtDuration(session, "sentence")}`
                      : `Open ${t.title}, ${fmtDuration(t.estimate_min, "sentence")}`
                  }
                  onClick={() => {
                    if (current) begin(t);
                    else {
                      onDone?.();
                      actions.openTask(t.id);
                    }
                  }}
                  className={cx(
                    "group grid min-h-10 w-full grid-cols-[minmax(0,1fr)_auto_16px] items-start gap-x-3 rounded-md px-2 py-2.5 text-left",
                    "max-md:min-h-12 max-md:grid-cols-[minmax(0,1fr)_auto_auto] max-md:py-3.5",
                    "transition-colors duration-150 hover:duration-0 focus-ring-inset",
                    hoverFill,
                  )}
                >
                  <span className="line-clamp-2 text-body text-fg max-md:text-touch">{t.title}</span>
                  <span className="text-meta leading-5 text-fg-3 tabular max-md:leading-5.5">{fmtDuration(t.estimate_min)}</span>
                  {/* The verb is never hidden from touch (law 7, §4.7): a phone names it in words, a coarse
                      pointer at tablet width always shows the glyph, a mouse reveals it on hover. */}
                  <Icon
                    icon={current ? Play : ChevronRight}
                    className="mt-0.5 text-fg-3 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100 max-md:hidden"
                  />
                  <span className="text-ui leading-5.5 text-fg-2 md:hidden">{current ? "Start" : "Open"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-2 text-ui text-fg-3">Nothing on your list fits in {fmtDuration(minutes, "sentence")}.</p>
      )}
      <div className="-mx-1 mt-2 flex items-center gap-3 border-t border-line pt-2">
        <AskButton
          variant="ghost"
          size="sm"
          icon={CalendarClock}
          onClick={() => {
            onDone?.();
            actions.ask({ label: "Plan this window", message: `Plan ${range} today`, mode: "plan" });
          }}
        >
          Plan this window
        </AskButton>
        {current && rows.length > 0 && (
          <p className="ml-auto flex items-center gap-1.5 pr-1 text-meta text-fg-3 max-md:hidden">
            <Kbd combo="f" aria-hidden />
            {rows.length > 1 ? "starts the first" : "starts it"}
          </p>
        )}
      </div>
    </div>
  );
}

export type FitsPopoverProps = Omit<FitsContentProps, "onDone" | "keys"> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The strip or the free-window row it opened from. */
  anchor: Anchor;
  placement?: Placement;
};

/** 320px, beside the strip or the free-window row. */
export function FitsPopover({ open, onOpenChange, anchor, placement = "bottom-start", ...content }: FitsPopoverProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange} anchor={anchor} label="What fits" width={320} placement={placement}>
      <FitsContent {...content} keys={open} onDone={() => onOpenChange(false)} />
    </Popover>
  );
}

