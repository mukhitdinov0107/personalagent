"use client";

// Dev-only specimens for the assistant composites, mounted on /kit/composites#assistant. Every run
// here is driven by a mocked event source: nothing in this file reaches /api/chat or /api/pending.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { ApiError, ERROR_SENTENCE, useNow, type ChatEvent } from "@/lib/client";
import { AUTOMATIC_TURN_PREFIX, type ChatMessage, type PendingAction } from "@/lib/types";
import { AgentRun } from "./AgentRun";
import { ApprovalRow } from "./ApprovalRow";
import { AskButton } from "./AskButton";
import AssistantPanel from "./AssistantPanel";
import { Composer } from "./Composer";
import { toReceipt, traceStep, type RawAction } from "./humanize";
import { Markdown } from "./Markdown";
import { SignalRow } from "./SignalRow";
import { Starters, type StarterSource } from "./Starters";
import {
  AssistantProvider,
  AssistantStore,
  useAssistantContext,
  useAssistantStore,
  useAssistantThread,
  type PendingState,
  type Run,
  type Transport,
} from "./store";

// ---------- Fixed sample data (Oct 8, 2026) ----------

const NOW = new Date(2026, 9, 8, 9, 30);
const at = (h: number, m: number, s = 0) => new Date(2026, 9, 8, h, m, s).getTime();
const sqlite = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

const read = (tool: string, n?: number): RawAction => ({
  tool,
  ok: true,
  summary: tool,
  readOnly: true,
  result: n === undefined ? {} : Array.from({ length: n }, (_, i) => ({ id: i })),
});

const PENDING: Record<number, PendingState> = { 901: "pending", 902: "approved", 903: "kept", 904: "resolved", 905: "undone", 906: "failed" };

const MIXED: RawAction[] = [
  { tool: "save_daily_plan", ok: true, summary: "Saved plan for 2026-10-08" },
  { tool: "create_task", ok: true, summary: 'Created task "Email Prof. Lee"', result: { title: "Email Prof. Lee", scheduled_for: "2026-10-09" } },
  { tool: "delete_task", ok: true, summary: 'Awaiting confirmation: Delete task "Learn Rust"', pending_id: 901 },
  // Failed because what it changed is gone: the receipt opens that page instead of Retry.
  { tool: "update_project", ok: true, summary: 'Updated project "12"', result: { error: "project not found" } },
  // Failed for another reason: Retry.
  { tool: "create_task", ok: false, summary: "create_task failed", result: { error: "FOREIGN KEY constraint failed" } },
];

const ANSWER_PLAN = `**Top priority: CSC 373 PS2.** Read all four problems, then attempt Q1 for 60 minutes before the 11:00 lecture.

- 09:40 to 10:40: PS2, Q1 (deep work while your energy is high)
- 13:00 to 13:30: email Prof. Lee about midterm coverage
- 16:00: gym, upper body

I left 14:00 to 15:30 open. You've deferred startup validation 4 times, so I didn't add it; say the word and I'll put a 10 minute version there.`;

function run(partial: Partial<Run> & Pick<Run, "id">): Run {
  return {
    origin: "ask",
    label: "",
    message: "",
    sent: "",
    mode: "chat",
    context: null,
    status: "done",
    startedAt: at(9, 12),
    endedAt: at(9, 12, 6),
    trace: [],
    answer: "",
    receipts: [],
    error: null,
    fromHistory: false,
    ...partial,
  };
}

const FINISHED = run({
  id: "k-finished",
  label: "Plan my day",
  message: "Plan my day.",
  mode: "plan",
  trace: [read("get_prioritized_tasks", 14), read("get_calendar", 3), read("get_goals", 4), read("search_memory", 2)].map(traceStep),
  answer: ANSWER_PLAN,
  receipts: MIXED.map((a) => toReceipt(a, { now: NOW })),
});

const RESOLVED = run({
  id: "k-resolved",
  origin: "chat",
  label: "Clean up: delete the old Rust plan and archive the side project",
  message: "Clean up: delete the old Rust plan and archive the side project",
  startedAt: at(8, 40),
  endedAt: at(8, 40, 9),
  trace: [read("get_tasks", 31), read("get_projects", 6)].map(traceStep),
  answer: "Done what I could. Two changes needed your approval.",
  receipts: [
    { tool: "log_activity", ok: true, summary: "Logged: reading Designing Data-Intensive Applications" },
    { tool: "delete_task", ok: true, summary: 'Awaiting confirmation: Delete task "Learn Rust"', pending_id: 902 },
    { tool: "update_project", ok: true, summary: 'Awaiting confirmation: Set project "Side project" to archived', pending_id: 903 },
    { tool: "delete_memory", ok: true, summary: 'Awaiting confirmation: Forget memory: "Prefers mornings for deep work"', pending_id: 904 },
    { tool: "delete_task", ok: true, summary: 'Awaiting confirmation: Delete task "Old reading notes"', pending_id: 905 },
    // Approved, but the task was already gone when it ran.
    { tool: "delete_task", ok: true, summary: 'Awaiting confirmation: Delete task "Draft cover letter"', pending_id: 906 },
  ].map((a) => toReceipt(a, { now: NOW })),
});

const ERRORED = run({
  id: "k-error",
  origin: "chat",
  label: "Move gym to Friday",
  message: "Move gym to Friday",
  status: "error",
  error: "Failed to fetch",
});

const PARTIAL_ERROR = run({
  id: "k-partial",
  label: "Weekly review",
  mode: "weekly",
  status: "error",
  trace: [read("get_weekly_statistics"), read("get_recent_activity")].map(traceStep),
  answer: "**What went well:** 11 tasks done, 3 workouts, PS1 handed in a day early.",
  error: "The Anthropic API is rate limiting requests. Try again in a minute.",
});

const STOPPED = run({
  id: "k-stopped",
  label: "Find a 45-min workout slot",
  status: "stopped",
  endedAt: at(9, 12, 4),
  trace: [read("get_calendar", 7)].map(traceStep),
});

const AUTOMATIC = run({
  id: "k-auto",
  origin: "automatic",
  label: "Morning plan",
  message: "Plan my day.",
  startedAt: at(7, 0),
  fromHistory: true,
  answer: "Top priority: **CSC 373 PS2**. Read all problems and attempt Q1 (60 min).",
  receipts: [
    { tool: "save_daily_plan", ok: true, summary: "Saved plan for 2026-10-08" },
    { tool: "create_tasks", ok: true, summary: "Created 3 tasks" },
  ].map((a) => toReceipt(a, { now: NOW })),
});

const AUTOMATIC_ASK = run({
  id: "k-capture",
  label: "Email Prof. Lee tomorrow about the midterm",
  message: "Email Prof. Lee tomorrow about the midterm",
  mode: "capture",
  trace: [read("get_projects", 6)].map(traceStep),
  receipts: [
    {
      tool: "create_task",
      ok: true,
      summary: 'Created task "Email Prof. Lee"',
      result: { title: "Email Prof. Lee about midterm coverage", scheduled_for: "2026-10-09" },
    },
  ].map((a) => toReceipt(a, { now: NOW })),
});

// ---------- Mocked event source ----------

type Step = { wait: number; event: ChatEvent };

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Stopped", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new DOMException("Stopped", "AbortError"));
      },
      { once: true },
    );
  });
}

const action = (a: RawAction): ChatEvent => ({ type: "action", action: { readOnly: false, ...a } as never });

function script(sent: string, mode: string, slow: boolean): Step[] {
  const pace = slow ? 2200 : 700;
  const message = sent.replace(/\n\n\[Viewing: [^\]]+\]$/, "");
  if (/fail|offline/i.test(message)) return [{ wait: 900, event: { type: "error", error: "Failed to fetch" } }];
  const reads: Step[] = [
    { wait: pace, event: action(read("get_prioritized_tasks", 14)) },
    { wait: pace, event: action(read("get_calendar", 3)) },
    { wait: pace, event: action(read("search_memory", 2)) },
  ];
  if (mode === "plan") {
    // The answer streams in as it is written (delta), then its block closes (text).
    const words = ANSWER_PLAN.match(/\S+\s*/g) ?? [ANSWER_PLAN];
    return [
      ...reads,
      { wait: slow ? 30_000 : 600, event: { type: "delta", text: words[0] } },
      ...words.slice(1).map((w): Step => ({ wait: 40, event: { type: "delta", text: w } })),
      { wait: 40, event: { type: "text", text: ANSWER_PLAN } },
      { wait: 300, event: action({ tool: "save_daily_plan", ok: true, summary: "Saved plan for 2026-10-08" }) },
      { wait: 200, event: { type: "done", text: ANSWER_PLAN, actions: [] } },
    ];
  }
  const text = `Noted. I added **${message.replace(/\.$/, "")}** for tomorrow morning, before your 11:00 lecture, and kept the afternoon clear.`;
  return [
    ...reads,
    { wait: 800, event: { type: "text", text } },
    {
      wait: 300,
      event: action({
        tool: "create_task",
        ok: true,
        summary: `Created task "${message}"`,
        result: { title: message.replace(/\.$/, ""), scheduled_for: "2026-10-09" },
      }),
    },
    { wait: 200, event: { type: "done", text, actions: [] } },
  ];
}

function mockTransport(slow = false): Transport {
  return async (message, mode, onEvent, { signal }) => {
    for (const step of script(message, mode, slow)) {
      await sleep(step.wait, signal);
      if (step.event.type === "error") {
        onEvent(step.event);
        throw new Error(step.event.error);
      }
      onEvent(step.event);
    }
  };
}

/** Markdown table rows; cells are joined here so no source string carries a spaced pipe. */
const table = (rows: string[][]) => rows.map((r) => ["", ...r, ""].join("|")).join("\n");

const HISTORY: ChatMessage[] = [
  { id: 1, role: "user", content: `${AUTOMATIC_TURN_PREFIX}Plan my day.`, actions: null, created_at: sqlite(at(7, 0)) },
  {
    id: 2,
    role: "assistant",
    content: "Top priority: **CSC 373 PS2**. Read all problems and attempt Q1 (60 min).",
    actions: JSON.stringify([
      { tool: "save_daily_plan", ok: true, summary: "Saved plan for 2026-10-08" },
      { tool: "create_tasks", ok: true, summary: "Created 3 tasks" },
    ]),
    created_at: sqlite(at(7, 0, 20)),
  },
  { id: 3, role: "user", content: "What's the grade I need on the CSC 263 final?\n\n[Viewing: CSC 263]", actions: null, created_at: sqlite(at(8, 5)) },
  {
    id: 4,
    role: "assistant",
    content:
      `You need **74%** on the final to keep an A−.\n\n${table([["Assessment", "Weight", "Grade"], ["---", "---:", "---:"], ["PS1", "10%", "92%"], ["Midterm", "25%", "81%"], ["Final", "40%", "—"]])}`,
    actions: null,
    created_at: sqlite(at(8, 5, 12)),
  },
];

/** A store for one specimen: mocked stream and history, fixed pending outcomes, no data refresh. */
function useKitStore(opts: { slow?: boolean; history?: ChatMessage[] } = {}) {
  const [store] = useState(
    () =>
      new AssistantStore({
        transport: mockTransport(opts.slow),
        history: () => new Promise((resolve) => setTimeout(() => resolve(opts.history ?? []), 300)),
        clearHistory: async () => undefined,
        afterRun: () => undefined,
        livePending: false,
        pendingState: (id) => PENDING[id],
      }),
  );
  return store;
}

// ---------- Layout helpers ----------

function Spec({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <p className="mb-2 text-meta text-fg-3">{label}</p>
      {children}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10 first:mt-0">
      <h3 className="mb-4 text-body font-semibold text-fg">{title}</h3>
      <div className="flex flex-col gap-8">{children}</div>
    </section>
  );
}

/** A 400px column on --raised, the Inspector's overlay plane. */
function PanelFrame({ children, height = "h-150" }: { children: ReactNode; height?: string }) {
  return (
    <div
      className={`flex w-100 max-w-full flex-col overflow-hidden rounded-xl bg-raised shadow-pop [--plane-hover:var(--menu-selected)] [--ring-gap:var(--raised)] ${height}`}
    >
      {children}
    </div>
  );
}

// ---------- Specimens ----------

function LatestRun() {
  const thread = useAssistantThread();
  const store = useAssistantStore();
  const live = thread.runs[thread.runs.length - 1];
  const again = () => store.send("Plan my day.", "plan", { label: "Plan my day", origin: "ask", context: null });
  return (
    <div className="flex flex-col gap-3">
      {live && <AgentRun run={live} onStop={thread.stop} onRetry={thread.retry} />}
      <div>
        <Button size="sm" disabled={thread.busy} onClick={again}>
          Run again
        </Button>
      </div>
    </div>
  );
}

function RunningRun() {
  const store = useKitStore({ slow: true });
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    store.send("Plan my day.", "plan", { label: "Plan my day", origin: "ask", context: null });
  }, [store]);
  return (
    <AssistantProvider store={store}>
      <LatestRun />
    </AssistantProvider>
  );
}

/** Local "YYYY-MM-DDTHH:MM", the snapshot's date shape. */
const localStamp = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** A day to start from, relative to the client clock so the copy stays true: PS2 in 2 days, a 47 min gap. */
function useKitStarters(): StarterSource | undefined {
  const now = useNow();
  return useMemo(() => {
    if (!now) return undefined;
    const t = now.getTime();
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2, 23, 59);
    return {
      deadlines: [
        { kind: "task", id: 77, title: "Old reading notes", due: localStamp(new Date(t - 3 * 86_400_000)), context: null },
        { kind: "assessment", id: 12, title: "Assignment: PS2", due: localStamp(day), context: "CSC 373" },
      ],
      avoided: [{ id: 31, title: "Validate startup idea", reschedule_count: 4 }],
      freeWindow: { start: localStamp(now), end: localStamp(new Date(t + 47 * 60_000)), minutes: 47, nextEvent: { title: "CSC 263" } },
      next: { id: 52, title: "Email Prof. Lee about midterm coverage" },
    };
  }, [now]);
}

/** The real Inspector panel module, in an overlay-sized frame, over a mocked thread. */
function PanelThread({ history }: { history?: ChatMessage[] }) {
  const store = useKitStore({ history });
  const starters = useKitStarters();
  return (
    <AssistantProvider store={store}>
      <PanelFrame>
        <AssistantPanel id={null} starters={history ? undefined : starters} />
      </PanelFrame>
    </AssistantProvider>
  );
}

/** Starters at /ai width: up to four, under a heading. A click fills this specimen's composer. */
function PageStarters() {
  const store = useKitStore();
  const starters = useKitStarters();
  return (
    <AssistantProvider store={store}>
      <div className="flex max-w-170 flex-col gap-6">
        <Starters variant="page" source={starters} />
        <KitComposer />
      </div>
    </AssistantProvider>
  );
}

/** A composer bound to the specimen's store, showing what a starter placed. */
function KitComposer() {
  const thread = useAssistantThread();
  return (
    <Composer
      value={thread.draft}
      onChange={thread.setDraft}
      onSend={() => thread.setDraft("")}
      onStop={thread.stop}
      busy={false}
      focusNonce={thread.focusNonce}
      takeFocus={thread.takeFocus}
      offline={false}
    />
  );
}

function PageContext() {
  useAssistantContext("CSC 263");
  return null;
}

function Composers() {
  const [a, setA] = useState("");
  const [b, setB] = useState("Move the gym session to Friday and tell me what that frees up");
  const noop = () => undefined;
  return (
    <div className="grid max-w-180 gap-6">
      <Spec label="Empty, with mode chips">
        <Composer value={a} onChange={setA} onSend={() => setA("")} onStop={noop} busy={false} onMode={noop} offline={false} />
      </Spec>
      <Spec label="Drafting, with page context">
        <Composer value={b} onChange={setB} onSend={noop} onStop={noop} busy={false} context="CSC 263" offline={false} />
      </Spec>
      <Spec label="Streaming: Send becomes Stop, the text stays editable">
        <Composer value="" onChange={noop} onSend={noop} onStop={noop} busy onMode={noop} offline={false} />
      </Spec>
      <Spec label="No API key">
        <Composer value="" onChange={noop} onSend={noop} onStop={noop} busy={false} offline />
      </Spec>
    </div>
  );
}

/** Approvals proposed a few minutes to a day before `now` (the client clock; the fixed day before it ticks). */
const approvals = (now: number, ago = (min: number) => sqlite(now - min * 60_000)): PendingAction[] => [
  { id: 990001, tool: "delete_task", input: '{"id":41}', description: 'Delete task "Learn Rust"', status: "pending", created_at: ago(2) },
  {
    id: 990002,
    tool: "update_project",
    input: '{"id":7,"status":"archived"}',
    description: 'Set project "Side project" to archived',
    status: "pending",
    created_at: ago(14),
  },
  {
    id: 990003,
    tool: "update_goal",
    input: '{"id":2,"priority":1}',
    description: 'Change goal "Graduate successfully": priority to 1',
    status: "pending",
    created_at: ago(180),
  },
  {
    id: 990004,
    tool: "delete_calendar_event",
    input: '{"id":19}',
    description: 'Cancel event "Gym with Sam"',
    status: "pending",
    created_at: ago(60 * 26),
  },
];

/** Approve and Keep it resolve after a beat; the change row answers the server's 404 to show "Already resolved". */
const mockSubmit = (id: number) =>
  new Promise((resolve, reject) =>
    setTimeout(
      () => (id === 990003 ? reject(new ApiError(ERROR_SENTENCE.gone, 404, "not pending")) : resolve({ ok: true, result: {} })),
      700,
    ),
  );

function Approvals() {
  const [hidden, setHidden] = useState<number[]>([]);
  const store = useKitStore();
  const now = useNow();
  const all = useMemo(() => approvals(now?.getTime() ?? NOW.getTime()), [now]);
  const shown = all.filter((p) => !hidden.includes(p.id));
  return (
    <AssistantProvider store={store}>
      <div className="flex flex-col gap-8">
        <Spec label="Stacked (Inbox, 400px). Delete and cancel are danger-solid; archive and change are secondary.">
          <PanelFrame height="h-auto">
            <div className="flex flex-col gap-1 p-2">
              {shown.map((p) => (
                <ApprovalRow
                  key={p.id}
                  action={p}
                  submit={mockSubmit}
                  onResolved={(id) => setHidden((h) => [...h, id])}
                />
              ))}
              {!shown.length && <p className="px-3 py-2.5 text-ui text-fg-3">All clear.</p>}
            </div>
          </PanelFrame>
        </Spec>
        <Spec label="Inline (the /ai tray)">
          <div className="flex max-w-180 flex-col">
            {all.slice(0, 2).map((p) => (
              <ApprovalRow key={p.id} action={p} layout="inline" submit={mockSubmit} />
            ))}
          </div>
        </Spec>
        <div>
          <Button size="sm" disabled={!hidden.length} onClick={() => setHidden([])}>
            Reset approvals
          </Button>
        </div>
      </div>
    </AssistantProvider>
  );
}

function Signals({ offline }: { offline?: boolean }) {
  const noop = () => undefined;
  return (
    <AssistantProvider offline={offline}>
      {/* The actions signalActions gives each kind off Today (§4.19); a deferred task never gets an assistant action. */}
      <div className="flex max-w-180 flex-col gap-0.5">
        <SignalRow
          kind="rescheduling"
          title="Deferred 4 times."
          detail="“Validate startup idea” keeps moving. Skip the planning and do 10 minutes."
          actions={[
            { label: "Start 10 min", onClick: noop },
            { label: "Open", onClick: noop },
          ]}
        />
        <SignalRow kind="untouched_big_task" title="“Thesis outline” hasn't been touched in 12 days." detail="It's 3 h of work due in 9 days." actions={[{ label: "Open", onClick: noop }]} />
        <SignalRow kind="over_planning" title="5 plans, 1 task done this week." detail="Planning is taking the place of doing." />
        <SignalRow kind="workout_gap" title="No workout in 6 days." actions={[{ label: "Find a slot", onClick: noop, ask: true }]} />
        <SignalRow kind="grade_risk" title="CSC 263 is at risk." detail="You need 74% on the final; your average is 81%." actions={[{ label: "Open", onClick: noop }]} />
        <SignalRow kind="content_behind" title="Nothing published in 3 weeks." detail="2 videos are waiting in Edit." actions={[{ label: "Open", onClick: noop }]} />
      </div>
    </AssistantProvider>
  );
}

const RICH = `## What to do this afternoon

You have **2 h 10 min** free before the 16:00 gym block. Spend it on *CSC 373 PS2*, then email Prof. Lee.

### Steps

1. Read all four problems (15 min)
2. Attempt Q1:
   - write the recurrence
   - prove the bound with the master theorem
     - case 2 applies, see \`T(n) = 2T(n/2) + n\`
3. Send the email draft below

> You said last week that mornings work best for proofs. Today is an exception: the morning is lectures.

\`\`\`text
Hi Prof. Lee, will the midterm cover amortized analysis (CLRS 17.1 to 17.3)?
\`\`\`

${table([["Block", "Time", "Length"], ["---", "---", "---:"], ["PS2, Q1", "13:50–15:00", "1h 10m"], ["Email", "15:00–15:15", "15m"]])}

Course page: [CSC 373 on Quercus](https://q.utoronto.ca/courses/373). Unsafe links stay text: [run this](javascript:alert(1)).

---

~~Gym at 18:00~~ moved to 16:00.`;

/** Dev-only specimens for the Assistant composites, mounted on /kit/composites#assistant. */
export function AssistantKit() {
  const store = useKitStore();
  const noop = useMemo(() => () => undefined, []);
  return (
    <AssistantProvider store={store}>
      <div className="flex flex-col">
        <Group title="Agent runs">
          <Spec label="Running: Working Ns and Stop in the header, the trace updates in place (mocked stream)" className="max-w-180">
            <RunningRun />
          </Spec>
          <Spec label="Done: trace collapsed (click to expand), answer first, mixed receipts (ok, pending, failed with Open and with Retry)" className="max-w-180">
            <AgentRun run={FINISHED} onReview={noop} onRetryReceipt={noop} />
          </Spec>
          <Spec label="Hosted outside the thread (a capture toast, a page result): it ends with Continue in Assistant" className="max-w-100">
            <AgentRun run={AUTOMATIC_ASK} continueHref="/ai" />
          </Spec>
          <Spec label="A typed turn whose approvals resolved: approved, kept, resolved elsewhere, undone, failed as it ran" className="max-w-180">
            <AgentRun run={RESOLVED} onReview={noop} />
          </Spec>
          <Spec label="Couldn't reach the assistant (nothing happened yet)" className="max-w-180">
            <AgentRun run={ERRORED} onRetry={noop} />
          </Spec>
          <Spec label="Failed partway: the partial answer stays" className="max-w-180">
            <AgentRun run={PARTIAL_ERROR} onRetry={noop} />
          </Spec>
          <Spec label="Stopped" className="max-w-180">
            <AgentRun run={STOPPED} />
          </Spec>
          <Spec label="Automatic (scheduler) run, as an event row" className="max-w-180">
            <AgentRun run={AUTOMATIC} />
          </Spec>
        </Group>

        <Group title="Thread and composer at panel width">
          <div className="flex flex-wrap gap-8">
            <PageContext />
            <Spec label="AssistantPanel with history and a context line. Type and press Enter; the reply is mocked." className="max-w-full">
              <PanelThread history={HISTORY} />
            </Spec>
            <Spec label="AssistantPanel, empty thread: three starters from the day; a click fills the composer" className="max-w-full">
              <PanelThread />
            </Spec>
          </div>
          <Spec label="Starters at /ai width (up to four)">
            <PageStarters />
          </Spec>
        </Group>

        <Group title="Composer">
          <Composers />
        </Group>

        <Group title="Approvals">
          <Approvals />
        </Group>

        <Group title="Worth a look">
          <Spec label="Signals with at most two ghost actions; Ask actions carry data-ask">
            <Signals />
          </Spec>
          <Spec label="No API key: Ask actions are disabled with the reason on hover and focus">
            <Signals offline />
          </Spec>
          <Spec label="Ask controls">
            <div className="flex flex-wrap gap-3">
              <AskButton onClick={noop}>Plan my day</AskButton>
              <AssistantProvider offline>
                <AskButton onClick={noop}>Plan my day</AskButton>
              </AssistantProvider>
            </div>
          </Spec>
        </Group>

        <Group title="Markdown">
          <Spec label="h2 and h3, nested lists, blockquote, fenced and inline code, a table, links (http and https only), rule, strikethrough">
            <Markdown text={RICH} />
          </Spec>
        </Group>
      </div>
    </AssistantProvider>
  );
}
