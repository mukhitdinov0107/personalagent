"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Copy, Layers, Plus, RefreshCw } from "lucide-react";
import { EventDetails, EventPopover } from "@/components/calendar/EventPopover";
import { EntityForm, type Field } from "@/components/EntityForm";
import { usePageCommands, type PaletteCommand } from "@/components/shell/CommandPalette";
import { openPanel } from "@/components/shell/Inspector";
import { usePageTopBarNew, usePageTopBarTitle } from "@/components/shell/TopBar";
import { taskActions } from "@/components/task/actions";
import { useTaskLookups } from "@/components/task/options";
import { Button, IconButton } from "@/components/ui/Button";
import { MiniMonth } from "@/components/ui/DateInput";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { HeaderBar } from "@/components/ui/PageHeader";
import { Popover } from "@/components/ui/Popover";
import { Segmented } from "@/components/ui/Segmented";
import { ErrorRow } from "@/components/ui/States";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx, shownElement } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { formatDay, pluralize } from "@/lib/format";
import { useShortcut } from "@/lib/keys";
import { tasksUrl } from "@/lib/task-cache";
import type { Assessment, CalendarEvent, CalendarSource, Task } from "@/lib/types";
import type { Anchor } from "@/lib/ui/position";
import { Agenda, WeekStrip } from "./Agenda";
import { CalendarRail, CalendarRailFrame, DueSoon, dueSoon, type DueSoonItem } from "./CalendarRail";
import { bodyFromForm, EventEditor, formFromEvent, formFromValues, valuesFromEvent, type EventValues } from "./EventForm";
import { hoursOf, type WorkingHours } from "@/lib/day";
import { fileOf } from "./address";
import {
  DAY_MIN,
  buildModel,
  fromIso,
  isIsoDay,
  isoDay,
  isoWeek,
  minuteOf,
  mondayOf,
  monthName,
  newEventStart,
  nextFreeSlot,
  periodTitle,
  shiftIso,
  type CalData,
  type LaneItem,
} from "./model";
import { usePhone } from "@/lib/usePhone";
import { lastDuration, useFilters } from "./prefs";
import { CalendarsList, SourceDialog, SubscribeDialog, syncAll } from "./Sources";
import { LaneChip, TimeGrid, laneName, type Draft, type LaneKind, type TimeGridProps } from "./TimeGrid";

/*
 * /calendar (docs/DESIGN.md §5.3): one honest picture of the week. The Canvas template: full
 * bleed inside the pane gutters, with a 240px rail when the page is wide enough for it. The view
 * and the day live in the URL (?view=day&date=2026-10-08); Today's spine links to ?view=day, and
 * the shared event popover's Edit lands on ?date=…&event=id. Below 768px it is the agenda and a
 * one-day grid.
 */

type View = "week" | "day" | "agenda";
const HOUR_PX = 48;
const PHONE_HOUR_PX = 64;

const EVENT_FIELDS: Field[] = [
  { name: "title", label: "Title", required: true },
  // Full width: the date and time need the room, and a half-width one clips on phones.
  { name: "start_at", label: "Starts", type: "datetime", required: true, hint: "Leave the time empty for an all-day event." },
  { name: "end_at", label: "Ends", type: "datetime" },
  {
    name: "kind",
    label: "Type",
    type: "select",
    required: true,
    half: true,
    options: [
      { value: "event", label: "Event" },
      { value: "class", label: "Class" },
      { value: "meeting", label: "Meeting" },
      { value: "block", label: "Focus block" },
    ],
  },
  { name: "location", label: "Location", half: true },
  { name: "notes", label: "Notes", type: "textarea" },
];

/*
 * The rail follows the page's own width, not the window's: the page is a size container (`cal`),
 * and the rail shows from 64rem of it. That is a 1280 window (a 1040px pane, less a scrollbar
 * gutter), and it gives the week the 700px it has there. A pushed Inspector takes 400px of the
 * pane, so at 1440 the page is 800px wide: the rail steps aside and the week keeps ~100px a day
 * instead of ~58. Calendars then moves into the header, as it does in a narrow window.
 */
const PAGE = "@container/cal";
/** Shown only beside a wide enough week: the rail. */
const WITH_RAIL = "@max-[64rem]/cal:hidden";
/** Shown only while the rail is hidden: what the rail carries otherwise. */
const WITHOUT_RAIL = "@min-[64rem]/cal:hidden";

const ref = (el: Element): RefObject<Element | null> => ({ current: el });

/** Rewrites this page's query in place (no history entry), keeping ?panel=task:12 readable. */
function replaceQuery(change: (p: URLSearchParams) => void) {
  const p = new URLSearchParams(window.location.search);
  change(p);
  const q = p.toString().replace(/(^|&)panel=([a-z]+)%3A/, "$1panel=$2:");
  window.history.replaceState(null, "", `${window.location.pathname}${q ? `?${q}` : ""}${window.location.hash}`);
}

/** An element's height in px, kept current while `on` (the phone sub-bar, which the sticky heads sit under). */
function useHeight(el: RefObject<HTMLElement | null>, on: boolean): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const node = el.current;
    if (!on || !node) return;
    // The observer reports the first size between layout and paint, so nothing flashes.
    const ro = new ResizeObserver(() => setHeight(node.offsetHeight));
    ro.observe(node);
    return () => ro.disconnect();
  }, [el, on]);
  return on ? height : 0;
}

const subscribeContent = (change: () => void) => {
  const el = document.getElementById("content");
  el?.addEventListener("scroll", change, { passive: true });
  return () => el?.removeEventListener("scroll", change);
};
/** True while the page's scroll region (#content) is scrolled, so the phone sub-bar draws its edge. */
function useContentScrolled(on: boolean): boolean {
  const scrolled = useSyncExternalStore(
    subscribeContent,
    () => (document.getElementById("content")?.scrollTop ?? 0) > 0,
    () => false,
  );
  return on && scrolled;
}

const noop = () => {};
/** The grid's frame with no days in it yet: gutter, hour lines and day-head placeholders. */
const FRAME: TimeGridProps = {
  days: [],
  today: null,
  now: null,
  model: null,
  hourPx: HOUR_PX,
  stickyTop: "top-12",
  draft: null,
  onSlot: noop,
  onEvent: noop,
  onTask: noop,
  onComplete: noop,
  onLane: noop,
  onMore: noop,
};

/** The week number, Today and the chevrons, in the header's lead slot right after the title. */
function HeaderInfo({ week, view, onToday, onPrev, onNext }: { week: number | null; view: View; onToday: () => void; onPrev: () => void; onNext: () => void }) {
  return (
    <div className="flex items-center gap-4">
      {week !== null && (
        <span className="shrink-0 text-ui text-fg-3">
          Week <span className="font-medium text-fg tabular">{week}</span>
        </span>
      )}
      <span className="flex items-center gap-1">
        <Tooltip label="Jump to today" kbd=".">
          <Button size="sm" aria-keyshortcuts="." onClick={onToday}>
            Today
          </Button>
        </Tooltip>
        <IconButton icon={ChevronLeft} label={view === "day" ? "Previous day" : "Previous week"} kbd="left" onClick={onPrev} />
        <IconButton icon={ChevronRight} label={view === "day" ? "Next day" : "Next week"} kbd="right" onClick={onNext} />
      </span>
    </div>
  );
}

/**
 * The h1 before the date is known (prerender): it reads "Calendar" to assistive tech and holds the
 * width of a month title, so the Week and Today cluster after it doesn't shift when the date lands.
 */
function UnknownTitle() {
  return (
    <>
      <span className="sr-only">Calendar</span>
      <span aria-hidden className="invisible">
        October 2026
      </span>
    </>
  );
}

/** Calendars (while the rail is hidden), Day or Week, and New event. */
function HeaderActions({
  view,
  onView,
  onNew,
  newRef,
  calendars,
}: {
  view: View;
  onView: (v: View) => void;
  onNew: () => void;
  newRef?: RefObject<HTMLButtonElement | null>;
  calendars: ReactNode;
}) {
  return (
    <>
      <span className={WITHOUT_RAIL}>{calendars}</span>
      <Segmented
        label="View"
        size="sm"
        options={[
          { value: "day", label: "Day" },
          { value: "week", label: "Week" },
        ]}
        value={view === "day" ? "day" : "week"}
        onChange={(v) => onView(v)}
      />
      <Button ref={newRef} variant="primary" size="sm" kbd="n" onClick={onNew}>
        New event
      </Button>
    </>
  );
}

/**
 * The page while the URL is read (prerender): the header with its controls, the rail and the
 * week's grid frame at their final size, so nothing moves when the week arrives. Phones get the
 * agenda's placeholder, and the header collapses there as it does on the live page.
 */
export function CalendarFallback() {
  return (
    <div className={PAGE}>
      <HeaderBar
        title={<UnknownTitle />}
        phoneActions={false}
        lead={<HeaderInfo week={null} view="week" onToday={noop} onPrev={noop} onNext={noop} />}
        actions={
          <HeaderActions
            view="week"
            onView={noop}
            onNew={noop}
            calendars={
              <Button variant="ghost" size="sm" icon={Layers}>
                Calendars
              </Button>
            }
          />
        }
      />
      <div aria-hidden className="flex gap-8 px-8 pt-2 pb-10 max-lg:px-6 max-md:hidden">
        <CalendarRailFrame className={cx("sticky top-14 self-start pt-1", WITH_RAIL)} />
        <div className="min-w-0 flex-1">
          <TimeGrid {...FRAME} />
        </div>
      </div>
      <div aria-hidden className="hidden flex-col gap-2 px-4 pt-30 max-md:flex">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-13 rounded-sm bg-sunk" />
        ))}
      </div>
    </div>
  );
}

export function CalendarView() {
  const params = useSearchParams();
  const router = useRouter();
  const now = useNow();
  const phone = usePhone();
  const today = now ? isoDay(now) : null;
  const rawDate = params.get("date");
  const date = isIsoDay(rawDate) ? rawDate : today;
  const rawView = params.get("view");
  const view: View = phone ? (rawView === "day" ? "day" : "agenda") : rawView === "day" ? "day" : "week";

  const weekStart = date ? isoDay(mondayOf(fromIso(date))) : null;
  const url = weekStart ? `/api/calendar?from=${shiftIso(weekStart, -7)}&to=${shiftIso(weekStart, 14)}` : null;
  const { data, error, reload } = useData<CalData>(url);
  // Open tasks (Do on lanes, Coming up) and those finished since the range starts (plan blocks that
  // name them), not every task ever (lib/data-query).
  const tasksUrlForRange = weekStart ? tasksUrl({ done_since: shiftIso(weekStart, -7) }) : null;
  const { data: allTasks, error: tasksError, reload: reloadTasks } = useData<Task[]>(tasksUrlForRange);
  const { data: assessments, error: assessmentsError, reload: reloadAssessments } = useData<Assessment[]>("/api/data/assessments");
  const lookups = useTaskLookups();
  const { data: profile } = useData<{ profile: WorkingHours }>("/api/profile");
  const [filters, setFilter] = useFilters();

  const days = useMemo(() => {
    if (!date || !weekStart) return [] as string[];
    if (view === "day") return [date];
    const from = view === "week" ? weekStart : date;
    return Array.from({ length: 7 }, (_, i) => shiftIso(from, i));
  }, [date, weekStart, view]);

  // Busy dots on the phone's week strip cover the strip's week, whatever the agenda shows.
  const stripDays = useMemo(() => (weekStart ? Array.from({ length: 7 }, (_, i) => shiftIso(weekStart, i)) : []), [weekStart]);
  const model = useMemo(
    () => (data && today && days.length ? buildModel(data, allTasks ?? [], lookups, filters, days, today) : null),
    [data, allTasks, lookups, filters, days, today],
  );
  const stripModel = useMemo(
    () => (phone && data && today ? buildModel(data, allTasks ?? [], lookups, filters, stripDays, today) : null),
    [phone, data, allTasks, lookups, filters, stripDays, today],
  );
  // Coming up: the hard dates of the next two weeks. Beside the grid (the rail) it leaves out the
  // days on screen while their Due lane draws them (Deadlines on); the phone's Calendars sheet
  // covers the page, so it lists them all.
  const first = filters.deadlines ? days[0] : undefined;
  const last = filters.deadlines ? days[days.length - 1] : undefined;
  const due = useMemo(() => {
    if (!allTasks || !assessments || !today) return null;
    const horizon = shiftIso(today, 14);
    const all = dueSoon(allTasks, assessments, lookups.courses, today, horizon);
    const rail = first && last ? dueSoon(allTasks, assessments, lookups.courses, today, horizon, { from: first, to: last }) : all;
    return { all, rail, railEmpty: rail !== all && all.length ? "Nothing else in the next two weeks." : undefined };
  }, [allTasks, assessments, lookups.courses, today, first, last]);
  // A list missing either source would read as "nothing due", so a failed one is an error.
  const dueError = (!allTasks && tasksError) || (!assessments && assessmentsError) || null;
  const reloadDue = () => {
    if (!allTasks) void reloadTasks();
    if (!assessments) void reloadAssessments();
  };

  // ---------- Navigation (URL state, replaced so paging never floods history) ----------

  const navigate = useCallback(
    (next: { date?: string; view?: View }) =>
      replaceQuery((p) => {
        if (next.date !== undefined) {
          if (next.date === today) p.delete("date");
          else p.set("date", next.date);
        }
        if (next.view !== undefined) {
          if (next.view === (phone ? "agenda" : "week")) p.delete("view");
          else p.set("view", next.view);
        }
      }),
    [today, phone],
  );
  const step = view === "week" ? 7 : 1;
  const prev = () => date && navigate({ date: shiftIso(date, -step) });
  const next = () => date && navigate({ date: shiftIso(date, step) });
  const goToday = () => today && navigate({ date: today });
  const setView = (v: View) => navigate({ view: v });

  // ---------- Popovers, editor and dialogs ----------

  const [eventPop, setEventPop] = useState<{ event: CalendarEvent; anchor: Anchor } | null>(null);
  const [phoneEvent, setPhoneEvent] = useState<CalendarEvent | null>(null);
  const [editor, setEditor] = useState<{ values: EventValues; anchor: Anchor } | null>(null);
  const [more, setMore] = useState<{ day: string; lane: LaneKind; anchor: Anchor } | null>(null);
  const [form, setForm] = useState<Record<string, unknown> | null>(null);
  const [sourceDialog, setSourceDialog] = useState<{ source: CalendarSource | null } | null>(null);
  const [subscribe, setSubscribe] = useState(false);
  const [sheet, setSheet] = useState(false);
  const draftRef = useRef<HTMLDivElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);

  const draft: Draft | null =
    editor && !editor.values.id
      ? { day: editor.values.day, start: editor.values.start, end: editor.values.end, title: editor.values.title, allDay: editor.values.allDay }
      : null;

  const openCreate = useCallback(
    (day: string, start: number) => {
      setEventPop(null);
      setMore(null);
      const end = Math.min(DAY_MIN, start + lastDuration());
      setEditor({
        values: { title: "", day, start, end, allDay: false, kind: "event", location: "", notes: "" },
        anchor: draftRef,
      });
    },
    [],
  );

  /**
   * New event: from the next hour inside working hours, else from the next workday's start (at
   * 03:00 that is 09:00, today or tomorrow), at the first half hour clear of that day's events, so
   * the draft never lands on a meeting (the start itself if none is). On the week or day that holds
   * today it is that day, moving to the next one when the workday is over; on another week, the
   * matching weekday there.
   */
  const newEvent = useCallback(() => {
    if (!now || !date || !weekStart || !today) return;
    const at = newEventStart(now, profile ? hoursOf(profile.profile) : null);
    const showsToday = days.includes(today);
    const day =
      view === "week" ? (showsToday ? at.day : shiftIso(weekStart, (fromIso(at.day).getDay() + 6) % 7)) : date === today ? at.day : date;
    const items = model?.grid.get(day);
    const start = (items && nextFreeSlot(items, day, at.minute, lastDuration())) ?? at.minute;
    // The agenda shows from the chosen day; a day the view doesn't hold comes into view first.
    if ((phone && view === "agenda") || !days.includes(day)) navigate({ date: day });
    openCreate(day, start);
    requestAnimationFrame(() => draftRef.current?.scrollIntoView({ block: "center" }));
  }, [now, date, weekStart, today, profile, days, view, phone, navigate, openCreate, model]);

  const editEvent = useCallback((e: CalendarEvent, anchor: Anchor) => {
    const values = valuesFromEvent(e);
    setEventPop(null);
    setPhoneEvent(null);
    if (values) setEditor({ values, anchor });
    else setForm(formFromEvent(e));
  }, []);

  const onEvent = (e: CalendarEvent, el: HTMLElement) => {
    setMore(null);
    if (phone) setPhoneEvent(e);
    else setEventPop({ event: e, anchor: ref(el) });
  };
  const openTask = (t: Task) => openPanel("task", t.id);
  const complete = (t: Task) => (t.status === "done" ? void taskActions.reopen(t) : void taskActions.complete(t));
  const onLane = (item: LaneItem, el: HTMLElement) => {
    setMore(null);
    if (item.type === "allday") return onEvent(item.event, el);
    if (item.type === "deadline" || item.type === "scheduled") return openTask(item.task);
    const course = lookups.courses.find((c) => c.id === item.assessment.course_id);
    if (course) openPanel("course", course.id);
    else router.push("/university");
  };
  const onDue = (item: DueSoonItem) => {
    if (item.type === "task") openTask(item.task);
    else if (item.course) openPanel("course", item.course.id);
    else router.push("/university");
  };
  const sourceOf = (e: CalendarEvent | null) => (e?.source_id != null ? data?.sources.find((s) => s.id === e.source_id) : undefined);
  const sourceName = (e: CalendarEvent | null) => sourceOf(e)?.name ?? null;

  // ---------- Deep links: ?new=event and ?event=id ----------

  const pendingNew = params.get("new") === "event";
  const pendingEvent = Number(params.get("event")) || null;
  useEffect(() => {
    if (!pendingNew || !now) return;
    // After the grid has laid out, so the new draft has somewhere to sit; then ?new leaves the URL.
    requestAnimationFrame(() => {
      newEvent();
      replaceQuery((p) => p.delete("new"));
    });
  }, [pendingNew, now, newEvent]);
  // ?new=calendar (Today's first run, Connect calendar): the Add calendar dialog.
  const pendingSource = params.get("new") === "calendar";
  useEffect(() => {
    if (!pendingSource) return;
    replaceQuery((p) => p.delete("new"));
    requestAnimationFrame(() => setSourceDialog({ source: null }));
  }, [pendingSource]);
  useEffect(() => {
    if (!pendingEvent || !data) return;
    const e = data.events.find((x) => x.id === pendingEvent);
    replaceQuery((p) => p.delete("event"));
    if (!e) return;
    requestAnimationFrame(() => {
      const el = shownElement(`#content [data-event-id="${e.id}"]`);
      el?.scrollIntoView({ block: "center" });
      if (e.source_id != null) {
        if (phone || !el) setPhoneEvent(e);
        else setEventPop({ event: e, anchor: ref(el) });
      } else editEvent(e, el ? ref(el) : newButton);
    });
  }, [pendingEvent, data, phone, editEvent]);

  // ---------- Scroll to now - 60 min (07:00 on other days), once per week or day shown ----------

  const bodyRef = useRef<HTMLDivElement>(null);
  const subbarRef = useRef<HTMLDivElement>(null);
  const subbarHeight = useHeight(subbarRef, phone);
  const subbarStuck = useContentScrolled(phone);
  const scrolledFor = useRef<string | null>(null);
  const hourPx = phone ? PHONE_HOUR_PX : HOUR_PX;
  useEffect(() => {
    if (!now || !today || view === "agenda" || !(model || error)) return;
    const key = `${view}:${days[0]}:${phone}`;
    if (scrolledFor.current === key) return;
    const body = bodyRef.current;
    const scroller = document.getElementById("content");
    if (!body || !scroller) return;
    scrolledFor.current = key;
    const target = days.includes(today) ? Math.max(0, minuteOf(now) - 60) : 7 * 60;
    const head = (body.previousElementSibling as HTMLElement | null)?.offsetHeight ?? 0;
    const top = body.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    // 12px of air, so the first hour label isn't cut by the sticky head (under the phone's sub-bar).
    const above = phone ? (subbarRef.current?.offsetHeight ?? 0) : 48;
    scroller.scrollTo({ top: top + (target / 60) * hourPx - above - head - 12 });
  }, [now, today, view, model, error, days, phone, hourPx]);

  // ---------- Keys and palette ----------

  useShortcut("page", "left", () => void prev(), { label: view === "week" ? "Previous week" : "Previous day" });
  useShortcut("page", "right", () => void next(), { label: view === "week" ? "Next week" : "Next day" });
  useShortcut("page", ".", () => void goToday(), { label: "Jump to today" });
  useShortcut("page", "1", () => setView("day"), { label: "Day view", enabled: !phone });
  useShortcut("page", "2", () => setView("week"), { label: "Week view", enabled: !phone });
  useShortcut("page", "n", () => newEvent(), { label: "New event" });

  const commands: PaletteCommand[] = [
    { id: "create:event", group: "Create", label: "New event", icon: CalendarDays, kbd: "n", run: newEvent },
    { id: "calendar:add", group: "Create", label: "Add calendar…", icon: Plus, run: () => setSourceDialog({ source: null }) },
    { id: "calendar:today", group: "Suggested", label: "Jump to today", kbd: ".", run: () => void goToday() },
    { id: "calendar:sync", group: "Suggested", label: "Sync all calendars", icon: RefreshCw, run: () => syncAll(data?.sources.length ?? 0), disabled: !data?.sources.length },
    { id: "calendar:subscribe", group: "Suggested", label: "Subscribe in Apple Calendar…", icon: Copy, run: () => setSubscribe(true) },
  ];
  usePageCommands(commands);

  // ---------- Render ----------

  const failing = data?.sources.filter((s) => s.last_error) ?? [];
  const title = days.length ? periodTitle(view === "agenda" ? stripDays : days) : null;
  // On phones the top bar's + is New event (§3.9, §5.3 mobile): the quick-create sheet, on the
  // viewed day.
  usePageTopBarNew({ label: "New event", run: newEvent });
  // Its title is the month, a button that opens the Calendars sheet, with the today chip on its right.
  usePageTopBarTitle(
    phone ? (
      <>
        <span className="-ml-4">
          <Button variant="ghost" onClick={() => setSheet(true)}>
            <span className="text-heading">{date ? monthName(fromIso(view === "agenda" ? (weekStart ?? date) : date)) : ""}</span>
            <Icon icon={ChevronDown} size={16} className="text-fg-3" />
          </Button>
        </span>
        <button
          type="button"
          data-touch=""
          onClick={goToday}
          aria-label={now ? `Jump to today, ${monthName(now)} ${now.getDate()}` : "Jump to today"}
          className="ml-auto grid size-11 shrink-0 place-items-center rounded-md focus-ring"
        >
          <span className="grid size-7 place-items-center rounded-md text-ui font-semibold text-fg tabular inset-ring-1 inset-ring-line-strong">
            {now?.getDate() ?? ""}
          </span>
        </button>
      </>
    ) : null,
  );
  const listProps = {
    sources: data?.sources ?? null,
    filters,
    onFilter: setFilter,
    onAdd: () => setSourceDialog({ source: null }),
    onFix: (s: CalendarSource) => setSourceDialog({ source: s }),
    onSubscribe: () => setSubscribe(true),
    now,
  };

  const errorRow = error && !data && <ErrorRow message="Couldn't load the calendar." detail={error} onRetry={() => void reload()} />;
  // Scheduled tasks and the plan's done circles come from the task list, so without it the grid
  // would quietly drop them. Beside the rail its Due soon already says so.
  const tasksRow = !errorRow && !allTasks && tasksError && (
    <ErrorRow
      message="Couldn't load tasks."
      detail={tasksError}
      onRetry={() => void reloadTasks()}
      className={phone ? undefined : WITHOUT_RAIL}
    />
  );
  // One line however many calendars fail: one names it, several are counted and Fix… lists them.
  const failBar = failing.length > 0 && (
    <div role="status" className="flex min-h-9 items-center gap-2 text-ui text-fg">
      <Icon icon={CircleAlert} className="shrink-0 text-bad" />
      <span className="min-w-0 truncate">
        {failing.length === 1 ? `${failing[0].name} failed to sync.` : `${pluralize(failing.length, "calendar")} failed to sync.`}
      </span>
      {failing.length === 1 ? (
        <Button variant="ghost" size="sm" aria-label={`Fix ${failing[0].name}`} onClick={() => setSourceDialog({ source: failing[0] })}>
          Fix…
        </Button>
      ) : (
        <Menu
          label="Calendars that failed to sync"
          trigger={
            <Button variant="ghost" size="sm">
              Fix…
            </Button>
          }
        >
          {failing.map((s) => (
            <MenuItem key={s.id} onSelect={() => setSourceDialog({ source: s })}>
              {s.name}
            </MenuItem>
          ))}
        </Menu>
      )}
    </div>
  );

  const grid = (
    <TimeGrid
      days={days}
      today={today}
      now={now}
      model={model}
      hourPx={hourPx}
      stickyTop={phone ? subbarHeight : "top-12"}
      hideDayHeader={phone}
      draft={draft}
      draftRef={draftRef}
      onSlot={openCreate}
      onEvent={onEvent}
      onTask={openTask}
      onComplete={complete}
      onLane={onLane}
      onMore={(day, el, lane) => setMore({ day, lane, anchor: ref(el) })}
      onDay={(day) => navigate({ date: day, view: "day" })}
      bodyRef={bodyRef}
      // On phones the notices sit in the flow under the sub-bar, so they never pin over the grid.
      banner={
        phone ? undefined : (
          <>
            {errorRow}
            {tasksRow}
            {failBar}
          </>
        )
      }
    />
  );

  return (
    <div className={PAGE}>
      <HeaderBar
        title={title ?? <UnknownTitle />}
        phoneActions={false}
        lead={phone ? undefined : <HeaderInfo week={date ? isoWeek(fromIso(date)) : null} view={view} onToday={goToday} onPrev={prev} onNext={next} />}
        actions={
          phone ? undefined : (
            <HeaderActions
              view={view}
              onView={setView}
              onNew={newEvent}
              newRef={newButton}
              calendars={
                <Popover
                  label="Calendars"
                  placement="bottom-end"
                  width={280}
                  trigger={
                    <Button variant="ghost" size="sm" icon={Layers}>
                      Calendars
                    </Button>
                  }
                >
                  <CalendarsList {...listProps} />
                </Popover>
              }
            />
          )
        }
      />

      {phone ? (
        <div className="px-4 pb-6">
          {/* The week strip and the view switch stay reachable while the agenda or the day scrolls. */}
          <div
            ref={subbarRef}
            data-subbar=""
            className={cx(
              "sticky top-0 z-6 -mx-4 border-b bg-surface px-4 pt-1",
              view === "agenda" && subbarStuck ? "border-line" : "border-transparent",
            )}
          >
            {weekStart && date && (
              <WeekStrip
                week={weekStart}
                selected={date}
                today={today}
                busy={stripModel?.busy ?? new Set()}
                onPick={(day) => navigate({ date: day })}
                onWeek={(by) => navigate({ date: shiftIso(date, by * 7) })}
              />
            )}
            <Segmented
              label="View"
              className="mt-2 mb-2"
              options={[
                { value: "agenda", label: "Agenda" },
                { value: "day", label: "Day" },
              ]}
              value={view === "day" ? "day" : "agenda"}
              onChange={(v) => setView(v)}
            />
          </div>
          {errorRow}
          {tasksRow}
          {failBar}
          {view === "agenda" ? (
            <Agenda
              days={days}
              today={today}
              model={model}
              now={now}
              stickyTop={subbarHeight}
              onEvent={onEvent}
              onTask={openTask}
              onComplete={complete}
              onLane={onLane}
            />
          ) : (
            grid
          )}
        </div>
      ) : (
        <div className="flex gap-8 px-8 pt-2 pb-10 max-lg:px-6">
          <CalendarRail
            {...listProps}
            className={cx("sticky top-14 self-start pt-1", WITH_RAIL)}
            selected={view === "day" && date && date !== today ? date : null}
            month={date ? date.slice(0, 7) : ""}
            week={view === "week" ? weekStart : null}
            onPick={(day) => navigate({ date: day })}
            due={{ items: due?.rail ?? null, error: dueError, onRetry: reloadDue, empty: due?.railEmpty }}
            onOpenDue={onDue}
          />
          <div className="min-w-0 flex-1">
            {grid}
          </div>
        </div>
      )}

      {eventPop && (
        <EventPopover
          event={eventPop.event}
          open
          onOpenChange={(open) => !open && setEventPop(null)}
          anchor={eventPop.anchor}
          placement="right-start"
          sourceName={sourceName(eventPop.event)}
          sourceSyncedAt={sourceOf(eventPop.event)?.last_synced ?? null}
          sourceFile={fileOf(sourceOf(eventPop.event)?.url) !== null}
          onEdit={(e) => editEvent(data?.events.find((x) => x.id === e.id) ?? (e as CalendarEvent), eventPop.anchor)}
        />
      )}

      {phoneEvent && (
        <Dialog open onClose={() => setPhoneEvent(null)} title={phoneEvent.source_id != null ? "Synced event" : "Event"}>
          <EventDetails
            event={phoneEvent}
            sourceName={sourceName(phoneEvent)}
            sourceSyncedAt={sourceOf(phoneEvent)?.last_synced ?? null}
            sourceFile={fileOf(sourceOf(phoneEvent)?.url) !== null}
            onEdit={(e) => editEvent(data?.events.find((x) => x.id === e.id) ?? (e as CalendarEvent), null)}
            onDone={() => setPhoneEvent(null)}
          />
        </Dialog>
      )}

      {editor && (
        <EventEditor
          values={editor.values}
          anchor={editor.anchor}
          phone={phone}
          onChange={(values) => setEditor((ed) => (ed ? { ...ed, values } : ed))}
          onClose={() => setEditor(null)}
          onMore={(v) => {
            setEditor(null);
            // An all-day event stays one: the full form gets the day with no time.
            setForm(formFromValues(v));
          }}
        />
      )}

      {more && model && (
        <Popover open onOpenChange={(open) => !open && setMore(null)} anchor={more.anchor} label={laneName(more.lane, formatDay(more.day, now))} width={280}>
          <p className="mb-1.5 px-1.5 text-meta font-medium text-fg-3">{formatDay(more.day, now)}</p>
          <div className="flex flex-col gap-0.5">
            {(model[more.lane].get(more.day) ?? []).map((item) => (
              <LaneChip key={item.key} item={item} today={today} onLane={onLane} onComplete={complete} />
            ))}
          </div>
        </Popover>
      )}

      {form && (
        <EntityForm
          table="events"
          title={form.id ? "Edit event" : "New event"}
          fields={EVENT_FIELDS}
          initial={form}
          canDelete={Boolean(form.id) && form.source_id == null}
          transform={(body) => bodyFromForm(body)}
          onClose={() => setForm(null)}
        />
      )}

      <SourceDialog open={Boolean(sourceDialog)} source={sourceDialog?.source ?? null} onClose={() => setSourceDialog(null)} />
      <SubscribeDialog open={subscribe} onClose={() => setSubscribe(false)} />

      {sheet && (
        <Dialog open onClose={() => setSheet(false)} title="Calendars">
          <div className="flex flex-col gap-6">
            {/* The month spans the sheet: its days spread over seven equal columns, the arrows end on the right. */}
            <div className="-mx-1.5 [&_[role=grid]]:justify-items-center [&>div]:w-full">
              <MiniMonth
                month={date?.slice(0, 7)}
                value={date && date !== today ? date : null}
                accentToday
                onChange={(day) => {
                  navigate({ date: day });
                  setSheet(false);
                }}
              />
            </div>
            <DueSoon
              items={due?.all ?? null}
              error={dueError}
              onRetry={reloadDue}
              now={now}
              onOpen={(item) => {
                setSheet(false);
                onDue(item);
              }}
            />
            <CalendarsList
              {...listProps}
              onAdd={() => {
                setSheet(false);
                setSourceDialog({ source: null });
              }}
              onFix={(s) => {
                setSheet(false);
                setSourceDialog({ source: s });
              }}
              onSubscribe={() => {
                setSheet(false);
                setSubscribe(true);
              }}
            />
          </div>
        </Dialog>
      )}
    </div>
  );
}

