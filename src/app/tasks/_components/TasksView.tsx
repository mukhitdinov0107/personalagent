"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { CircleCheck, Search, SquarePen, X } from "lucide-react";
import { openPalette } from "@/components/shell/CommandPalette";
import { usePanel } from "@/components/shell/Inspector";
import { AddTaskRow } from "@/components/task/AddTaskRow";
import { useTaskLookups, type AnyTask } from "@/components/task/options";
import { TaskList, TaskRow } from "@/components/task/TaskRow";
import { Button, IconButton } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { AreaDot, Icon } from "@/components/ui/glyphs";
import { HeaderBar, Readout, SubBar } from "@/components/ui/PageHeader";
import { GroupHeader, useCollapsed } from "@/components/ui/SectionHeader";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { fmtDuration, fmtTime } from "@/lib/format";
import { useShortcut } from "@/lib/keys";
import { parseDate } from "@/lib/time";
import type { ScoredTask, Task } from "@/lib/types";
import { tasksUrl } from "@/lib/task-cache";
import { dayFrom, daysFromToday, mondayOf } from "../../_components/days";
import { RescheduleMenu } from "../../_components/Reschedule";
import { usePhone } from "@/lib/usePhone";
import { DisplayPopover } from "./DisplayPopover";
import { RankingLine, useTodayEvents } from "./RankingLine";
import { useDisplay } from "./useDisplay";
import { TasksUrlSync, useTasksUrl, VIEWS, type View } from "./useTasksUrl";
import { buildView, countOf, type Group } from "./views";

/*
 * Tasks (docs/DESIGN.md §5.2): the whole backlog in the engine's order, five views of it, search,
 * and the Logbook. List template; every row acts without leaving the list, and opens the task in
 * the Inspector. Data: the ranked list, done tasks for the Logbook, projects and courses for labels.
 */

const RANKED = "/api/tasks/ranked";

const VIEW_LABEL: Record<View, string> = {
  upnext: "Up next",
  today: "Today",
  upcoming: "Upcoming",
  projects: "Projects",
  logbook: "Logbook",
};

const isOpen = (t: Pick<Task, "status">) => t.status === "todo" || t.status === "in_progress";

/** The Logbook shows this many weeks (this one included), then "Show older" adds as many again. */
const LOGBOOK_WEEKS = 4;

/**
 * The first day the Logbook loads for `weeks` weeks (Monday to Sunday, this one included), a day
 * early: completed_at is UTC, so the window's first local morning is still in it east of UTC.
 */
function logbookSince(now: Date, weeks: number): string {
  return dayFrom(now, daysFromToday(mondayOf(dayFrom(now, 0)), now) - (weeks - 1) * 7 - 1);
}

/**
 * A group shows this many rows, then "Show 50 more" (J past the last row too): a ranked list's
 * value is at its top, and a few hundred rows would be thousands of elements kept mounted.
 */
const ROWS_SHOWN = 50;
/** A group only a little over the cap shows whole rather than end on "Show 4 more". */
const ROWS_SLACK = 10;

/** How long the search waits after a keystroke before asking the server for finished matches. */
const SEARCH_SETTLE_MS = 200;

/** `value` once it has stopped changing for `ms` (its first value at once), so "draft" asks once, not per letter. */
function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** Holds the ids shown last render, so a row completing in place stays until its choreography ends. */
function useShown(): [(t: AnyTask) => boolean, (ids: number[]) => void] {
  const [shown, setShown] = useState<readonly number[]>([]);
  const keep = (t: AnyTask) => shown.includes(t.id);
  const sync = (ids: number[]) => {
    if (ids.length !== shown.length || ids.some((id, i) => id !== shown[i])) setShown(ids);
  };
  return [keep, sync];
}

export function TasksView() {
  const { view, q, setView, setQuery } = useTasksUrl();
  const [display, setDisplay] = useDisplay();
  const [searchOpen, setSearchOpen] = useState(false);
  const searching = searchOpen || q !== "";
  const searchRef = useRef<HTMLInputElement>(null);
  const phone = usePhone();
  const now = useNow();
  const lookups = useTaskLookups();
  // Law 3, one primary per view: an open Inspector carries its own (Start focus), so New task steps down.
  const panelOpen = usePanel().kind != null;

  const ranked = useData<ScoredTask[]>(RANKED);
  const events = useTodayEvents(now);
  const [keep, syncShown] = useShown();
  const [logbookWeeks, setLogbookWeeks] = useState(LOGBOOK_WEEKS);
  // The Logbook loads the weeks it shows, and asks whether anything is older; a search reads every
  // finished task that matches (the server matches as views.ts does), so each view can count its
  // matches without downloading the whole history. It asks once the typing pauses, not per letter.
  const since = now ? logbookSince(now, logbookWeeks) : null;
  const searchingAll = q.trim() !== "";
  const sought = useSettled(q.trim(), SEARCH_SETTLE_MS);
  const wantsFinished = view === "logbook" || searchingAll;
  const finishedUrl = (status: "done" | "cancelled") =>
    !wantsFinished
      ? null
      : searchingAll
        ? sought
          ? tasksUrl({ status, q: sought })
          : null
        : since
          ? tasksUrl({ status, done_since: since })
          : null;
  const done = useData<Task[]>(finishedUrl("done"));
  const cancelled = useData<Task[]>(display.showCancelled ? finishedUrl("cancelled") : null);
  const olderProbe = useData<Task[]>(
    view === "logbook" && !searchingAll && since
      ? tasksUrl({ status: display.showCancelled ? ["done", "cancelled"] : "done", done_before: since, limit: 1 })
      : null,
  );
  // "Show older" keeps the weeks on screen while the longer window loads.
  const [heldDone, setHeldDone] = useState<Task[] | null>(null);
  if (done.data && done.data !== heldDone) setHeldDone(done.data);
  const doneList = done.data ?? (wantsFinished ? heldDone : null);

  const openSearch = () => {
    setSearchOpen(true);
    requestAnimationFrame(() => searchRef.current?.focus());
  };
  const closeSearch = () => {
    setQuery("");
    setSearchOpen(false);
  };
  useShortcut("page", "/", openSearch, { label: "Search tasks" });

  const searchButton = (
    <IconButton
      icon={Search}
      label="Search"
      kbd="/"
      aria-pressed={searching}
      onClick={searching ? () => searchRef.current?.focus() : openSearch}
    />
  );

  const today = now ? dayFrom(now, 0) : null;
  const finished = [...(doneList ?? []), ...(display.showCancelled ? (cancelled.data ?? []) : [])];
  const input =
    ranked.data && now
      ? { ranked: ranked.data, finished, lookups, now, order: display.order, showBlocked: display.showBlocked, query: q, keep }
      : null;
  const groups = input ? buildView(view, input) : null;
  syncShown(groups ? groups.flatMap((g) => g.tasks.map((t) => t.id)) : []);
  // The Logbook reads back the last four weeks, then "Show older"; a search shows every match.
  const paged = groups && view === "logbook" && !searchingAll ? groups.filter((g) => (g.weeksAgo ?? 0) < logbookWeeks) : groups;
  const older = groups && paged ? groups.length - paged.length + (olderProbe.data?.length ?? 0) : 0;
  // While searching, every view says how many tasks match; otherwise only Today carries a count.
  const counts = input ? Object.fromEntries(VIEWS.map((v) => [v, v === view && groups ? countOf(groups) : countOf(buildView(v, input))])) : null;

  const open = ranked.data?.filter(isOpen) ?? [];
  const estimated = open.reduce((sum, t) => sum + (t.estimate_min ?? 0), 0);
  const defaults: Partial<Task> | undefined = view === "today" && today ? { scheduled_for: today } : undefined;

  // The Logbook waits for its list rather than flash "Finished tasks appear here."
  const loading = (!groups && !ranked.error) || (view === "logbook" && !doneList && !done.error);
  const problem =
    ranked.error && !ranked.data
      ? { message: "Couldn't load tasks.", detail: ranked.error, onRetry: ranked.reload }
      : view === "logbook" && done.error && !done.data
        ? { message: "Couldn't load the Logbook.", detail: done.error, onRetry: done.reload }
        : null;

  return (
    <>
      <Suspense fallback={null}>
        <TasksUrlSync />
      </Suspense>
      <HeaderBar
        title="Tasks"
        // §5.2: open and estimated. What is for today is the Today view's count, right below.
        readouts={
          ranked.data && (
            <>
              <Readout value={open.length} label="open" />
              {estimated > 0 && <Readout value={fmtDuration(estimated)} label="estimated" />}
            </>
          )
        }
        // On phones the top bar has + for a new task, and search and Display sit beside the ranking line.
        actions={
          phone ? undefined : (
            <>
              {searchButton}
              <DisplayPopover display={display} onChange={setDisplay} />
              {/* The same surface as C and every other New task entry point: the palette (§3.5). */}
              <Button variant={panelOpen ? "secondary" : "primary"} icon={SquarePen} kbd="c" onClick={() => openPalette({ mode: "new-task" })}>
                New task
              </Button>
            </>
          )
        }
      />
      <SubBar end={phone || searching ? undefined : <RankingLine />}>
        {searching && (
          // One field on the content edge: the magnifier in its left padding, Close inside on the right.
          <Input
            wrapperClassName="flex-1 md:max-w-80"
            leading={<Icon icon={Search} />}
            trailing={<IconButton icon={X} label="Close search" kbd="escape" onClick={closeSearch} />}
            ref={searchRef}
            type="text"
            role="searchbox"
            enterKeyHint="search"
            data-page-search=""
            aria-label="Search tasks"
            placeholder="Title, project or course"
            value={q}
            autoFocus={searchOpen && !q}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                closeSearch();
              }
            }}
          />
        )}
        {/* While searching, every view shows how many tasks match (on phones the field takes the bar). */}
        {!(searching && phone) && (
          <Segmented
            label="View"
            size={searching ? "sm" : "md"}
            value={view}
            onChange={setView}
            options={VIEWS.map((v) => ({
              value: v,
              label: VIEW_LABEL[v],
              count: counts && (searching ? q !== "" : v === "today" && counts.today > 0) ? counts[v] : undefined,
            }))}
          />
        )}
      </SubBar>

      <div className="px-8 pt-4 pb-10 max-lg:px-6 max-md:px-4">
        <div className="mx-auto max-w-320">
          {phone && (
            <div className="-mt-1 mb-1 flex items-center gap-1">
              <RankingLine phone className="min-w-0 flex-1" />
              {searchButton}
              <DisplayPopover display={display} onChange={setDisplay} />
            </div>
          )}
          {view === "today" && events && now && <EventStrip events={events} now={now} />}
          {/* With nothing open, the page empty state's Add task stands alone. */}
          {view !== "logbook" && !problem && (open.length > 0 || !ranked.data) && <AddTaskRow defaults={defaults} />}
          {problem ? (
            <ErrorRow className="mt-2" message={problem.message} detail={problem.detail} onRetry={() => void problem.onRetry()} />
          ) : loading || !groups || !paged || !now ? (
            <ListSkeleton />
          ) : groups.length === 0 ? (
            <Empty
              view={view}
              query={q}
              hasOpen={open.length > 0}
              onClear={closeSearch}
              elsewhere={
                q && counts
                  ? VIEWS.filter((v) => v !== view && counts[v] > 0).map((v) => ({ view: v, count: counts[v] }))[0]
                  : undefined
              }
              onShow={setView}
            />
          ) : (
            <div className="mt-2 flex flex-col gap-6">
              {paged.map((g) => (
                <GroupBlock key={g.key} group={g} view={view} now={now} />
              ))}
              {older > 0 && (
                <div className={cx("flex flex-col items-start gap-1", paged.length > 0 && "-mt-3")}>
                  {paged.length === 0 && <p className="text-ui text-fg-3">Nothing finished in the last {logbookWeeks} weeks.</p>}
                  <Button variant="ghost" size="sm" flush="start" onClick={() => setLogbookWeeks((n) => n + LOGBOOK_WEEKS)}>
                    Show older
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/** One group: its sticky header (count, project dot and total, Reschedule or a collapse toggle) and its rows. */
function GroupBlock({ group: g, view, now }: { group: Group; view: View; now: Date }) {
  // Blocked starts closed, so its stored flag means "opened"; other groups store "collapsed".
  const [flag, toggle] = useCollapsed(`tasks:${view}:${g.collapse === "closed" ? `${g.key}:open` : g.key}`);
  const collapsed = g.collapse === "closed" ? !flag : g.collapse === "open" ? flag : false;
  const logbook = view === "logbook";
  const [limit, setLimit] = useState(ROWS_SHOWN);
  const rows = g.tasks.length > limit + ROWS_SLACK ? g.tasks.slice(0, limit) : g.tasks;
  const rest = g.tasks.length - rows.length;
  // A total over one estimate only repeats the row beneath it ("YouTube channel 45m" over "45m").
  const total = g.estimate && g.tasks.filter((t) => t.estimate_min).length > 1 ? g.estimate : 0;
  return (
    <section aria-label={g.title ?? VIEW_LABEL[view]}>
      {g.title && (
        <GroupHeader
          stickTo="subbar"
          title={g.title}
          // A Logbook day or week with one task needs no "1" beside it: the row is right there.
          count={logbook && g.tasks.length === 1 ? undefined : g.tasks.length}
          leading={g.area && view === "projects" ? <AreaDot area={g.area} size={8} /> : undefined}
          collapsed={collapsed}
          onToggle={g.collapse ? toggle : undefined}
          action={
            g.reschedule ? (
              <RescheduleMenu tasks={g.tasks} now={now} />
            ) : total ? (
              // Right-aligned over the c5 estimates it sums (c6 96px + 12px gap); phones have no c5.
              <span className="mr-27 text-meta text-fg-3 tabular max-md:mr-0">{fmtDuration(total)}</span>
            ) : undefined
          }
        />
      )}
      {!collapsed && (
        <TaskList
          label={g.title ?? VIEW_LABEL[view]}
          more={rest > 0 ? { label: `Show ${Math.min(rest, ROWS_SHOWN)} more`, run: () => setLimit((n) => n + ROWS_SHOWN) } : undefined}
        >
          {rows.map((t) => (
            // The Logbook reads back finished work: no strikethrough, the time it was done on phones
            // too, and the minutes it took in c5.
            <TaskRow
              key={t.id}
              task={t}
              density="compact"
              showContext={!g.hideContext}
              trailing={logbook ? "completed" : "auto"}
              strike={!logbook}
              spentMin={logbook ? (t.minutes_spent ?? null) : undefined}
            />
          ))}
        </TaskList>
      )}
    </section>
  );
}

/**
 * Today's events still to come above the Today view, one quiet line (§5.2); hidden once they have
 * all ended. On phones it wraps rather than clip an event.
 */
function EventStrip({ events, now }: { events: { id: number; title: string; start_at: string; end_at: string | null }[]; now: Date }) {
  const today = dayFrom(now, 0);
  const ahead = events.filter(
    (e) => e.start_at.length > 10 && e.start_at.startsWith(today) && (parseDate(e.end_at ?? e.start_at)?.getTime() ?? 0) > now.getTime(),
  );
  if (!ahead.length) return null;
  return (
    <p className="mb-2 flex h-8 items-center gap-x-4 overflow-hidden rounded-lg bg-sunk px-3 text-meta whitespace-nowrap text-fg-3 max-md:h-auto max-md:flex-wrap max-md:gap-y-1 max-md:py-1.5 max-md:whitespace-normal">
      {ahead.map((e) => (
        <span key={e.id} className="shrink-0 max-md:shrink">
          <span className="text-fg-2 tabular">{fmtTime(e.start_at)}</span> {e.title}
        </span>
      ))}
    </p>
  );
}

type EmptyProps = {
  view: View;
  query: string;
  hasOpen: boolean;
  onClear: () => void;
  /** Another view that has matches for the search, and how many. */
  elsewhere?: { view: View; count: number };
  onShow: (view: View) => void;
};

function Empty({ view, query, hasOpen, onClear, elsewhere, onShow }: EmptyProps) {
  if (query)
    return (
      <EmptyState
        size="section"
        className="mt-2"
        title={`No tasks match “${query}”.`}
        action={
          <span className="flex gap-1">
            <Button variant="ghost" size="sm" onClick={onClear}>
              Clear search
            </Button>
            {elsewhere && (
              <Button variant="ghost" size="sm" onClick={() => onShow(elsewhere.view)}>
                Show {elsewhere.count} in {VIEW_LABEL[elsewhere.view]}
              </Button>
            )}
          </span>
        }
      />
    );
  if (view === "logbook") return <EmptyState size="section" className="mt-2" title="Finished tasks appear here, grouped by day." />;
  if (!hasOpen)
    return (
      <EmptyState
        icon={CircleCheck}
        title="Nothing open."
        body="Add a task, or ask the assistant to break down a goal."
        action={
          <Button kbd="c" onClick={() => openPalette({ mode: "new-task" })}>
            Add task
          </Button>
        }
      />
    );
  return (
    <EmptyState
      size="section"
      className="mt-2"
      title={view === "today" ? "Nothing due today." : view === "upcoming" ? "Nothing scheduled ahead." : "Nothing here."}
    />
  );
}

/** First load: rows at their final height (36px). */
function ListSkeleton() {
  return (
    <div aria-hidden className="mt-2 flex flex-col gap-0.5">
      <Skeleton className="h-8 w-40" />
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className={cx("h-9 max-md:h-13", i % 3 === 1 ? "w-11/12" : "w-full")} />
      ))}
    </div>
  );
}

