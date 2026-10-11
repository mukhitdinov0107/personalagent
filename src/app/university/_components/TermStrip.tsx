"use client";

import { useLayoutEffect, useState, type RefObject } from "react";
import { KindGlyph } from "@/components/ui/glyphs";
import { Popover } from "@/components/ui/Popover";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx, focusRing, hoverFill } from "@/components/ui/utils";
import { formatDay, monthDay, pluralize } from "@/lib/format";
import type { Assessment, Course } from "@/lib/types";
import { courseLabel, dueWindowText } from "./data";

/*
 * The term at a glance (docs/DESIGN.md §5.4): 56px, months across, every dated graded item as its
 * KindGlyph sized by weight (6 to 12px) in --fg-2, and a 1px accent line for today. Undated items
 * wait at the end ("Final exam TBA"). Hidden on phones.
 *
 * Each glyph is a 24px target (WCAG 2.5.8). Glyphs whose centres sit closer than that share one
 * target ("2 items, Oct 16–17") that lists them in a popover, so no target covers another.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = 86_400_000;
/** A target's size, and the closest two glyph centres can sit before they share one. */
const TARGET_PX = 24;

const dayOf = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** "Oct 16", "Oct 16–17", "Oct 30 – Nov 2" (spaced en dash across months). */
function dayRange(a: Date, b: Date): string {
  if (a.getTime() === b.getTime()) return monthDay(a);
  return a.getMonth() === b.getMonth() ? `${monthDay(a)}–${b.getDate()}` : `${monthDay(a)} – ${monthDay(b)}`;
}

/** An element's width in px (pass the setter as its ref), measured before paint and kept current. */
function useWidth(): [(el: HTMLElement | null) => void, number] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    // The observer reports the first size between layout and paint, so nothing flashes.
    const ro = new ResizeObserver(() => setWidth(el.offsetWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width];
}

type Mark = { a: Assessment; x: number; label: string; size: number; settled: boolean };

export function TermStrip({
  assessments,
  courses,
  now,
  onOpen,
  className,
}: {
  assessments: readonly Assessment[];
  courses: readonly Course[];
  now: Date;
  onOpen: (a: Assessment) => void;
  className?: string;
}) {
  const [stripRef, width] = useWidth();
  const [listing, setListing] = useState<{ marks: Mark[]; anchor: RefObject<Element | null> } | null>(null);
  const dated = assessments.filter((a) => a.due_at).sort((a, b) => a.due_at!.localeCompare(b.due_at!));
  if (dated.length < 2) return null;
  const first = dayOf(dated[0].due_at!);
  const last = dayOf(dated[dated.length - 1].due_at!);
  const start = new Date(first.getFullYear(), first.getMonth(), 1).getTime();
  const end = new Date(last.getFullYear(), last.getMonth() + 1, 1).getTime();
  const at = (t: number) => ((t - start) / (end - start)) * 100;
  const months: { label: string; x: number }[] = [];
  for (let d = new Date(start); d.getTime() < end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1))
    months.push({ label: MONTHS[d.getMonth()], x: at(d.getTime()) });
  const todayX = now.getTime() >= start && now.getTime() < end ? at(now.getTime()) : null;
  const undated = assessments.filter((a) => !a.due_at && a.status === "upcoming" && a.grade === null);
  const course = (a: Assessment) => courses.find((c) => c.id === a.course_id);

  const marks: Mark[] = dated.map((a) => {
    const c = course(a);
    return {
      a,
      x: at(dayOf(a.due_at!).getTime() + DAY / 2),
      label: `${c ? `${courseLabel(c)} ` : ""}${a.title}, ${dueWindowText(a) ? `${dueWindowText(a)}, not confirmed` : formatDay(a.due_at!, now)}${a.weight ? `, ${a.weight}%` : ""}`,
      size: 6 + 6 * Math.min(1, (a.weight ?? 0) / 40),
      settled: a.status !== "upcoming" || a.grade !== null,
    };
  });
  // Runs of glyphs closer than a target apart, measured in px once the strip's width is known.
  const clusters: Mark[][] = [];
  for (const m of marks) {
    const run = clusters.at(-1);
    const prev = run?.at(-1);
    if (run && prev && width > 0 && ((m.x - prev.x) / 100) * width < TARGET_PX) run.push(m);
    else clusters.push([m]);
  }

  const glyph = (m: Mark) => (
    <span aria-hidden className="grid place-items-center" style={{ transform: `scale(${m.size / 10})` }}>
      {/* Past and graded items recede to --fg-3, still 3:1 against the surface. */}
      <KindGlyph kind={m.a.kind} className={m.settled ? "text-fg-3" : undefined} />
    </span>
  );

  return (
    <div className={cx("flex h-14 items-stretch gap-6", className)}>
      <div ref={stripRef} role="group" aria-label="Term" className="relative min-w-0 flex-1">
        {months.map((m) => (
          <span key={m.label + m.x} aria-hidden className="absolute top-0 text-caption text-fg-3" style={{ left: `${m.x}%` }}>
            {m.label}
          </span>
        ))}
        {/* The axis, its month ticks and today's line are fills: forced colors keep their own colors (§4.15). */}
        <span aria-hidden className="absolute inset-x-0 top-8.5 h-px bg-line forced-color-adjust-none" />
        {months.slice(1).map((m) => (
          <span
            key={`t${m.x}`}
            aria-hidden
            className="absolute top-7 h-3.5 w-px bg-line forced-color-adjust-none"
            style={{ left: `${m.x}%` }}
          />
        ))}
        {todayX !== null && (
          <span
            aria-hidden
            className="absolute inset-y-0 w-px bg-accent forced-color-adjust-none"
            style={{ left: `${todayX}%` }}
            title="Today"
          />
        )}
        {clusters.map((run) => {
          if (run.length === 1) {
            const m = run[0];
            return (
              <Tooltip key={m.a.id} label={m.label}>
                <button
                  type="button"
                  aria-label={m.label}
                  onClick={() => onOpen(m.a)}
                  className={cx("absolute top-8.5 grid size-6 -translate-1/2 place-items-center rounded-sm", focusRing)}
                  style={{ left: `${m.x}%` }}
                >
                  {glyph(m)}
                </button>
              </Tooltip>
            );
          }
          // Several glyphs keep their true places; one target spans them and lists them.
          const a = run[0];
          const z = run[run.length - 1];
          const summary = `${pluralize(run.length, "item")}, ${dayRange(dayOf(a.a.due_at!), dayOf(z.a.due_at!))}`;
          return (
            <span key={`c${a.a.id}`}>
              {run.map((m) => (
                <span
                  key={m.a.id}
                  aria-hidden
                  className="pointer-events-none absolute top-8.5 grid size-6 -translate-1/2 place-items-center"
                  style={{ left: `${m.x}%` }}
                >
                  {glyph(m)}
                </span>
              ))}
              <Tooltip label={summary}>
                <button
                  type="button"
                  aria-label={summary}
                  aria-haspopup="dialog"
                  aria-expanded={listing?.marks[0].a.id === a.a.id}
                  onClick={(e) => {
                    const el = e.currentTarget;
                    setListing((l) => (l?.marks[0].a.id === a.a.id ? null : { marks: run, anchor: { current: el } }));
                  }}
                  className={cx("absolute top-8.5 h-6 -translate-y-1/2 rounded-sm", focusRing)}
                  style={{ left: `calc(${a.x}% - ${TARGET_PX / 2}px)`, width: `calc(${z.x - a.x}% + ${TARGET_PX}px)` }}
                />
              </Tooltip>
            </span>
          );
        })}
      </div>
      {undated.length > 0 && (
        <p className="w-28 shrink-0 pt-6.5 text-meta text-fg-3">
          {undated.length === 1 ? `${undated[0].title} TBA` : `${undated.length} items TBA`}
        </p>
      )}
      {listing && (
        <Popover open onOpenChange={(open) => !open && setListing(null)} anchor={listing.anchor} label="Items due close together" width={280}>
          <ul className="flex flex-col gap-0.5">
            {listing.marks.map((m) => (
              <li key={m.a.id}>
                <button
                  type="button"
                  onClick={() => {
                    setListing(null);
                    onOpen(m.a);
                  }}
                  className={cx("grid min-h-8 w-full grid-cols-[12px_minmax(0,1fr)] items-center gap-2 rounded-sm px-1.5 text-left text-ui text-fg-2 hover:text-fg", hoverFill, focusRing)}
                >
                  <KindGlyph kind={m.a.kind} className={m.settled ? "text-fg-3" : undefined} />
                  <span className="truncate">{m.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      )}
    </div>
  );
}

