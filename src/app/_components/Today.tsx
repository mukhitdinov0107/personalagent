"use client";

import { useState } from "react";
import { CalendarClock, Ellipsis, Info, MessageSquare, type LucideIcon } from "lucide-react";
import { AskButton } from "@/components/assistant/AskButton";
import { askAssistant, useAssistantOffline } from "@/components/assistant/store";
import { usePageCommands, type PaletteCommand } from "@/components/shell/CommandPalette";
import { useShell } from "@/components/shell/useShell";
import { ApprovalBanner } from "@/components/today/ApprovalBanner";
import { DaySpine, SPINE_INDENT } from "@/components/today/DaySpine";
import { NowBlock, NowBlockSkeleton, showsLead, useNowTaskId } from "@/components/today/NowBlock";
import { Button, IconButton } from "@/components/ui/Button";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { Popover } from "@/components/ui/Popover";
import { HeaderBar, Readout } from "@/components/ui/PageHeader";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { ErrorRow, Skeleton } from "@/components/ui/States";
import { StatLine } from "@/components/ui/Stats";
import { cx } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { hoursOf } from "@/lib/day";
import { fmtDuration } from "@/lib/format";
import type { Snapshot } from "@/lib/snapshot";
import { tasksUrl } from "@/lib/task-cache";
import type { ScoredTask, ShellData, Task } from "@/lib/types";
import { ComingUp, comingUpRows } from "./ComingUp";
import { dayFrom, isForToday, longDate, plannedMinutes, slotFor, waitsPastToday } from "./days";
import { HabitsRail } from "./HabitsRail";
import { ReviewTodayDialog } from "./ReviewTodayDialog";
import { SPINE_CAP, spineTaskIds } from "./spine";
import { UpNext, upNextGroups, useShownIds } from "./UpNext";
import { usePhone } from "@/lib/usePhone";
import { WorthALook } from "./WorthALook";

/*
 * Today (docs/DESIGN.md §5.1): what now, does it fit, and the shape of the day. Board template:
 * the spine with the Now block, Up next and Worth a look in the main column; Coming up, Habits
 * and Last 7 days in the 300px rail. Under 1040px of content (the pane, so 976px between its 32px
 * gutters; a 1280 window still has the rail) the board folds into one column in the order Now,
 * spine, Up next, Habits, Worth a look, Coming up, Last 7 days, real content first (sectionOrder).
 */

const DASHBOARD = "/api/dashboard";

// ---------- Header ----------

type VerbId = "plan" | "replan" | "review" | "weekly";
type Verb = { id: VerbId; command: string; label: string; icon: LucideIcon; ask?: { label: string; message: string; mode: string } };

const VERBS: Record<VerbId, Verb> = {
  plan: { id: "plan", command: "ask:plan", label: "Plan my day", icon: CalendarClock, ask: { label: "Plan my day", message: "Plan my day.", mode: "plan" } },
  replan: {
    id: "replan",
    command: "ask:replan",
    label: "Re-plan from now",
    icon: CalendarClock,
    ask: { label: "Re-plan from now", message: "Re-plan the rest of my day from now.", mode: "plan" },
  },
  // Opens the Review today dialog; the assistant is asked when it is submitted.
  review: { id: "review", command: "ask:review-today", label: "Review today", icon: MessageSquare },
  weekly: {
    id: "weekly",
    command: "ask:weekly",
    label: "Weekly review",
    icon: MessageSquare,
    ask: { label: "Weekly review", message: "Run my weekly review.", mode: "weekly" },
  },
};

function HeaderActions({ slot, rest, onRun }: { slot: Verb; rest: Verb[]; onRun: (v: Verb) => void }) {
  const offline = useAssistantOffline();
  return (
    <>
      {slot.ask ? (
        <AskButton size="sm" icon={slot.icon} ask={slot.ask}>
          {slot.label}
        </AskButton>
      ) : (
        <Button size="sm" icon={slot.icon} onClick={() => onRun(slot)}>
          {slot.label}
        </Button>
      )}
      <Menu label="More for today" placement="bottom-end" trigger={<IconButton icon={Ellipsis} label="More for today" />}>
        {rest.map((v) => (
          <MenuItem
            key={v.id}
            icon={v.icon}
            data-ask={v.ask ? "" : undefined}
            disabled={Boolean(v.ask) && offline}
            hint={v.ask && offline ? "Offline" : undefined}
            onSelect={() => onRun(v)}
          >
            {v.ask ? v.label : `${v.label}…`}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

/** The assistant's note on today's plan, in an Info popover beside the title (§3.3: never under it). */
function PlanNote({ summary }: { summary: string }) {
  return (
    <Popover label="About today's plan" width={300} trigger={<IconButton icon={Info} label="About today's plan" size="sm" />}>
      <p className="text-meta font-medium text-fg-2">Today&apos;s plan</p>
      <p className="mt-1 text-ui text-fg-2">{summary}</p>
    </Popover>
  );
}

// ---------- Page ----------

export function Today() {
  const { data: s, error, reload } = useData<Snapshot>(DASHBOARD);
  const shell = useShell();
  const now = useNow();
  const phone = usePhone();
  const [reviewing, setReviewing] = useState(false);

  const hasPlan = Boolean(s?.plan?.blocks.length);
  const slotId = now && s ? slotFor(now, hasPlan, hoursOf(s.profile)) : hasPlan ? "replan" : "plan";
  const verbs: Verb[] = [hasPlan ? VERBS.replan : VERBS.plan, VERBS.review, VERBS.weekly];
  const slot = VERBS[slotId];
  const rest = verbs.filter((v) => v.id !== slotId);
  const run = (v: Verb) => (v.ask ? askAssistant(v.ask) : setReviewing(true));

  // The same verbs in the palette and the phone's ⋯, replacing the built-in ones.
  usePageCommands(
    verbs.map(
      (v): PaletteCommand => ({
        id: v.command,
        group: "Ask the assistant",
        label: v.ask ? v.label : `${v.label}…`,
        icon: v.icon,
        run: () => run(v),
      }),
    ),
  );

  const today = now ? dayFrom(now, 0) : null;
  const dueCount =
    s && today ? s.dueToday.filter((t) => (t.status === "todo" || t.status === "in_progress") && isForToday(t, today)).length : 0;
  const planned = plannedMinutes(s?.plan?.blocks ?? []);

  return (
    <>
      <HeaderBar
        title="Today"
        info={s?.plan?.summary ? <PlanNote summary={s.plan.summary} /> : undefined}
        readouts={
          now && (
            <>
              <Readout value={longDate(now)} />
              {/* Overdue, due today or scheduled today, unless moved past today: the Tasks page's Today view. */}
              {dueCount > 0 && <Readout value={dueCount} label="for today" />}
              {planned > 0 && <Readout value={fmtDuration(planned)} label="planned" />}
            </>
          )
        }
        // On phones the top bar's ⋯ carries these verbs (usePageCommands), so the bar folds away.
        phoneActions={false}
        // The verb follows the plan, so it waits for the first load rather than change its label.
        actions={!s && !error ? undefined : <HeaderActions slot={slot} rest={rest} onRun={run} />}
      />
      <div className="px-8 pt-6 pb-10 max-lg:px-6 max-md:px-4 max-md:pt-4">
        <div className="@container mx-auto max-w-300">
          {s && now ? (
            <Board s={s} shell={shell} now={now} phone={phone} onReview={() => setReviewing(true)} />
          ) : error ? (
            <ErrorRow className={SPINE_INDENT} message="Couldn't load today." detail={error} onRetry={reload} />
          ) : (
            <TodaySkeleton />
          )}
        </div>
      </div>
      {s && now && <ReviewTodayDialog open={reviewing} onClose={() => setReviewing(false)} due={s.dueToday} now={now} />}
    </>
  );
}

/** Rail sections on md and up, while the board is one column, start at the spine's content edge. */
const RAIL_ONE_COLUMN = "md:@max-[975px]:pl-21";
const SECTION_GAP = "mt-10 max-md:mt-8";

type Section = "upNext" | "habits" | "worth" | "coming" | "last7";
/** Literal classes, so Tailwind generates them; the spine with the Now block is order-1. */
const ORDERS = ["order-2", "order-3", "order-4", "order-5", "order-6", "order-7"] as const;

/**
 * The one-column order (phones, a narrow pane; the grid ignores it): Up next, Habits, Worth a look,
 * Coming up, Last 7 days (§5.1). Real content comes first: with nothing in Up next, Coming up's hard
 * dates move up under the Now block, and a Habits section with no habits drops to just above Last 7 days.
 */
export function sectionOrder({ upNext, habits }: { upNext: boolean; habits: boolean }): Record<Section, string> {
  const sequence: Section[] = [
    "upNext",
    ...(upNext ? [] : (["coming"] as const)),
    ...(habits ? (["habits"] as const) : []),
    "worth",
    ...(upNext ? (["coming"] as const) : []),
    ...(habits ? [] : (["habits"] as const)),
    "last7",
  ];
  return Object.fromEntries(sequence.map((k, i) => [k, ORDERS[i]])) as Record<Section, string>;
}

function Board({
  s,
  shell,
  now,
  phone,
  onReview,
}: {
  s: Snapshot;
  shell: ShellData | null;
  now: Date;
  phone: boolean;
  onReview: () => void;
}) {
  // Not today means not on Today: a task moved to a later day (overdue or not) leaves the Now block,
  // its What fits list, the spine's free-window lists and Up next until its day comes.
  const today = dayFrom(now, 0);
  const onToday = (t: ScoredTask) => !waitsPastToday(t, today);
  const day: Snapshot = { ...s, topTasks: s.topTasks.filter(onToday), dueToday: s.dueToday.filter(onToday) };
  const nowTaskId = useNowTaskId(day);
  const [keep, syncShown] = useShownIds();
  // Each task appears once on the page: the Now block, a spine row, or a row in Up next.
  const inSpine = spineTaskIds(day, now, nowTaskId, phone ? SPINE_CAP.phone : SPINE_CAP.desktop);
  const groups = upNextGroups(day, { nowTaskId, now, cap: phone ? 5 : 6, keep, exclude: inSpine });
  const rowIds = [...groups.overdue, ...groups.today, ...groups.later].map((t) => t.id);
  syncShown(rowIds);
  const onPage = new Set([...rowIds, ...inSpine]);
  if (nowTaskId != null) onPage.add(nowTaskId);
  // The graded item the Now block leads with (lib/lead) is its row there, not again in Coming up.
  const leadId = showsLead(day, nowTaskId, shell?.doneToday ?? 0, now) ? (day.lead?.id ?? null) : null;
  const coming = comingUpRows(day, onPage, now, phone ? 5 : 6, leadId);
  // What a Coming up row already says, so Worth a look doesn't say it again (law 5): a video's
  // stage, and a course's "need 75.4% average".
  const contentShown = new Set(coming.flatMap((r) => (r.contentId != null ? [r.contentId] : [])));
  const gradeShown = new Set(coming.flatMap((r) => (r.needCourseId != null ? [r.needCourseId] : [])));
  const { data: sources } = useData<{ id: number; name: string; last_synced: string | null; url: string }[]>("/api/data/calendar_sources");
  const pending = shell ? shell.inbox.pending : s.pending.length;
  const tasks = [...day.topTasks, ...day.dueToday.filter((t) => !day.topTasks.some((x) => x.id === t.id))];
  // A planned task finished today has left the open lists: the done list checks its spine row
  // (Earlier today included) after a reload, as Calendar and the Logbook show it.
  const plannedIds = new Set((s.plan?.blocks ?? []).flatMap((b) => (b.task_id != null ? [b.task_id] : [])));
  // Only the planned tasks, not every finished task ever (lib/data-query ids).
  const { data: finished } = useData<Task[]>(plannedIds.size > 0 ? tasksUrl({ status: "done", ids: [...plannedIds].sort((a, b) => a - b) }) : null);
  const doneTaskIds = finished?.filter((t) => plannedIds.has(t.id)).map((t) => t.id);
  const showUpNext = s.openTaskCount > 0 || rowIds.length > 0;
  const order = sectionOrder({ upNext: showUpNext, habits: s.habits.length > 0 });

  return (
    <div className="flex flex-col @min-[976px]:grid @min-[976px]:grid-cols-[minmax(0,1fr)_48px_300px] @min-[976px]:items-start">
      <div className="contents @min-[976px]:col-start-1 @min-[976px]:row-start-1 @min-[976px]:block @min-[976px]:min-w-0">
        <DaySpine
          className="order-1"
          events={s.events}
          plan={s.plan}
          tasks={tasks}
          doneTaskIds={doneTaskIds}
          hours={hoursOf(s.profile)}
          doneToday={shell?.doneToday ?? 0}
          nowTaskId={nowTaskId}
          sources={sources ?? undefined}
          banner={pending > 0 ? <ApprovalBanner count={pending} /> : undefined}
        >
          <NowBlock snapshot={day} onReviewToday={onReview} />
        </DaySpine>
        {showUpNext && (
          <UpNext
            className={cx(order.upNext, SECTION_GAP, SPINE_INDENT)}
            snapshot={day}
            now={now}
            openCount={shell?.counts.tasks ?? s.openTaskCount}
            groups={groups}
          />
        )}
        <WorthALook
          className={cx(order.worth, SECTION_GAP, SPINE_INDENT)}
          snapshot={day}
          now={now}
          contentShown={contentShown}
          gradeShown={gradeShown}
          leadShown={leadId != null}
        />
      </div>
      <div className="contents @min-[976px]:col-start-3 @min-[976px]:row-start-1 @min-[976px]:block">
        <ComingUp className={cx(order.coming, SECTION_GAP, "@min-[976px]:mt-0", RAIL_ONE_COLUMN)} rows={coming} now={now} />
        <HabitsRail className={cx(order.habits, SECTION_GAP, RAIL_ONE_COLUMN)} />
        <LastSevenDays className={cx(order.last7, SECTION_GAP, RAIL_ONE_COLUMN)} s={s} />
      </div>
    </div>
  );
}

/**
 * The rolling week the snapshot counts (done and added since this time last week, workouts on the
 * last seven days), named for what it is: Habits' "0 of 3 this week" counts from Monday, and Review
 * calls the same span "Last 7 days".
 */
function LastSevenDays({ s, className }: { s: Snapshot; className?: string }) {
  const workouts = s.fitness.workoutsThisWeek;
  return (
    <section aria-labelledby="last-7-days-title" className={className}>
      <SectionHeader id="last-7-days-title" title="Last 7 days" link={{ label: "Open Review", href: "/analytics" }} />
      <StatLine
        items={[
          { value: s.stats.completed, label: "done" },
          { value: s.stats.created, label: "added" },
          { value: workouts, label: workouts === 1 ? "workout" : "workouts" },
        ]}
      />
    </section>
  );
}

/** First load (§5.1 States): the Now block's outline and bars, then four spine rows, at their final sizes. */
function TodaySkeleton() {
  return (
    <div aria-hidden className="@min-[976px]:grid @min-[976px]:grid-cols-[minmax(0,1fr)_48px_300px]">
      <div className={cx("min-w-0", SPINE_INDENT)}>
        <Skeleton className="mb-2 h-7 w-56" />
        <NowBlockSkeleton className="mt-3.5" />
        <div className="mt-3 flex flex-col gap-1">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-11" />
          ))}
        </div>
      </div>
    </div>
  );
}

