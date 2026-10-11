"use client";

// Dev-only specimens for the Today composites, mounted on /kit/composites#today. Every specimen
// runs on fixed sample data and inert actions (toasts only): nothing here writes, starts a session
// or asks the assistant. Widths match the real Today column at 1440: spine 788px, Now block 704px.

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AssistantProvider } from "@/components/assistant/store";
import { EventDetails, EventPopover, type PopoverEvent } from "@/components/calendar/EventPopover";
import { taskActions } from "@/components/task/actions";
import { TaskList, TaskRow } from "@/components/task/TaskRow";
import { Button } from "@/components/ui/Button";
import { GroupHeader, SectionHeader } from "@/components/ui/SectionHeader";
import { toast } from "@/components/ui/Toast";
import { cx, quoted, raisedPlane } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import { fmtDuration } from "@/lib/format";
import { freeWindow, planCommitments } from "@/lib/freewindow";
import type { LeadItem } from "@/lib/lead";
import { isoDate } from "@/lib/time";
import type { CalendarEvent, PlanBlock, ScoredTask } from "@/lib/types";
import { TodayActionsProvider, type TodayActions } from "./actions";
import { ApprovalBanner } from "./ApprovalBanner";
import { DaySpine } from "./DaySpine";
import { computeFit, type FitInput } from "./fit";
import { FitsContent, FitsPopover } from "./FitsPopover";
import { FitStrip } from "./FitStrip";
import { NowBlock, NowBlockSkeleton, type NowShell, type NowSnapshot } from "./NowBlock";
import { RankingContent } from "./RankingPopover";

// ---------- Sample data: Thursday, October 8, 2026 ----------

const DAY = "2026-10-08";
const TOMORROW = "2026-10-09";
const at = (hm: string, day = DAY) => new Date(`${day}T${hm}`);
const HOURS = { workday_start: "09:00", workday_end: "22:00" };

function task(id: number, title: string, over: Partial<ScoredTask> = {}): ScoredTask {
  return {
    id,
    title,
    description: null,
    project_id: null,
    goal_id: null,
    course_id: null,
    assessment_id: null,
    category: null,
    priority: 3,
    deadline: null,
    scheduled_for: null,
    estimate_min: 30,
    difficulty: null,
    energy: null,
    status: "todo",
    depends_on: null,
    recurrence: null,
    ai_notes: null,
    reschedule_count: 0,
    started_at: null,
    completed_at: null,
    created_at: "2026-10-01 09:00:00",
    updated_at: "2026-10-01 09:00:00",
    score: 50,
    reasons: [],
    blocked: false,
    project_name: null,
    goal_title: null,
    course_name: null,
    ...over,
  };
}

const T = {
  csc: task(9002, "Study CSC — Chapter 5 (BSTs)", {
    estimate_min: 50,
    priority: 2,
    deadline: "2026-10-12",
    course_id: 2,
    course_name: "CSC 263",
    reasons: ["due in 4 days", "moves “Graduate successfully”", "30% of CSC 263 grade"],
  }),
  email: task(9009, "Email Prof. Lee about midterm coverage", {
    estimate_min: 10,
    deadline: "2026-10-09",
    course_name: "CSC 263",
    reasons: ["due tomorrow"],
  }),
  mat: task(9004, "Review eigenvalue problems for MAT quiz", {
    estimate_min: 40,
    deadline: "2026-10-10",
    course_name: "MAT 223",
    reasons: ["due in 2 days", "15% of MAT 223 grade"],
  }),
  startup: task(9007, "Start startup validation: list 5 potential customers", {
    estimate_min: 20,
    reschedule_count: 4,
    project_name: "ZamonPrep",
    reasons: ["moves “Build a profitable startup”", "deferred 4×"],
  }),
  vllm: task(9005, "Set up vLLM locally", {
    estimate_min: 60,
    reschedule_count: 2,
    project_name: "AI Engineering",
    reasons: ["unblocks 1 task"],
  }),
  gym: task(9010, "Gym — upper body", { estimate_min: 60, reasons: ["scheduled for today"] }),
  memo: task(9012, "Write the literature review for the ZamonPrep investor memo and send it to Dilnoza for comments", {
    estimate_min: 90,
    deadline: "2026-10-09",
    project_name: "ZamonPrep",
    reasons: ["due tomorrow", "moves “Build a profitable startup”"],
  }),
  hash: task(9003, "CSC A2 — implement hash table", { estimate_min: 120, deadline: "2026-10-17", reasons: ["30% of CSC 263 grade"] }),
  script: task(9013, "Script first YouTube video", { estimate_min: 60, project_name: "YouTube", reasons: ["scheduled for today"] }),
  reply: task(9014, "Reply to Dilnoza about the Friday investor call", { estimate_min: 5, project_name: "ZamonPrep", reasons: ["due today"] }),
};

function event(id: number, title: string, start: string, end: string, kind = "class", over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id,
    title,
    start_at: start.length === 5 ? `${DAY}T${start}` : start,
    end_at: end.length === 5 ? `${DAY}T${end}` : end,
    location: null,
    kind,
    notes: null,
    source_id: null,
    uid: null,
    created_at: "2026-10-01 09:00:00",
    ...over,
  };
}

const E = {
  standup: event(9101, "ZamonPrep standup", "08:30", "08:45", "startup"),
  lecture: event(9102, "CSC 263 lecture", "10:00", "11:30", "class", { location: "BA 1170", notes: "Bring the BST worksheet." }),
  tutorial: event(9103, "MAT 223 tutorial", "14:00", "15:00", "class", { location: "SS 2135" }),
  coffee: event(9104, "Coffee with Aziz", "17:30", "18:15", "event", { source_id: 1, location: "Balzac's, Reference Library" }),
  tomorrow: event(9105, "CSC 263 lecture", `${TOMORROW}T10:00`, `${TOMORROW}T11:30`, "class", { location: "BA 1170" }),
};
const DAY_EVENTS = [E.standup, E.lecture, E.tutorial, E.coffee, E.tomorrow];
const SOURCES = [{ id: 1, name: "Google Calendar" }];

/**
 * A dashboard snapshot at `now`. The free window is computed as the server does (profile.ts
 * currentFreeWindow): the events, the plan's commitments, and its later blocks of open tasks.
 */
function snap(now: Date, over: Partial<NowSnapshot> = {}): NowSnapshot {
  const events = over.events ?? DAY_EVENTS;
  const tasks = over.topTasks ?? [T.csc, T.email, T.mat, T.startup, T.vllm, T.gym];
  const held = planCommitments(over.plan?.blocks, DAY, now, (id) => !tasks.some((t) => t.id === id));
  const window = freeWindow([...events, ...held], now, HOURS);
  return {
    next: tasks.find((t) => !t.blocked && !t.shelved) ?? null,
    topTasks: tasks,
    plan: null,
    events,
    freeWindow: window,
    availableMin: window?.minutes ?? null,
    day: { date: DAY, energy: null, available_min: null, available_until: null },
    profile: { name: "", about: "", workday_start: "09:00", workday_end: "22:00", deep_work: "morning", session_min: 60 },
    deadlines: [{ kind: "assessment", id: 1, title: "Quiz: Quiz 3", due: "2026-10-10T13:00", context: "MAT 223", weight: 5 }],
    goals: [],
    openTaskCount: tasks.length,
    focus: null,
    ...over,
  };
}

const plan = (blocks: PlanBlock[]) => ({ id: 1, date: DAY, blocks, summary: null, created_at: "2026-10-08 08:00:00" });

/** The graded item a syllabus-first week leads with (lib/lead): a 20% project due Sunday night, never planned. */
const LEAD: LeadItem = {
  id: 19,
  title: "Project 1: Interactive System with Pygame",
  kind: "project",
  course_id: 5,
  course: "CCT211",
  course_title: "CCT211 Fundamentals of User Interface Programming",
  due: "2026-10-11T23:59",
  window: null,
  weight: 20,
  need_min: 1050,
  free_min: 1200,
  prep: { planned: false, open: 0, done: 0, waiting: 0, next: null },
  plannable: true,
  points: 61.7,
};

const SHELL: NowShell = { focus: null, doneToday: 2, hasApiKey: true };

function session(taskId: number, startedAt: Date, planned: number | null, title: string) {
  return {
    id: 1,
    task_id: taskId,
    project_id: null,
    label: title,
    planned_min: planned,
    started_at: startedAt.toISOString(),
    ended_at: null,
    minutes: null,
    outcome: null,
    task_title: title,
  };
}

// ---------- Inert actions ----------

const note = { detail: "Specimen only, nothing was saved." };

function demoActions(): TodayActions {
  return {
    complete: (t) => toast(`Completed ${quoted(t.title)}`, { ...note, actions: [{ label: "Undo", onClick: () => {} }] }),
    defer: (t, when = 1) =>
      toast(when === 1 ? "Not today." : `Scheduled ${quoted(t.title)}`, { ...note, actions: [{ label: "Undo", onClick: () => {} }] }),
    startFocus: (t, minutes) => toast(`Started ${fmtDuration(minutes ?? t.estimate_min, "sentence")} on ${quoted(t.title)}`, note),
    completeFocus: (t) => toast(`Completed ${quoted(t.title)}`, note),
    stopFocus: () => toast("Stopped the session", note),
    breakDown: (t) => toast(`The assistant would break down ${quoted(t.title)}`, note),
    ask: (r) => toast(`The assistant would answer “${r.label}”`, note),
    openTask: (id) => toast(`Would open task ${id} in the Inspector`, note),
    openInbox: () => toast("Would open the Inbox", note),
    newTask: () => toast("Would open New task", note),
    planPrep: async (_, name) => void toast(`Would plan prep for ${name}`, note),
    markItemDone: (item) => toast(`Would mark ${quoted(item.title)} done`, note),
    loadSample: () => toast("Would load sample data", note),
    deleteEvent: (e) => toast(`Deleted ${quoted(e.title)}`, { ...note, actions: [{ label: "Undo", onClick: () => {} }] }),
    setDay: (patch) => toast(`Would save ${Object.keys(patch).join(" and ").replace("available_min", "free time")}`, note),
  };
}

const demoTaskActions: typeof taskActions = {
  ...taskActions,
  complete: (t) => {
    toast(`Completed ${quoted(t.title)}`, note);
    return { undo: () => {} };
  },
  defer: async () => void toast("Not today.", note),
  startFocus: async () => void toast("Would start focus", note),
  reopen: async () => undefined,
  remove: () => void toast("Would delete", note),
  cancel: async () => undefined,
  update: async () => true,
  create: async () => null,
  breakDown: () => void toast("The assistant would break it down", note),
};

// ---------- Layout helpers ----------

function Spec({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx("min-w-0", className)}>
      <p className="mb-2 text-meta text-fg-3">{label}</p>
      {children}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10 first:mt-2">
      <h3 className="mb-3 text-ui font-semibold text-fg-2">{title}</h3>
      <div className="flex flex-col gap-8">{children}</div>
    </section>
  );
}

/** The Now block's real width in Today's main column at 1440 (788 − 84). */
const NOW_W = "w-full max-w-176";
/** Today's main column at 1440. */
const SPINE_W = "w-full max-w-197";

// ---------- Now block ----------

/** A session that started 23 minutes before the page opened, so its timer ticks for real. */
function LiveFocusNow() {
  const live = useNow(1000);
  // Read from the live clock on the client; the server has no clock to read.
  const [opened, setOpened] = useState<number | null>(null);
  if (live && opened == null) setOpened(live.getTime());
  if (!live || opened == null) return <NowBlockSkeleton />;
  const start = new Date(opened - 23 * 60_000 - 14_000);
  const lecture = event(9201, "CSC 263 lecture", fmtLocal(new Date(opened + 37 * 60_000)), fmtLocal(new Date(opened + 127 * 60_000)));
  return (
    <NowBlock
      shortcuts={false}
      now={live}
      shell={{ ...SHELL, focus: session(T.csc.id, start, 50, T.csc.title) }}
      snapshot={snap(live, { events: [lecture], topTasks: [{ ...T.csc, status: "in_progress" }] })}
    />
  );
}

function NowSpecimens() {
  const s913 = snap(at("09:13"));
  const noLecture = [E.tutorial, E.tomorrow];
  const afternoon = [E.standup, E.lecture, E.tutorial, E.tomorrow];

  return (
    <Group title="Now block">
      <Spec label="Default: fits before the next commitment (09:13, 40 min task, 47 min free)" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("09:13")} shell={SHELL} snapshot={{ ...s913, topTasks: [T.mat, T.csc], next: T.mat }} />
      </Spec>
      <Spec label="Overrun: trimmed primary, floor((47 − 2) / 5) × 5 = 45 min, and the warn line" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("09:13")} shell={SHELL} snapshot={s913} />
      </Spec>
      <Spec label="Overrun at the trim floor: 12 min free, floor((12 − 2) / 5) × 5 = 10, so Start 10 min; ⋯ keeps Start full" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("09:48")} shell={SHELL} snapshot={snap(at("09:48"))} />
      </Spec>
      <Spec label="Too short to trim (09:53, 7 min free): the primary starts the first task that fits, as What fits now lists it; ⋯ has Start full 50 min" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("09:53")}
          shell={SHELL}
          snapshot={snap(at("09:53"), { topTasks: [T.csc, T.email, T.reply, T.mat], next: T.csc })}
        />
      </Spec>
      <Spec label="Too short to trim and nothing fits (09:53, 7 min free): 5 minutes of the Now task, never the full length" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("09:53")} shell={SHELL} snapshot={snap(at("09:53"))} />
      </Spec>
      <Spec label="Plan wins for the current block (09:00–10:00); the engine's top task waits in Up next" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("09:13")}
          shell={SHELL}
          snapshot={{ ...s913, plan: plan([{ start: "09:00", end: "10:00", title: T.email.title, kind: "task", task_id: T.email.id }]) }}
        />
      </Spec>
      <Spec label="Plan slot nearly over (09:50, 10 min left of 09:00–10:00): under 15 min the slot no longer leads, so the eyebrow ranks it" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("09:50")}
          shell={SHELL}
          snapshot={{
            ...snap(at("09:50")),
            plan: plan([{ start: "09:00", end: "10:00", title: T.email.title, kind: "task", task_id: T.email.id }]),
          }}
        />
      </Spec>
      <Spec label="A later plan block ends the free time (18:15, Script first YouTube video planned at 19:00): 45 min, trimmed to 40" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("18:15")}
          shell={SHELL}
          snapshot={snap(at("18:15"), {
            topTasks: [T.vllm, T.script],
            next: T.vllm,
            plan: plan([{ start: "19:00", end: "20:00", title: T.script.title, kind: "task", task_id: T.script.id }]),
          })}
        />
      </Spec>
      <Spec
        label="Its own later slot (18:15, the Now task is the one planned at 19:00): the ranking's window stops there, starting now frees it, so the eyebrow names the slot and the card shows one free time"
        className={NOW_W}
      >
        <NowBlock
          shortcuts={false}
          now={at("18:15")}
          shell={SHELL}
          snapshot={snap(at("18:15"), {
            topTasks: [T.script, T.vllm],
            next: T.script,
            plan: plan([{ start: "19:00", end: "20:00", title: T.script.title, kind: "task", task_id: T.script.id }]),
          })}
        />
      </Spec>
      <Spec label="In progress, not focusing: Resume" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("09:13")}
          shell={SHELL}
          snapshot={{ ...s913, topTasks: [{ ...T.csc, status: "in_progress" }], next: { ...T.csc, status: "in_progress" } }}
        />
      </Spec>
      <Spec label="Focus running (live): elapsed solid accent, the rest of the plan outlined, Complete and Stop" className={NOW_W}>
        <LiveFocusNow />
      </Spec>
      <Spec label="Focus past plan (10:06, started 09:12 for 50 min): over by 4 min, ran into the lecture" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("10:06")}
          shell={{ ...SHELL, focus: session(T.csc.id, at("09:12"), 50, T.csc.title) }}
          snapshot={snap(at("10:06"), { topTasks: [{ ...T.csc, status: "in_progress" }] })}
        />
      </Spec>
      <Spec label="Avoidance (deferred 4 times): the only place Start 10 min lives" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("09:13")} shell={SHELL} snapshot={{ ...s913, topTasks: [T.startup], next: T.startup }} />
      </Spec>
      <Spec label="Deferred twice: open Not today's menu for the footnote “This will be deferral 3.”" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("09:13")} shell={SHELL} snapshot={{ ...s913, topTasks: [T.vllm], next: T.vllm }} />
      </Spec>
      <Spec label="No commitment before the workday ends" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("15:10")}
          shell={SHELL}
          snapshot={snap(at("15:10"), { events: afternoon, topTasks: [T.vllm], next: T.vllm })}
        />
      </Spec>
      <Spec label="Gap over 240 min: the commitment is not drawn, the sentence carries its time" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("09:13")} shell={SHELL} snapshot={snap(at("09:13"), { events: noLecture })} />
      </Spec>
      <Spec label="In an event now (10:40, lecture until 11:30): the block waits for the next free window" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("10:40")} shell={SHELL} snapshot={snap(at("10:40"), { topTasks: [T.mat], next: T.mat })} />
      </Spec>
      <Spec label="Set by hand, with energy: “Ranked for 1 h, set by you, and low energy”" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("09:13")}
          shell={SHELL}
          snapshot={{
            ...s913,
            topTasks: [T.email, T.csc],
            next: T.email,
            day: { date: DAY, energy: "low", available_min: 60, available_until: `${DAY}T10:00` },
            availableMin: 60,
          }}
        />
      </Spec>
      <Spec label="Two-line title (the fold budget's case)" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("09:13")} shell={SHELL} snapshot={{ ...s913, topTasks: [T.memo], next: T.memo }} />
      </Spec>
      <AssistantProvider offline>
        <Spec label="Assistant offline: Break it down and Why this one? are disabled in the More actions menu" className={NOW_W}>
          <NowBlock shortcuts={false} now={at("09:13")} shell={{ ...SHELL, hasApiKey: false }} snapshot={s913} />
        </Spec>
      </AssistantProvider>
      <Spec label="After the workday (22:20): no strip, Start steps down to secondary" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("22:20")} shell={SHELL} snapshot={snap(at("22:20"), { topTasks: [T.vllm], next: T.vllm })} />
      </Spec>
      <Spec label="Before the workday (07:30): the first pick for when the day starts, ranked for the first window from 09:00" className={NOW_W}>
        <NowBlock shortcuts={false} now={at("07:30")} shell={SHELL} snapshot={snap(at("07:30"))} />
      </Spec>
      <Spec label="All done: the title drops to text-title, the next hard date, Review today" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("16:20")}
          shell={{ ...SHELL, doneToday: 5 }}
          onReviewToday={() => toast("Would open Review today", note)}
          snapshot={snap(at("16:20"), { topTasks: [], next: null, openTaskCount: 0 })}
        />
      </Spec>
      <Spec label="First run: a truly empty database, so Load sample data shows" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("09:13")}
          shell={{ ...SHELL, doneToday: 0 }}
          snapshot={snap(at("09:13"), { topTasks: [], next: null, openTaskCount: 0, deadlines: [], sample: { empty: true, loaded: false } })}
        />
      </Spec>
      <Spec label="Next graded item: no tasks, syllabi imported; the 20% project leads the 1.36% lab due sooner, with Plan prep" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("15:00")}
          shell={{ ...SHELL, doneToday: 0 }}
          snapshot={snap(at("15:00"), { topTasks: [], next: null, openTaskCount: 0, lead: LEAD })}
        />
      </Spec>
      <Spec label="Next graded item, planned: the prep that's left, the next step's day, Add task toward it" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("15:00")}
          shell={{ ...SHELL, doneToday: 0 }}
          snapshot={snap(at("15:00"), {
            topTasks: [],
            next: null,
            openTaskCount: 3,
            lead: { ...LEAD, need_min: 600, plannable: false, prep: { planned: true, open: 0, done: 2, waiting: 4, next: TOMORROW } },
          })}
        />
      </Spec>
      <Spec label="Goals but no tasks (setup filed none): break the top goal into next actions" className={NOW_W}>
        <NowBlock
          shortcuts={false}
          now={at("09:13")}
          shell={{ ...SHELL, doneToday: 0 }}
          snapshot={snap(at("09:13"), {
            topTasks: [],
            next: null,
            openTaskCount: 0,
            deadlines: [],
            goals: [
              {
                id: 1,
                title: "Sign 2 paying schools",
                description: null,
                area: "business",
                priority: 1,
                status: "active",
                progress: 0,
                target_date: null,
                parent_id: null,
                created_at: "2026-10-01 09:00:00",
                updated_at: "2026-10-01 09:00:00",
              },
            ],
          })}
        />
      </Spec>
      <Spec label="First load: skeleton at the block's final size" className={NOW_W}>
        <SkeletonCheck s913={s913} />
      </Spec>
      <Spec label="Interactive: Done holds Undo for 1.5s, then crossfades; Not today and Skip move on" className={NOW_W}>
        <InteractiveNow />
      </Spec>
    </Group>
  );
}

/**
 * The skeleton beside the default block it stands in for; the readout measures both, so a change
 * to either that would make Today jump on first load shows here.
 */
function SkeletonCheck({ s913 }: { s913: NowSnapshot }) {
  const skeleton = useRef<HTMLDivElement>(null);
  const block = useRef<HTMLDivElement>(null);
  const [heights, setHeights] = useState<[number, number] | null>(null);
  useLayoutEffect(() => {
    const a = skeleton.current;
    const b = block.current;
    if (!a || !b) return;
    const measure = () => setHeights([Math.round(a.getBoundingClientRect().height), Math.round(b.getBoundingClientRect().height)]);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(a);
    observer.observe(b);
    return () => observer.disconnect();
  }, []);
  const same = heights && heights[0] === heights[1];
  return (
    <div className="flex flex-col gap-3">
      <div ref={skeleton}>
        <NowBlockSkeleton />
      </div>
      <div ref={block}>
        <NowBlock shortcuts={false} now={at("09:13")} shell={SHELL} snapshot={{ ...s913, topTasks: [T.mat, T.csc], next: T.mat }} />
      </div>
      <p className="text-meta text-fg-3 tabular" data-skeleton-check={heights ? (same ? "match" : "mismatch") : undefined}>
        {!heights
          ? "Not measured yet."
          : same
            ? `Skeleton and default block are both ${heights[0]}px tall.`
            : `Skeleton is ${heights[0]}px, the default block ${heights[1]}px: Today would jump ${Math.abs(heights[0] - heights[1])}px.`}
      </p>
    </div>
  );
}

/** Done, Not today and Skip change the list, so the block crossfades to the next task. */
function InteractiveNow() {
  const [tasks, setTasks] = useState([T.email, T.mat, T.csc, T.gym]);
  const [actions] = useState<Partial<TodayActions>>(() => {
    const base = demoActions();
    const drop = (t: { id: number }) => setTasks((list) => list.filter((x) => x.id !== t.id));
    return {
      complete: (t) => {
        base.complete(t);
        drop(t);
      },
      defer: (t, when) => {
        base.defer(t, when);
        drop(t);
      },
    };
  });
  const s = snap(at("09:13"), { topTasks: tasks, next: tasks[0] ?? null, openTaskCount: tasks.length });
  return (
    <TodayActionsProvider value={actions}>
      <NowBlock now={at("09:13")} shell={{ ...SHELL, doneToday: 4 - tasks.length + 2 }} snapshot={s} onReviewToday={() => setTasks([T.email, T.mat, T.csc, T.gym])} />
      <p className="mt-2 text-meta text-fg-3">This one also answers F, X, T and W. Review today resets it.</p>
    </TodayActionsProvider>
  );
}

const fmtLocal = (d: Date) => `${isoDate(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

// ---------- Fit strip ----------

function StripCase({ label, input }: { label: string; input: FitInput }) {
  const fit = computeFit(input);
  if (!fit) return null;
  return (
    <Spec label={label}>
      <div className="flex flex-wrap items-start gap-x-10 gap-y-4">
        <div className="w-160 max-w-full">
          <FitStrip fit={fit} />
          {fit.warning && <p className="mt-1.5 text-meta text-warn">{fit.warning}</p>}
        </div>
        <div className="w-81.5 max-w-full">
          <FitStrip fit={fit} />
        </div>
      </div>
      <p className="mt-2 max-w-160 text-meta text-fg-3">{fit.aria}</p>
    </Spec>
  );
}

function StripSpecimens() {
  const events = [E.lecture, E.tutorial];
  const win = (now: Date, list = events) => freeWindow(list, now, HOURS);
  const overlap = [event(9301, "Coffee with Sam", "15:00", "15:30", "event"), event(9302, "ZamonPrep investor call", "15:15", "16:00", "startup")];
  const evening = [event(9303, "Script first YouTube video", "19:00", "19:45", "task"), event(9304, "ECO 101 evening lecture", "19:15", "20:15")];
  const conference = [event(9305, "Conference", "10:00", "15:00", "event"), event(9306, "Dinner with Aziz", "17:00", "18:00", "event")];
  return (
    <Group title="Fit strip (640px, the Now block's inner width at 1440, and 326px on a phone)">
      <StripCase label="Fits: 40 min proposed, 47 min free" input={{ now: at("09:13"), title: T.mat.title, estimate: 40, window: win(at("09:13")), events, hours: HOURS }} />
      <StripCase label="Overrun: the part past 10:00 turns dashed warn" input={{ now: at("09:13"), title: T.csc.title, estimate: 50, window: win(at("09:13")), events, hours: HOURS }} />
      <StripCase
        label="In an event (10:40, lecture until 11:30): busy from the left edge, the proposed block waits for its 11:30 tick"
        input={{ now: at("10:40"), title: T.mat.title, estimate: 40, window: win(at("10:40")), events, hours: HOURS }}
      />
      <StripCase
        label="A commitment without a course code keeps its title when it fits whole"
        input={{ now: at("16:50"), title: T.email.title, estimate: 15, window: win(at("16:50"), [E.coffee]), events: [E.coffee], hours: HOURS }}
      />
      <StripCase
        label="Gap over 240 min: no commitment drawn"
        input={{ now: at("09:13"), title: T.vllm.title, estimate: 60, window: win(at("09:13"), [E.tutorial]), events: [E.tutorial], hours: HOURS }}
      />
      <StripCase
        label="Overlapping commitments (14:40, coffee 15:00–15:30 and a call 15:15–16:00): two half-height lanes, a tick for each start"
        input={{ now: at("14:40"), title: T.email.title, estimate: 15, window: win(at("14:40"), overlap), events: overlap, hours: HOURS }}
      />
      <StripCase
        label="A commitment that starts inside the strip is drawn whole (18:50, a 19:00 plan block and a class 19:15–20:15)"
        input={{ now: at("18:50"), title: T.vllm.title, estimate: 30, window: win(at("18:50"), evening), events: evening, hours: HOURS }}
      />
      <StripCase
        label="The window starts past 4 h (10:00, a conference until 15:00): the strip reaches the proposed block, not 14:00"
        input={{ now: at("10:00"), title: T.vllm.title, estimate: 60, window: win(at("10:00"), conference), events: conference, hours: HOURS }}
      />
      <StripCase
        label="Focus running: elapsed solid from the session start, the rest outlined"
        input={{ now: at("09:35"), title: T.csc.title, estimate: 50, window: win(at("09:35")), events, hours: HOURS, focus: { task_id: T.csc.id, started_at: at("09:12").toISOString(), planned_min: 50 } }}
      />
      <StripCase
        label="Focus over: solid warn past the planned end, into the lecture"
        input={{ now: at("10:06"), title: T.csc.title, estimate: 50, window: win(at("10:06")), events, hours: HOURS, focus: { task_id: T.csc.id, started_at: at("09:12").toISOString(), planned_min: 50 } }}
      />
    </Group>
  );
}

// ---------- Day spine ----------

function SpineSpecimens() {
  const s913 = snap(at("09:13"));
  const dayPlan = plan([
    { start: "11:30", end: "12:30", title: T.mat.title, kind: "task", task_id: T.mat.id },
    { start: "18:30", end: "19:30", title: "Gym", kind: "gym" },
  ]);
  const eight = plan([
    { start: "10:00", end: "10:45", title: T.email.title, kind: "task", task_id: T.email.id },
    { start: "10:45", end: "11:30", title: T.mat.title, kind: "task", task_id: T.mat.id },
    { start: "11:30", end: "12:00", title: "Lunch", kind: "break" },
    { start: "12:00", end: "13:00", title: T.startup.title, kind: "task", task_id: T.startup.id },
    { start: "13:00", end: "14:00", title: T.vllm.title, kind: "task", task_id: T.vllm.id },
    { start: "14:00", end: "15:00", title: "MAT 223 tutorial", kind: "class" },
    { start: "15:00", end: "16:30", title: T.hash.title, kind: "task", task_id: T.hash.id },
    { start: "17:00", end: "18:00", title: "Gym", kind: "gym" },
  ]);
  const tasks = [T.memo, T.email, T.mat, T.startup, T.vllm, T.hash, T.gym];
  // Email and the MAT review were planned this morning and are done, so neither is among the open tasks.
  const donePlan = plan([
    { start: "09:00", end: "09:45", title: T.email.title, kind: "task", task_id: T.email.id },
    { start: "11:30", end: "12:15", title: T.mat.title, kind: "task", task_id: T.mat.id },
    { start: "12:15", end: "12:45", title: "Lunch", kind: "break" },
    { start: "15:00", end: "16:00", title: T.csc.title, kind: "task", task_id: T.csc.id },
  ]);
  const foldSnap = snap(at("09:13"), { topTasks: tasks, next: T.memo, plan: eight, events: [E.standup, E.tutorial] });
  const ecoClass = event(9307, "ECO 101 evening lecture", "19:15", "20:15");
  const clashPlan = plan([
    { start: "19:00", end: "19:45", title: T.script.title, kind: "task", task_id: T.script.id },
    { start: "20:30", end: "21:30", title: T.hash.title, kind: "task", task_id: T.hash.id },
  ]);
  const latePlan = plan([
    { start: "21:00", end: "21:45", title: T.script.title, kind: "task", task_id: T.script.id },
    { start: "22:30", end: "23:15", title: "Gym", kind: "gym" },
  ]);

  return (
    <Group title="Day spine">
      <Spec label="A normal day at 09:13: Earlier folded, the Now line, 4 items, free windows, the cap row" className={SPINE_W}>
        <DaySpine
          now={at("09:13")}
          events={DAY_EVENTS}
          plan={dayPlan}
          tasks={s913.topTasks}
          hours={HOURS}
          doneToday={2}
          nowTaskId={T.csc.id}
          sources={SOURCES}
        >
          <NowBlock shortcuts={false} now={at("09:13")} shell={SHELL} snapshot={{ ...s913, plan: dayPlan }} />
        </DaySpine>
      </Spec>
      <Spec
        label="Fold budget at 1440×900: approval banner, two-line title, 8 plan blocks capped, then Up next. The readout below measures it."
        className={SPINE_W}
      >
        <FoldSpecimen snapshot={foldSnap} tasks={tasks} plan={eight} />
      </Spec>
      <Spec
        label="Earlier today unfolded at 13:10: planned tasks already done (doneTaskIds) show checked and struck, not as open circles"
        className={SPINE_W}
      >
        <DaySpine
          now={at("13:10")}
          events={[E.standup, E.lecture, E.tutorial, E.coffee]}
          plan={donePlan}
          tasks={[T.csc, T.vllm]}
          doneTaskIds={[T.email.id, T.mat.id]}
          hours={HOURS}
          doneToday={2}
          nowTaskId={T.csc.id}
          sources={SOURCES}
          defaultEarlierOpen
        >
          <NowBlock
            shortcuts={false}
            now={at("13:10")}
            shell={SHELL}
            snapshot={snap(at("13:10"), {
              events: [E.standup, E.lecture, E.tutorial, E.coffee],
              topTasks: [T.csc, T.vllm],
              next: T.csc,
              plan: donePlan,
            })}
          />
        </DaySpine>
      </Spec>
      <Spec
        label="A planned task runs into a class added after the plan (ECO 101, 19:15–20:15): the row says so in warn, and its ⋯ offers Re-plan from now"
        className={SPINE_W}
      >
        <DaySpine
          now={at("18:20")}
          events={[ecoClass]}
          plan={clashPlan}
          tasks={[T.vllm, T.script, T.hash]}
          hours={HOURS}
          doneToday={4}
          nowTaskId={T.vllm.id}
        >
          <NowBlock
            shortcuts={false}
            now={at("18:20")}
            shell={SHELL}
            snapshot={snap(at("18:20"), { events: [ecoClass], topTasks: [T.vllm, T.script, T.hash], next: T.vllm, plan: clashPlan })}
          />
        </DaySpine>
      </Spec>
      <Spec label="A block planned past the workday (Gym, 22:30–23:15) lists after the terminator, in time order" className={SPINE_W}>
        <DaySpine now={at("20:40")} events={[]} plan={latePlan} tasks={[T.hash, T.script]} hours={HOURS} doneToday={5} nowTaskId={T.hash.id}>
          <NowBlock
            shortcuts={false}
            now={at("20:40")}
            shell={SHELL}
            snapshot={snap(at("20:40"), { events: [], topTasks: [T.hash, T.script], next: T.hash, plan: latePlan })}
          />
        </DaySpine>
      </Spec>
      <Spec label="A light day (every item fits under the cap): the terminator shows" className={SPINE_W}>
        <DaySpine now={at("15:10")} events={[E.tutorial, E.coffee]} plan={null} tasks={[]} hours={HOURS} doneToday={3} sources={SOURCES}>
          <NowBlock
            shortcuts={false}
            now={at("15:10")}
            shell={SHELL}
            snapshot={snap(at("15:10"), { events: [E.tutorial, E.coffee], topTasks: [T.gym], next: T.gym })}
          />
        </DaySpine>
      </Spec>
      <Spec label="After the workday: the Now block names tomorrow's first commitment, so the spine only says when the day ended" className={SPINE_W}>
        <DaySpine now={at("22:20")} events={DAY_EVENTS} plan={null} tasks={[]} hours={HOURS} doneToday={6} nowTaskId={T.vllm.id}>
          <NowBlock shortcuts={false} now={at("22:20")} shell={SHELL} snapshot={snap(at("22:20"), { topTasks: [T.vllm], next: T.vllm })} />
        </DaySpine>
      </Spec>
      <Spec label="After the workday with everything done: the spine names tomorrow's first commitment" className={SPINE_W}>
        <DaySpine now={at("22:20")} events={DAY_EVENTS} plan={null} tasks={[]} hours={HOURS} doneToday={6}>
          <NowBlock
            shortcuts={false}
            now={at("22:20")}
            shell={{ ...SHELL, doneToday: 6 }}
            snapshot={snap(at("22:20"), { topTasks: [], next: null, openTaskCount: 0 })}
          />
        </DaySpine>
      </Spec>
    </Group>
  );
}

/** Banner, spine and Now block, then Up next, at the real offsets; the readout checks the first rows clear 900px. */
function FoldSpecimen({ snapshot, tasks, plan: p }: { snapshot: NowSnapshot; tasks: ScoredTask[]; plan: ReturnType<typeof plan> }) {
  const root = useRef<HTMLDivElement>(null);
  const [bottom, setBottom] = useState<number | null>(null);
  // TaskRow reads the clock while rendering; draw the rows on the client only.
  const clock = useNow();
  const measure = () => {
    const el = root.current;
    const rows = el?.querySelectorAll("[data-task-row]");
    const row = rows?.[1] ?? rows?.[0];
    if (!el || !row) return;
    // Today's column starts 72px down the window: the 48px header bar plus 24px of padding.
    setBottom(Math.round(row.getBoundingClientRect().bottom - el.getBoundingClientRect().top + 72));
  };
  return (
    <div>
      <div ref={root} data-fold-specimen="">
        <DaySpine
          now={at("09:13")}
          events={snapshot.events}
          plan={p}
          tasks={tasks}
          hours={HOURS}
          doneToday={1}
          nowTaskId={T.memo.id}
          banner={<ApprovalBanner count={2} />}
        >
          <NowBlock shortcuts={false} now={at("09:13")} shell={SHELL} snapshot={snapshot} />
        </DaySpine>
        <section className="mt-10 md:pl-21">
          <SectionHeader title="Up next" link={{ label: "All 10 tasks", href: "/tasks" }} />
          {clock && (
            <TaskList label="Up next" actions={demoTaskActions} keys={false}>
              <GroupHeader title="Today" />
              {tasks.slice(1, 4).map((t, i) => (
                <TaskRow key={t.id} task={t} density="comfortable" fold={i === 0} focusing={null} onOpen={() => toast("Would open the task", note)} />
              ))}
            </TaskList>
          )}
        </section>
      </div>
      <div className="mt-3 flex items-center gap-3 md:pl-21">
        <Button size="sm" onClick={measure}>
          Measure the fold
        </Button>
        <p className="text-meta text-fg-3 tabular" data-fold-readout="">
          {bottom == null
            ? "Second Up next row's bottom at 1440×900, not measured yet."
            : `Second Up next row ends at ${bottom}px of 900, ${bottom <= 900 ? "above" : "below"} the fold.`}
        </p>
      </div>
    </div>
  );
}

// ---------- Popovers and banner ----------

/** A static frame in the floating layer's look, so popover contents can sit side by side. */
function Frame({ width, children }: { width: number; children: ReactNode }) {
  return (
    <div style={{ width }} className={cx("max-w-full rounded-lg p-3 shadow-pop", raisedPlane)}>
      {children}
    </div>
  );
}

function PopoverSpecimens() {
  const s913 = snap(at("09:13"));
  const [open, setOpen] = useState<null | "fits" | "event">(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const tasks = [T.csc, T.email, T.mat, T.startup, T.vllm];
  return (
    <Group title="Popovers">
      <div className="flex flex-wrap items-start gap-6">
        <Spec label="What fits: the current window (W or a strip click)">
          <Frame width={320}>
            <FitsContent window={{ start: `${DAY}T09:13`, end: `${DAY}T10:00` }} tasks={tasks} now={at("09:13")} />
          </Frame>
        </Spec>
        <Spec label="What fits: a later window (a free row)">
          <Frame width={320}>
            <FitsContent window={{ start: `${DAY}T11:30`, end: `${DAY}T14:00` }} tasks={tasks} now={at("09:13")} />
          </Frame>
        </Spec>
        <Spec label="What fits: nothing does">
          <Frame width={320}>
            <FitsContent window={{ start: `${DAY}T09:40`, end: `${DAY}T10:00` }} tasks={[T.csc, T.hash]} now={at("09:40")} />
          </Frame>
        </Spec>
      </div>
      <div className="flex flex-wrap items-start gap-6">
        <Spec label="Ranking: calendar default, energy not set">
          <Frame width={300}>
            <RankingContent day={s913.day} calendarMin={47} windowEnd={`${DAY}T10:00`} deepWork="morning" />
          </Frame>
        </Spec>
        <Spec label="Ranking: set by hand, low energy">
          <Frame width={300}>
            <RankingContent
              day={{ energy: "low", available_min: 60, available_until: `${DAY}T10:00` }}
              calendarMin={104}
              windowEnd={`${DAY}T10:00`}
              deepWork="morning"
            />
          </Frame>
        </Spec>
      </div>
      <div className="flex flex-wrap items-start gap-6">
        <Spec label="Event: local, with Edit and Delete">
          <Frame width={320}>
            <EventDetails event={E.lecture as PopoverEvent} onEdit={() => toast("Would open it on the Calendar", note)} />
          </Frame>
        </Spec>
        <Spec label="Event: synced, read-only">
          <Frame width={320}>
            <EventDetails event={E.coffee as PopoverEvent} sourceName="Google Calendar" />
          </Frame>
        </Spec>
      </div>
      <Spec label="The real popovers, anchored and dismissable">
        <div className="flex flex-wrap gap-2">
          <Button ref={anchor} size="sm" onClick={() => setOpen("fits")}>
            Open what fits
          </Button>
          <Button size="sm" onClick={() => setOpen("event")}>
            Open an event
          </Button>
        </div>
        <FitsPopover
          open={open === "fits"}
          onOpenChange={(o) => setOpen(o ? "fits" : null)}
          anchor={anchor}
          window={{ start: `${DAY}T09:13`, end: `${DAY}T10:00` }}
          tasks={tasks}
          now={at("09:13")}
        />
        <EventPopover
          event={E.lecture}
          open={open === "event"}
          onOpenChange={(o) => setOpen(o ? "event" : null)}
          anchor={anchor}
          onEdit={() => toast("Would open it on the Calendar", note)}
        />
      </Spec>
      <Spec label="Approval banner: one line, See changes opens the Inbox" className={SPINE_W}>
        <div className="flex flex-col gap-3 md:pl-21">
          <ApprovalBanner count={1} />
          <ApprovalBanner count={2} />
        </div>
      </Spec>
    </Group>
  );
}

/** Every Today composite in every state, on inert actions. */
export function TodayKit() {
  const [actions] = useState(demoActions);
  return (
    <TodayActionsProvider value={actions}>
      <NowSpecimens />
      <StripSpecimens />
      <SpineSpecimens />
      <PopoverSpecimens />
    </TodayActionsProvider>
  );
}
