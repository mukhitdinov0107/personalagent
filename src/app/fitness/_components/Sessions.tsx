"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { GroupHeader, SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState } from "@/components/ui/States";
import { cx, focusRing } from "@/components/ui/utils";
import { fmtDuration, pluralize } from "@/lib/format";
import type { Workout } from "@/lib/types";
import { INTENSITY_LABEL, addDays, exerciseItems, kindLabel, mondayOf, sessionName, shortDay, weekRange, weekStats } from "./fitness";

/*
 * Sessions (§5.10), grouped by Mon–Sun week with totals: an 88px date column, the title, kind and
 * intensity as separate quiet items, the exercises on one line, and the duration right-aligned.
 * Notes open on expand; the row opens the edit dialog.
 */

const RECENT_WEEKS = 4;

export function Sessions({
  workouts,
  today,
  onEdit,
  onLog,
  className,
}: {
  workouts: Workout[];
  today: string;
  onEdit: (w: Workout) => void;
  onLog: () => void;
  className?: string;
}) {
  const [older, setOlder] = useState(false);
  const sorted = [...workouts].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const cutoff = addDays(mondayOf(today), -7 * (RECENT_WEEKS - 1));
  const shown = older ? sorted : sorted.filter((w) => w.date >= cutoff);
  const hidden = sorted.length - shown.length;
  const weeks = new Map<string, Workout[]>();
  for (const w of shown) {
    const monday = mondayOf(w.date);
    weeks.set(monday, [...(weeks.get(monday) ?? []), w]);
  }

  return (
    <section aria-labelledby="sessions-title" className={cx("min-w-0", className)}>
      {/* On phones the Segmented above already names the section. mt-0.5 sets the h2 on the same
          line as Weight, whose title row holds a 28px Segmented. */}
      <SectionHeader id="sessions-title" title="Sessions" className="mt-0.5 max-md:sr-only" />
      {sorted.length === 0 ? (
        <EmptyState
          size="section"
          title="No sessions yet."
          action={
            <Button variant="ghost" size="sm" onClick={onLog}>
              Log workout
            </Button>
          }
        />
      ) : (
        <>
          {shown.length === 0 && <p className="text-ui text-fg-3">No sessions in the last {RECENT_WEEKS} weeks.</p>}
          {[...weeks.entries()].map(([monday, list]) => {
            const t = weekStats(list, monday);
            return (
              <div key={monday} className="mb-4">
                <GroupHeader
                  title={<span className="tabular">{weekRange(monday)}</span>}
                  action={
                    <span className="text-ui text-fg-3 tabular">
                      {pluralize(t.sessions, "session")}, {fmtDuration(t.minutes, "sentence")}
                    </span>
                  }
                />
                <ul aria-label={`Sessions, ${weekRange(monday)}`}>
                  {list.map((w) => (
                    <SessionRow key={w.id} workout={w} onEdit={() => onEdit(w)} />
                  ))}
                </ul>
              </div>
            );
          })}
          {hidden > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setOlder(true)} flush="start">
              Show older sessions
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function SessionRow({ workout: w, onEdit }: { workout: Workout; onEdit: () => void }) {
  const [notes, setNotes] = useState(false);
  const items = exerciseItems(w.exercises);
  return (
    <li onClick={onEdit} className="-mx-3 cursor-pointer rounded-md hover:bg-hover">
      <div className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-start gap-x-3 px-3 py-2 max-md:grid-cols-[minmax(0,1fr)_auto]">
        <span className="pt-px text-ui text-fg-2 tabular max-md:hidden">{shortDay(w.date)}</span>
        <div className="min-w-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
            className={cx("block max-w-full truncate rounded-sm text-left text-body font-medium text-fg max-md:text-touch", focusRing)}
          >
            {sessionName(w)}
          </button>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-meta text-fg-3">
            <span className="tabular md:hidden">{shortDay(w.date)}</span>
            <span>{kindLabel(w.kind)}</span>
            {w.intensity && <span>{INTENSITY_LABEL[w.intensity] ?? w.intensity}</span>}
            {w.notes && (
              <button
                type="button"
                aria-expanded={notes}
                onClick={(e) => {
                  e.stopPropagation();
                  setNotes((n) => !n);
                }}
                className={cx(
                  "relative flex items-center gap-0.5 rounded-sm hover:text-fg-2",
                  // A 44px target on phones without making the meta line taller.
                  "max-md:before:absolute max-md:before:-inset-x-2 max-md:before:-inset-y-3.5",
                  focusRing,
                )}
              >
                Notes
                <Icon icon={ChevronDown} size={12} className={cx("transition-[rotate] duration-150", !notes && "-rotate-90")} />
              </button>
            )}
          </p>
          {items.length > 0 && (
            // Each exercise stays whole: the line breaks between exercises, not inside "1×5 @ 100kg".
            <p className="mt-1 text-ui text-fg-2">
              {items.map((item, i) => (
                <span key={i}>
                  <span className="inline-block max-w-full">
                    {item}
                    {i < items.length - 1 && ","}
                  </span>{" "}
                </span>
              ))}
            </p>
          )}
          {notes && w.notes && <p className="mt-1 max-w-[68ch] whitespace-pre-wrap text-reading text-fg-2">{w.notes}</p>}
        </div>
        <span className="pt-px text-right text-ui text-fg-2 tabular">{w.duration_min ? fmtDuration(w.duration_min) : <span className="text-fg-3">—</span>}</span>
      </div>
    </li>
  );
}

