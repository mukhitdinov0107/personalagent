"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock, MapPin, PenLine, Trash } from "lucide-react";
import { useTodayActions } from "@/components/today/actions";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Popover } from "@/components/ui/Popover";
import { cx, focusRing } from "@/components/ui/utils";
import { areaBar, areaOf } from "@/lib/area";
import { useData, useNow } from "@/lib/client";
import { daysAway, fmtDuration, fmtRange, formatDay, parseUtc } from "@/lib/format";
import { parseDate } from "@/lib/time";
import type { CalendarEvent, Course } from "@/lib/types";
import type { Anchor, Placement } from "@/lib/ui/position";

/*
 * The event popover (docs/DESIGN.md §4.18, §5.3), shared by Today's spine and the Calendar page:
 * title, time, location and notes. Local events offer Edit and Delete (deferred, with Undo);
 * synced events are read-only, with a Lock line naming the calendar and when it last synced. A
 * class made from its course's schedule says so, with a link to the course.
 */

export type PopoverEvent = Pick<
  CalendarEvent,
  "id" | "title" | "start_at" | "end_at" | "kind" | "location" | "notes" | "source_id" | "origin" | "course_id"
>;

/** events.origin of a class made from its course's schedule (lib/classes CLASS_ORIGIN, server code). */
const CLASS_ORIGIN = "syllabus";

/**
 * Where a class made from its course's schedule comes from (lib/classes): the course's label for
 * "From the CCT211 schedule in University." and its panel on University. The label is "course"
 * until the course list has loaded. Null for any other event.
 */
export function classSource(
  event: Pick<CalendarEvent, "origin" | "course_id">,
  courses: readonly Pick<Course, "id" | "code" | "name">[] | null | undefined,
): { label: string; href: string } | null {
  if (event.origin !== CLASS_ORIGIN || event.course_id == null) return null;
  const course = courses?.find((c) => c.id === event.course_id);
  return { label: course ? course.code?.trim() || course.name : "course", href: `/university?panel=course:${event.course_id}` };
}

export type EventPopoverProps = {
  /** The event to show; null renders nothing. */
  event: PopoverEvent | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The block or row it opened from. */
  anchor: Anchor;
  /** Name of the synced calendar (calendar_sources.name) for events with a source_id. */
  sourceName?: string | null;
  /** When that calendar last synced (calendar_sources.last_synced), for "synced 5 min ago". */
  sourceSyncedAt?: string | null;
  /** That calendar came from a downloaded .ics file: "imported 2 days ago" instead of "synced". */
  sourceFile?: boolean;
  /** Edit for local events. Defaults to opening it on the Calendar page (/calendar?date=…&event=id). */
  onEdit?: (event: PopoverEvent) => void;
  /** Delete for local events. Defaults to a deferred delete with an Undo toast. */
  onDelete?: (event: PopoverEvent) => void;
  placement?: Placement;
};

/** "Thu, Oct 8, 10:00–11:30", or "Thu, Oct 8, all day". The year shows only when it isn't this one. */
function whenText(e: PopoverEvent, now: Date | null): string {
  const day = formatDay(e.start_at.slice(0, 10), now);
  if (e.start_at.length <= 10) return `${day}, all day`;
  const start = parseDate(e.start_at);
  const end = e.end_at ? parseDate(e.end_at) : null;
  return start && end ? `${day}, ${fmtRange(start, end)}` : day;
}

/**
 * "just now", "5 min ago", "2 h ago", "yesterday", "3 days ago": when a calendar last synced, in the
 * sentence form of a duration (§2.5). The event popover and the Calendars rail both say it.
 */
export function syncedAgo(stamp: string, now: Date): string | null {
  const at = parseUtc(stamp);
  if (isNaN(at.getTime())) return null;
  const min = Math.round((now.getTime() - at.getTime()) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${fmtDuration(min, "sentence")} ago`;
  if (min < 24 * 60) return `${fmtDuration(Math.floor(min / 60) * 60, "sentence")} ago`;
  return daysAway(at.toISOString(), now);
}

/**
 * The Lock line under a synced event (§5.3): "From UofT timetable, synced 5 min ago.", or for a
 * calendar imported from a file "From ACORN timetable, imported 2 days ago."
 */
function syncedLine(name: string | null | undefined, syncedAt: string | null | undefined, now: Date | null, file = false): string {
  const from = `From ${name ?? "your calendar"}`;
  const ago = syncedAt && now ? syncedAgo(syncedAt, now) : null;
  return ago ? `${from}, ${file ? "imported" : "synced"} ${ago}.` : `${from}.`;
}

export type EventDetailsProps = Pick<EventPopoverProps, "sourceName" | "sourceSyncedAt" | "sourceFile" | "onEdit" | "onDelete"> & {
  event: PopoverEvent;
  /** Called after Edit or Delete, to close the popover. */
  onDone?: () => void;
};

/** The popover's content: area bar, title, when, where, notes, then Edit and Delete or the source. */
export function EventDetails({ event, sourceName, sourceSyncedAt, sourceFile, onEdit, onDelete, onDone }: EventDetailsProps) {
  const router = useRouter();
  const actions = useTodayActions();
  const now = useNow();
  const synced = event.source_id != null;
  // The course list University and Calendar keep cached, read only for a class from a schedule.
  const fromSchedule = event.origin === CLASS_ORIGIN && event.course_id != null;
  const courses = useData<Course[]>(fromSchedule ? "/api/data/courses" : null).data;
  const source = classSource(event, courses);
  return (
    <>
      <div className="grid grid-cols-[3px_minmax(0,1fr)] gap-x-3">
        <span aria-hidden className={cx("rounded-xs", areaBar(areaOf(event.kind)))} />
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-body font-medium break-words text-fg">{event.title}</h3>
          <p className="text-ui text-fg-2 tabular">{whenText(event, now)}</p>
          {event.location && (
            <p className="flex items-start gap-1.5 text-ui text-fg-2">
              <Icon icon={MapPin} size={14} className="mt-0.5 text-fg-3" />
              <span className="min-w-0 break-words">{event.location}</span>
            </p>
          )}
          {event.notes && <p className="mt-1 line-clamp-6 text-ui whitespace-pre-line text-fg-2">{event.notes}</p>}
          {source && (
            <p className="mt-1 text-meta text-fg-3">
              From the{" "}
              <Link href={source.href} onClick={onDone} className={cx("rounded-sm text-fg underline underline-offset-2", focusRing)}>
                {source.label} schedule
              </Link>{" "}
              in University.
            </p>
          )}
        </div>
      </div>
      {synced ? (
        // Read-only: the Lock says so; it is changed in the calendar it came from.
        <p className="mt-3 flex items-start gap-1.5 border-t border-line pt-2.5 text-meta text-fg-3">
          <Icon icon={Lock} size={12} className="mt-0.5" />
          <span className="min-w-0">{syncedLine(sourceName, sourceSyncedAt, now, sourceFile)}</span>
        </p>
      ) : (
        <div className="mt-3 flex gap-1 border-t border-line pt-2">
          <Button
            variant="ghost"
            size="sm"
            icon={PenLine}
            onClick={() => {
              onDone?.();
              if (onEdit) onEdit(event);
              else router.push(`/calendar?date=${event.start_at.slice(0, 10)}&event=${event.id}`);
            }}
          >
            Edit
          </Button>
          <Button
            variant="danger"
            size="sm"
            icon={Trash}
            onClick={() => {
              onDone?.();
              (onDelete ?? actions.deleteEvent)(event);
            }}
          >
            Delete
          </Button>
        </div>
      )}
    </>
  );
}

/** 320px, beside the event's block or row. */
export function EventPopover({ event, open, onOpenChange, anchor, placement = "bottom-start", ...details }: EventPopoverProps) {
  if (!event) return null;
  return (
    <Popover open={open} onOpenChange={onOpenChange} anchor={anchor} label={event.title} width={320} placement={placement}>
      <EventDetails event={event} {...details} onDone={() => onOpenChange(false)} />
    </Popover>
  );
}
