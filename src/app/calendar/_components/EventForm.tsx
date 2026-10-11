"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Trash } from "lucide-react";
import { useTodayActions } from "@/components/today/actions";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Dialog } from "@/components/ui/Dialog";
import { FieldError, Input, Textarea } from "@/components/ui/Field";
import { Popover } from "@/components/ui/Popover";
import { Segmented } from "@/components/ui/Segmented";
import { Switch } from "@/components/ui/Switch";
import { toast } from "@/components/ui/Toast";
import { quoted } from "@/components/ui/utils";
import { mutate, type CacheDraft } from "@/lib/client";
import { formatDay, fmtTime } from "@/lib/format";
import type { CalendarEvent } from "@/lib/types";
import type { Anchor } from "@/lib/ui/position";
import { DAY_MIN, hasTime, isoDay, localDate, minuteOf, readTime, shiftIso, stamp, type CalData } from "./model";
import { rememberDuration } from "./prefs";

/*
 * Quick create and edit (docs/DESIGN.md §5.3): a 340px popover beside the slot on desktop, a
 * bottom sheet on phones. Title, day and times (the end keeps the duration when the start moves,
 * and can't come before it), all day, type, location and notes, with More options for the full
 * form. Saving is optimistic, and a new event's toast offers Undo.
 */

export type EventKind = "event" | "class" | "meeting" | "block";
const KIND_OPTIONS: { value: EventKind; label: string }[] = [
  { value: "event", label: "Event" },
  { value: "class", label: "Class" },
  { value: "meeting", label: "Meeting" },
  { value: "block", label: "Focus block" },
];

export type EventValues = {
  id?: number;
  /** The event being edited, for its toast name and delete. */
  original?: CalendarEvent;
  title: string;
  day: string;
  /** Minutes since midnight. An end of 1440 is midnight at the end of the day. */
  start: number;
  end: number;
  allDay: boolean;
  kind: EventKind;
  location: string;
  notes: string;
};

const asKind = (k: string): EventKind => (k === "class" || k === "meeting" || k === "block" ? k : "event");

/** Values for an existing local event, or null when the quick form can't show it (it spans days). */
export function valuesFromEvent(e: CalendarEvent): EventValues | null {
  const start = localDate(e.start_at);
  if (!start) return null;
  const base = { id: e.id, original: e, title: e.title, kind: asKind(e.kind), location: e.location ?? "", notes: e.notes ?? "" };
  const day = e.start_at.slice(0, 10);
  if (!hasTime(e.start_at)) {
    const endDay = e.end_at?.slice(0, 10);
    return endDay && endDay > shiftIso(day, 1) ? null : { ...base, day, start: 9 * 60, end: 10 * 60, allDay: true };
  }
  const startMin = minuteOf(start);
  const end = localDate(e.end_at);
  let endMin: number;
  if (!end || end <= start) endMin = startMin + 60;
  else if (isoDay(end) === day) endMin = minuteOf(end);
  // Ending exactly at the next midnight still fits on one day; anything later spans days.
  else if (isoDay(end) === shiftIso(day, 1) && minuteOf(end) === 0) endMin = DAY_MIN;
  else return null;
  return { ...base, day, start: startMin, end: Math.min(DAY_MIN, endMin), allDay: false };
}

/** The /api/data/events body. All-day events end the next day (ICS ends are exclusive). */
export function toBody(v: EventValues) {
  const start_at = v.allDay ? v.day : stamp(v.day, v.start);
  const end_at = v.allDay ? shiftIso(v.day, 1) : v.end >= DAY_MIN ? stamp(shiftIso(v.day, 1), 0) : stamp(v.day, v.end);
  return {
    title: v.title.trim(),
    start_at,
    end_at,
    kind: v.kind,
    location: v.location.trim() || null,
    notes: v.notes.trim() || null,
  };
}

/*
 * The full form (More options, EntityForm) has no switch: an all-day event is a day with its time
 * left empty, and it shows its last day as Ends, where storage keeps the day after (ICS ends are
 * exclusive). These three carry an event across in both directions.
 */

/** The full form's values for an event, with an all-day event's exclusive end shown as its last day (empty for one day). */
export function formFromEvent(e: Partial<CalendarEvent>): Record<string, unknown> {
  if (!e.start_at || hasTime(e.start_at)) return { ...e };
  const end = e.end_at && !hasTime(e.end_at) ? shiftIso(e.end_at.slice(0, 10), -1) : null;
  return { ...e, end_at: end && end > e.start_at.slice(0, 10) ? end : null };
}

/** The full form's values for what the quick editor holds, so More options keeps an all-day event all day. */
export function formFromValues(v: EventValues): Record<string, unknown> {
  return formFromEvent({ ...(v.original ?? {}), ...toBody(v) });
}

/** The full form's body as stored: a start with no time is all day, and ends the day after its last day. */
export function bodyFromForm(body: Record<string, unknown>): Record<string, unknown> {
  const start = typeof body.start_at === "string" ? body.start_at : null;
  if (!start || hasTime(start)) return body;
  const end = typeof body.end_at === "string" ? body.end_at.slice(0, 10) : null;
  const last = end && end > start ? end : start;
  return { ...body, start_at: start.slice(0, 10), end_at: shiftIso(last, 1) };
}

const toHm = (minute: number) => fmtTime(Math.min(minute, DAY_MIN - 1));

/**
 * A 24-hour time field ("09:30"), the same format as the grid (§2.5); native time inputs follow
 * the browser's 12-hour locale. Arrow keys step 15 minutes. An end of 00:00 is midnight.
 */
function TimeField({ label, value, onChange, end = false, invalid }: { label: string; value: number; onChange: (minute: number) => void; end?: boolean; invalid?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = end && value >= DAY_MIN ? "00:00" : toHm(value);
  const commit = () => {
    if (draft === null) return;
    // Unreadable text puts the last good time back.
    const m = readTime(draft);
    setDraft(null);
    if (m !== null) onChange(end && (m === 0 || m === DAY_MIN) ? DAY_MIN : Math.min(DAY_MIN - 1, m));
  };
  return (
    <Input
      aria-label={label}
      aria-invalid={invalid || undefined}
      inputMode="numeric"
      autoComplete="off"
      className="tabular"
      value={draft ?? shown}
      onFocus={(e) => {
        const input = e.currentTarget;
        requestAnimationFrame(() => input.select());
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter" && draft !== null) {
          commit();
          // Plain Enter only commits the time; ⌘↵ goes on to save, with the time just committed.
          if (!e.metaKey && !e.ctrlKey) e.preventDefault();
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const base = draft !== null ? (readTime(draft) ?? value) : value;
          const next = Math.round(base / 15) * 15 + (e.key === "ArrowUp" ? 15 : -15);
          setDraft(null);
          onChange(Math.max(0, Math.min(end ? DAY_MIN : DAY_MIN - 15, next)));
        }
      }}
    />
  );
}

const isCalendar = (url: string) => url.startsWith("/api/calendar?");
type Row = CalendarEvent;

function patchEvents(draft: CacheDraft, fn: (events: Row[]) => Row[]) {
  draft.update<CalData>(isCalendar, (d) => (d && Array.isArray(d.events) ? { ...d, events: fn(d.events) } : d));
  draft.update<{ events?: Row[] }>("/api/dashboard", (d) => (d && Array.isArray(d.events) ? { ...d, events: fn(d.events) } : d));
}

/** "Thu at 15:00", "Thu, all day" for toasts. */
function whenWords(v: EventValues): string {
  const day = formatDay(v.day, null).split(",")[0];
  return v.allDay ? `${day}, all day` : `${day} at ${toHm(v.start)}`;
}

/** Saves the values: a POST with Undo for new events, a PATCH for edits. Both optimistic. */
export function saveEvent(v: EventValues) {
  const body = toBody(v);
  const name = quoted(body.title);
  if (!v.allDay) rememberDuration(v.end - v.start);
  if (v.id) {
    const id = v.id;
    void mutate(`/api/data/events/${id}`, "PATCH", body, {
      optimistic: (draft) => patchEvents(draft, (list) => list.map((e) => (e.id === id ? { ...e, ...body } : e))),
      toast: `Couldn't save ${name}.`,
    }).catch(() => undefined);
    return;
  }
  const temp: Row = { ...body, id: -Date.now(), source_id: null, uid: null, created_at: "" };
  void mutate<Row>("/api/data/events", "POST", body, {
    optimistic: (draft) => patchEvents(draft, (list) => [...list, temp]),
    toast: `Couldn't add ${name}.`,
  }).then(
    (created) =>
      toast(`Added ${name}`, {
        detail: whenWords(v),
        actions: [
          {
            label: "Undo",
            onClick: () =>
              void mutate(`/api/data/events/${created.id}`, "DELETE", undefined, {
                optimistic: (draft) => patchEvents(draft, (list) => list.filter((e) => e.id !== created.id)),
                toast: `Couldn't remove ${name}.`,
              }).catch(() => undefined),
          },
        ],
      }),
    () => undefined,
  );
}

/** Why the values can't be saved yet, or null. */
function problem(v: EventValues): string | null {
  if (!v.allDay && v.end <= v.start) return "Ends before it starts. Pick an end time after the start.";
  return null;
}

// ---------- Fields ----------

function EventFields({
  values,
  onChange,
  onSubmitKey,
  touch,
  fieldsRef,
}: {
  values: EventValues;
  onChange: (v: EventValues) => void;
  onSubmitKey: () => void;
  touch: boolean;
  fieldsRef: RefObject<HTMLDivElement | null>;
}) {
  const set = (patch: Partial<EventValues>) => onChange({ ...values, ...patch });
  const error = problem(values);
  return (
    <div ref={fieldsRef} className="flex flex-col gap-3">
      <Input
        data-autofocus=""
        aria-label="Title"
        placeholder="Add title"
        value={values.title}
        onChange={(e) => set({ title: e.target.value })}
        onKeyDown={(e) => {
          // ⌘↵ is the form's (or the sheet's) own shortcut; handling it here too would save twice.
          if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSubmitKey();
          }
        }}
      />
      <DateInput aria-label="Day" value={values.day} onChange={(day) => day && set({ day })} />
      {!values.allDay && (
        <div>
          <div className="flex items-center gap-2">
            <TimeField
              label="Starts"
              value={values.start}
              onChange={(start) => {
                const length = Math.max(5, values.end - values.start);
                set({ start, end: Math.min(DAY_MIN, start + length) });
              }}
            />
            <span className="shrink-0 text-ui text-fg-3">to</span>
            <TimeField label="Ends" value={values.end} end invalid={Boolean(error)} onChange={(end) => set({ end })} />
          </div>
          {error && <FieldError>{error}</FieldError>}
        </div>
      )}
      <label className="flex min-h-8 items-center justify-between gap-3 text-ui text-fg-2 max-md:min-h-11">
        All day
        <Switch checked={values.allDay} onChange={(allDay) => set({ allDay })} />
      </label>
      <Segmented
        label="Type"
        size={touch ? "md" : "sm"}
        fit="content"
        options={KIND_OPTIONS}
        value={values.kind}
        onChange={(kind) => set({ kind })}
      />
      <Input aria-label="Location" placeholder="Location" value={values.location} onChange={(e) => set({ location: e.target.value })} />
      <Textarea aria-label="Notes" placeholder="Notes" value={values.notes} onChange={(e) => set({ notes: e.target.value })} />
    </div>
  );
}

// ---------- Hosts ----------

export type EventEditorProps = {
  /** Null closes it. */
  values: EventValues | null;
  onChange: (v: EventValues) => void;
  onClose: () => void;
  /** Opens the full form with the values typed so far. */
  onMore: (v: EventValues) => void;
  /** Desktop: where the popover sits (the slot's draft block, the event, or New event). */
  anchor: Anchor;
  /** Below 768px the editor is a bottom sheet. */
  phone: boolean;
};

/** The quick editor: a 340px popover on desktop, a sheet on phones. */
export function EventEditor({ values, onChange, onClose, onMore, anchor, phone }: EventEditorProps) {
  const actions = useTodayActions();
  // The values as of the last change, read by a save in the same keystroke that committed a typed
  // time (⌘↵ in Ends), before the parent has re-rendered with them.
  const latest = useRef(values);
  const fieldsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    latest.current = values;
  }, [values]);
  if (!values) return null;
  const editing = Boolean(values.id);
  const blocked = Boolean(problem(values));
  const change = (v: EventValues) => {
    latest.current = v;
    onChange(v);
  };
  const submit = () => {
    const v = latest.current ?? values;
    if (problem(v)) return;
    // A field still showing text it couldn't read (a Day of "Ocfrit 8") never saves the value it
    // had before: focus goes back to it and nothing is saved until it reads.
    const unread = fieldsRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (unread) {
      unread.focus();
      return;
    }
    saveEvent({ ...v, title: v.title.trim() || "New event" });
    onClose();
  };
  const remove =
    editing && values.original ? (
      <Button
        variant="danger"
        size="sm"
        icon={Trash}
        onClick={() => {
          onClose();
          actions.deleteEvent(values.original!);
        }}
      >
        Delete
      </Button>
    ) : null;
  const more = (
    <Button variant="ghost" size="sm" onClick={() => onMore(values)}>
      More options
    </Button>
  );

  if (phone)
    return (
      <Dialog
        open
        onClose={onClose}
        title={editing ? "Edit event" : "New event"}
        submitLabel="Save event"
        onSubmit={submit}
        submitDisabled={blocked}
        footerStart={
          <span className="flex w-full items-center justify-between gap-2">
            {more}
            {remove}
          </span>
        }
      >
        <EventFields values={values} onChange={change} onSubmitKey={submit} touch fieldsRef={fieldsRef} />
      </Dialog>
    );

  return (
    <Popover
      open
      onOpenChange={(open) => !open && onClose()}
      anchor={anchor}
      placement="right-start"
      width={340}
      label={editing ? "Edit event" : "New event"}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) {
            e.preventDefault();
            submit();
          }
        }}
      >
        <EventFields values={values} onChange={change} onSubmitKey={submit} touch={false} fieldsRef={fieldsRef} />
        <Footer>
          {remove ?? more}
          <span className="ml-auto flex items-center gap-1">
            {remove && more}
            <Button type="submit" variant="primary" size="sm" kbd="mod+enter" disabled={blocked}>
              Save event
            </Button>
          </span>
        </Footer>
      </form>
    </Popover>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return <div className="-mx-3 mt-3 flex items-center gap-1 border-t border-line px-3 pt-3">{children}</div>;
}

/** The editor's state, with the shape of the slot preview it draws on the grid. */
export function useEventEditor() {
  const [values, setValues] = useState<EventValues | null>(null);
  return { values, setValues, open: (v: EventValues) => setValues(v), close: () => setValues(null) };
}

