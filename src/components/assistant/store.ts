"use client";

// The one assistant thread (docs/DESIGN.md §3.8, §4.19, §5.11). The Inspector panel and /ai read
// the same module-level store, so a run started from any page keeps streaming while the person
// moves around, and both views show it. Runs carry their trace (reads), answer (streamed as it is
// written) and receipts (changes) already humanized; Stop aborts the stream, which ends the turn
// on the server too; data refreshes after every run.

import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { openPanel } from "@/components/shell/Inspector";
import { OFFLINE_REASON, useAssistantKeyKnown as useShellKeyKnown, useAssistantOffline as useShellOffline } from "@/components/shell/useShell";
import { api, refreshAll, sendChat, useData, type ChatEvent } from "@/lib/client";
import { parseUtc } from "@/lib/format";
import { AUTOMATIC_TURN_PREFIX, STOPPED_NOTE, type ChatMessage } from "@/lib/types";
import { toReceipt, traceStep, type RawAction, type Receipt, type TraceStep } from "./humanize";

// ---------- Types ----------

export type RunStatus = "running" | "done" | "error" | "stopped";
/** chat: typed in a composer (shows a user turn). ask: a named page action. automatic: the scheduler. */
export type RunOrigin = "chat" | "ask" | "automatic";

export type Run = {
  id: string;
  origin: RunOrigin;
  /** The header for ask and automatic runs ("Plan my day", "Morning plan"); the user's words for chat runs. */
  label: string;
  /** What the person (or page) asked, without the context suffix. Empty for a stored reply with no turn before it. */
  message: string;
  /** Exactly what was posted, context suffix included; matches the stored user turn. */
  sent: string;
  mode: string;
  /** The page it was asked from ("CSC 263"), shown as "Context: CSC 263". */
  context: string | null;
  status: RunStatus;
  /** Epoch ms. Stored runs use the user turn's time. */
  startedAt: number;
  endedAt: number | null;
  trace: TraceStep[];
  answer: string;
  receipts: Receipt[];
  /** Why the run failed (raw; humanize with runErrorDetail). */
  error: string | null;
  /** Loaded from history: no trace or timing was kept. */
  fromHistory: boolean;
  /**
   * An ask run's parts, from send() or the stored [Ask: …] marker: the action's own label, the
   * object it acts on ("Write the ZamonPrep pricing experiment") and its id for the model
   * ("task t12"). Retry sends them again; `label` above is the header built from them.
   */
  ask?: AskParts;
};

/** What an ask run was: the page action's label, the thing it acts on and that thing's id. */
export type AskParts = { label: string; subject: string; ref: string };

/**
 * How a queued change stands: still waiting, approved, kept (declined), approved but failed as it
 * ran (so it didn't happen), undone after approving, withdrawn by the assistant, or resolved some
 * way this thread can't tell (the row is gone).
 */
export type PendingState = "pending" | "approved" | "kept" | "failed" | "undone" | "withdrawn" | "resolved";

/** A pending_actions status as a receipt reads it (GET /api/pending). */
const PENDING_STATUS: Record<string, PendingState> = {
  pending: "pending",
  approved: "approved",
  rejected: "kept",
  failed: "failed",
  undone: "undone",
  withdrawn: "withdrawn",
};

/** GET /api/pending's rows. */
export type PendingStatusRow = { id: number; status: string };

export type ThreadState = {
  runs: readonly Run[];
  busy: boolean;
  /** History load: idle until the first view mounts. */
  status: "idle" | "loading" | "ready" | "error";
  loadError: string | null;
  /** History hit the 100-message cap: older turns exist but aren't shown. */
  truncated: boolean;
  /** The composer's text, shared by the panel and /ai, so an ask can place text unsent. */
  draft: string;
  /** Bumped when something asks the composer to take focus; the composer claims it with takeFocus. */
  focusNonce: number;
};

/** Streams one turn. The default posts to /api/chat; the kit passes a mock. */
export type Transport = (
  message: string,
  mode: string,
  onEvent: (e: ChatEvent) => void,
  opts: { signal: AbortSignal },
) => Promise<void>;

export type StoreOptions = {
  transport?: Transport;
  history?: () => Promise<ChatMessage[]>;
  clearHistory?: () => Promise<void>;
  /** After every run. Defaults to refreshAll(), so pages pick up what the assistant changed. */
  afterRun?: () => void;
  /** Resolve pending receipts from the pending table (GET /api/pending). Off in the kit. */
  livePending?: boolean;
  /** A fixed answer for pending ids (kit specimens). */
  pendingState?: (id: number) => PendingState | undefined;
};

export type SendOptions = {
  /** The header for an ask run. Defaults to the message. */
  label?: string;
  origin?: RunOrigin;
  /** Page context; undefined reads the current page's. Null sends none. */
  context?: string | null;
  /**
   * An ask run's object, named in its header: "Break it down: “Write the pricing experiment”".
   * Keep it out of the message's prose ids; `ref` carries the id.
   */
  subject?: string;
  /** An ask run's object id for the model ("task t12", "project p3"), sent in the [Ask: …] marker only. */
  ref?: string;
};

// ---------- Helpers ----------

const HISTORY_CAP = 100;
const RESYNC_MS = 30_000;
/**
 * After a Stop, when to read back what the server kept, until its reply is stored: the server can
 * take a moment to finish (a tool that was running completes first). About 80 seconds in all.
 */
const STOP_RESYNC_MS = [1_500, 3_000, 5_000, 10_000, 20_000, 40_000];
const CONTEXT_OPEN = "\n\n[Viewing: ";
const CONTEXT_CLOSE = "]";
const CONTEXT_RE = /\n\n\[Viewing: ([^\]\n]+)\]$/;
/**
 * An ask run's marker, before the context suffix: "[Ask: label|subject|ref]". The server never
 * parses it; the model reads it as written (the ref is how it finds the task). History reads it
 * back so a stored ask run shows its label header, as it did live, instead of a user bubble.
 */
const ASK_OPEN = "\n\n[Ask: ";
const ASK_RE = /\n\n\[Ask: ([^|\]\n]+)(?:\|([^|\]\n]*))?(?:\|([^\]\n]*))?\]$/;

/** A marker part: no separators, brackets or line breaks, so the marker always parses back. */
const markerPart = (s: string | undefined) => (s ?? "").replace(/[|\]\n]+/g, " ").replace(/\s+/g, " ").trim();

function askParts(label: string, subject?: string, ref?: string): AskParts {
  return { label: markerPart(label) || "Ask", subject: markerPart(subject), ref: markerPart(ref) };
}

const withAsk = (message: string, a: AskParts) => `${message}${ASK_OPEN}${a.label}|${a.subject}|${a.ref}]`;

function splitAsk(text: string): { text: string; ask: AskParts | null } {
  const m = ASK_RE.exec(text);
  return m ? { text: text.slice(0, m.index), ask: { label: m[1].trim(), subject: (m[2] ?? "").trim(), ref: (m[3] ?? "").trim() } } : { text, ask: null };
}

/** An ask run's header: the label, then the object it acts on in quotes. */
export const askHeader = (a: Pick<AskParts, "label" | "subject">) => (a.subject ? `${a.label}: “${a.subject}”` : a.label);

/** The page context travels with the message so the assistant knows where the person is. */
function withContext(message: string, context: string | null): string {
  return context ? `${message}${CONTEXT_OPEN}${context}${CONTEXT_CLOSE}` : message;
}

function splitContext(content: string): { text: string; context: string | null } {
  const m = CONTEXT_RE.exec(content);
  return m ? { text: content.slice(0, m.index), context: m[1] } : { text: content, context: null };
}

/** The stored reply repeats a failure's message at its end; the run shows it once, as an error row. */
function stripError(text: string, error: string | null): string {
  const t = text.trim();
  return error && t.endsWith(error.trim()) ? t.slice(0, t.length - error.trim().length).trim() : t;
}

/** Event-row labels for scheduler turns ("Morning plan, ran automatically at 07:00"). */
export function automaticLabel(message: string): string {
  if (/plan my day/i.test(message)) return "Morning plan";
  if (/weekly review/i.test(message)) return "Weekly review";
  if (/review/i.test(message)) return "Daily review";
  return "Automatic run";
}

function parseActions(raw: string | null): RawAction[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) ? (list as RawAction[]) : [];
  } catch {
    return [];
  }
}

/** Stored turns as runs: each user turn and the reply after it become one run. */
export function runsFromHistory(rows: readonly ChatMessage[]): Run[] {
  const runs: Run[] = [];
  let open: Run | null = null;
  for (const m of rows) {
    const at = parseUtc(m.created_at).getTime();
    if (m.role === "user") {
      const { text: withMarker, context } = splitContext(m.content);
      const { text, ask } = splitAsk(withMarker);
      const automatic = !ask && text.startsWith(AUTOMATIC_TURN_PREFIX);
      // Never empty: /ai counts messages by it. A marker with no text before it keeps its label.
      const message = automatic ? text.slice(AUTOMATIC_TURN_PREFIX.length) : text || (ask ? ask.label : text);
      open = {
        id: `h${m.id}`,
        origin: ask ? "ask" : automatic ? "automatic" : "chat",
        label: ask ? askHeader(ask) : automatic ? automaticLabel(message) : message,
        ...(ask ? { ask } : {}),
        message,
        sent: m.content,
        mode: "chat",
        context,
        status: "done",
        startedAt: at,
        endedAt: null,
        trace: [],
        answer: "",
        receipts: [],
        error: null,
        fromHistory: true,
      };
      runs.push(open);
      continue;
    }
    const receipts = parseActions(m.actions).map((a) => toReceipt(a));
    if (open && !open.answer && !open.receipts.length) {
      open.answer = m.content;
      open.receipts = receipts;
      open.endedAt = at;
    } else {
      runs.push({
        id: `h${m.id}`,
        origin: "chat",
        label: "",
        message: "",
        sent: "",
        mode: "chat",
        context: null,
        status: "done",
        startedAt: at,
        endedAt: at,
        trace: [],
        answer: m.content,
        receipts,
        error: null,
        fromHistory: true,
      });
    }
    open = null;
  }
  return runs;
}

const SAME_TURN_MS = 2 * 60_000;

/**
 * Live runs replace their stored copies (they keep the trace and timing); runs not stored yet
 * stay at the end. A stored turn matches a live run with the same text started within two
 * minutes of it, newest first, so an old turn with the same words is never taken for it.
 */
export function mergeRuns(stored: Run[], live: readonly Run[]): Run[] {
  const unmatched = live.filter((r) => !r.fromHistory);
  const out = [...stored];
  for (let j = out.length - 1; j >= 0 && unmatched.length; j--) {
    const h = out[j];
    const i = unmatched.findIndex(
      (l) => l.status !== "running" && l.sent === h.sent && Math.abs(l.startedAt - h.startedAt) < SAME_TURN_MS,
    );
    if (i >= 0) out[j] = withStored(unmatched.splice(i, 1)[0], h);
  }
  return [...out, ...unmatched];
}

/** Whether the server has stored its reply to a live run's turn (matched as mergeRuns does). */
function replyStored(stored: readonly Run[], live: Run): boolean {
  return stored.some(
    (h) => h.sent === live.sent && Math.abs(live.startedAt - h.startedAt) < SAME_TURN_MS && (!!h.answer.trim() || h.receipts.length > 0),
  );
}

/**
 * A stopped live run, once its turn is stored, shows what the server kept. The server ends the
 * turn at Stop and stores what finished, which can be more than the stream delivered before the
 * abort (a change that landed in that moment), or the whole reply when it was done before the
 * Stop reached it: then the run reads as done. STOPPED_NOTE is dropped, since the trace says it.
 * Finished and failed runs keep their own copy.
 */
function withStored(live: Run, stored: Run): Run {
  const answer = stored.answer.trim();
  if (live.status !== "stopped" || (!answer && !stored.receipts.length)) return live;
  const cut = answer.endsWith(STOPPED_NOTE);
  const kept = cut ? answer.slice(0, -STOPPED_NOTE.length).trim() : answer;
  return {
    ...live,
    status: cut ? "stopped" : "done",
    answer: kept || live.answer,
    // Live receipts read better (they saw each result); the stored list wins when it has more.
    receipts: stored.receipts.length > live.receipts.length ? stored.receipts : live.receipts,
  };
}

// ---------- Store ----------

const INITIAL: ThreadState = {
  runs: [],
  busy: false,
  status: "idle",
  loadError: null,
  truncated: false,
  draft: "",
  focusNonce: 0,
};

type Queued = { text: string; mode: string; opts: SendOptions };

export class AssistantStore {
  private state: ThreadState = INITIAL;
  private listeners = new Set<() => void>();
  private controller: AbortController | null = null;
  private queue: Queued[] = [];
  private seq = 0;
  private syncedAt = 0;
  /** Stopped runs whose stored reply hasn't been read back yet, and the re-sync that waits for it. */
  private readonly unsettled = new Set<string>();
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private settleTry = 0;
  private readonly resolved = new Map<number, PendingState>();
  private resolvedVersion = 0;
  /** pendingIdsKey's answer and the runs it was read from. */
  private idsFor: readonly Run[] | null = null;
  private idsKey = "";
  private views = 0;
  private viewListeners = new Set<() => void>();
  /** A focus request no composer has taken yet (takeFocus). */
  private focusPending = false;
  readonly options: Required<Omit<StoreOptions, "pendingState">> & Pick<StoreOptions, "pendingState">;

  constructor(options: StoreOptions = {}) {
    this.options = {
      transport: options.transport ?? ((m, mode, onEvent, o) => sendChat(m, mode, onEvent, o)),
      history: options.history ?? (() => api<ChatMessage[]>("/api/chat")),
      clearHistory: options.clearHistory ?? (() => api("/api/chat", "DELETE").then(() => undefined)),
      afterRun: options.afterRun ?? (() => void refreshAll()),
      livePending: options.livePending ?? true,
      pendingState: options.pendingState,
    };
  }

  // useSyncExternalStore plumbing (arrow properties keep `this`).
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getState = () => this.state;
  getServerState = () => INITIAL;
  getResolvedVersion = () => this.resolvedVersion;

  private set(patch: Partial<ThreadState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private patchRun(id: string, fn: (r: Run) => Run) {
    this.set({ runs: this.state.runs.map((r) => (r.id === id ? fn(r) : r)) });
  }

  /** Loads (or re-syncs) stored turns. Live runs keep their richer copies. */
  load = (): Promise<void> => {
    if (this.state.status === "loading") return Promise.resolve();
    if (this.state.status !== "ready") this.set({ status: "loading", loadError: null });
    this.syncedAt = Date.now();
    return this.options.history().then(
      (rows) => {
        const stored = runsFromHistory(rows);
        this.set({
          runs: mergeRuns(stored, this.state.runs),
          status: "ready",
          loadError: null,
          truncated: rows.length >= HISTORY_CAP,
        });
        for (const id of this.unsettled) {
          const run = this.state.runs.find((r) => r.id === id);
          if (!run || replyStored(stored, run)) this.unsettled.delete(id);
        }
      },
      (e: unknown) => {
        if (this.state.status === "ready") return;
        this.set({ status: "error", loadError: e instanceof Error ? e.message : String(e) });
      },
    );
  };

  /**
   * First view loads history; later views re-sync when idle, to pick up scheduler runs, and at once
   * while a stopped run still waits for what the server kept.
   */
  ensureLoaded = () => {
    const { status, busy } = this.state;
    if (status === "idle") void this.load();
    else if (status === "ready" && !busy && (this.unsettled.size > 0 || Date.now() - this.syncedAt > RESYNC_MS)) void this.load();
  };

  /** Re-syncs on STOP_RESYNC_MS's schedule until every stopped run has its stored reply. */
  private settle = () => {
    if (this.settleTimer || !this.unsettled.size) return;
    if (this.settleTry >= STOP_RESYNC_MS.length) {
      // Past the schedule: the next view after RESYNC_MS, or a reload, picks it up.
      this.unsettled.clear();
      return;
    }
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      // A view may have read the reply back meanwhile.
      if (this.unsettled.size) void this.load().finally(this.settle);
    }, STOP_RESYNC_MS[this.settleTry++]);
  };

  /** Starts a run. Returns false when there is nothing to send. A run asked for while busy waits its turn. */
  send = (text: string, mode = "chat", opts: SendOptions = {}): boolean => {
    const message = text.trim();
    if (!message) return false;
    if (this.state.busy) {
      if (opts.origin !== "ask") return false;
      this.queue.push({ text: message, mode, opts });
      return true;
    }
    const context = opts.context === undefined ? currentContext() : opts.context;
    const origin = opts.origin ?? "chat";
    // An ask run carries its marker in the stored turn, so history shows the same header.
    const ask = origin === "ask" ? askParts(opts.label ?? message.slice(0, 60), opts.subject, opts.ref) : null;
    const run: Run = {
      id: `live${++this.seq}`,
      origin,
      label: ask ? askHeader({ label: opts.label ?? message, subject: ask.subject }) : (opts.label ?? message),
      ...(ask ? { ask } : {}),
      message,
      sent: withContext(ask ? withAsk(message, ask) : message, context),
      mode,
      context,
      status: "running",
      startedAt: Date.now(),
      endedAt: null,
      trace: [],
      answer: "",
      receipts: [],
      error: null,
      fromHistory: false,
    };
    this.set({ runs: [...this.state.runs, run], busy: true });
    void this.stream(run);
    return true;
  };

  private async stream(run: Run) {
    const controller = new AbortController();
    this.controller = controller;
    // The answer as it streams: closed text blocks, then the one being written.
    const texts: string[] = [];
    let current = "";
    const answer = () => [...texts, current].filter((t) => t.trim()).join("\n\n");
    const onEvent = (e: ChatEvent) => {
      if (controller.signal.aborted) return;
      if (e.type === "action") {
        const a = e.action as RawAction;
        if (a.readOnly) this.patchRun(run.id, (r) => ({ ...r, trace: [...r.trace, traceStep(a)] }));
        else this.patchRun(run.id, (r) => ({ ...r, receipts: [...r.receipts, toReceipt(a)] }));
      } else if (e.type === "delta") {
        current += e.text;
        this.patchRun(run.id, (r) => ({ ...r, answer: answer() }));
      } else if (e.type === "text") {
        texts.push(e.text);
        current = "";
        this.patchRun(run.id, (r) => ({ ...r, answer: answer() }));
      } else if (e.type === "error") {
        this.patchRun(run.id, (r) => ({ ...r, error: e.error }));
      } else if (e.type === "done") {
        this.patchRun(run.id, (r) => ({ ...r, answer: stripError(e.text, r.error) || r.answer }));
      }
    };
    try {
      await this.options.transport(run.sent, run.mode, onEvent, { signal: controller.signal });
      this.patchRun(run.id, (r) => ({ ...r, status: r.error ? "error" : "done", endedAt: Date.now() }));
    } catch (e) {
      const stopped = controller.signal.aborted;
      this.patchRun(run.id, (r) => ({
        ...r,
        status: stopped ? "stopped" : "error",
        error: stopped ? r.error : e instanceof Error ? e.message : String(e),
        endedAt: Date.now(),
      }));
    } finally {
      if (this.controller === controller) this.controller = null;
      this.set({ busy: false });
      this.options.afterRun();
      // The server stores what finished once Stop reaches it: re-sync until that reply is read back,
      // and on every view until then.
      if (controller.signal.aborted) {
        this.unsettled.add(run.id);
        this.settleTry = 0;
        this.settle();
      }
      const next = this.queue.shift();
      if (next) this.send(next.text, next.mode, next.opts);
    }
  }

  /** Aborts the streaming run (the composer's Stop and the run header's Stop). */
  stop = () => {
    this.queue = [];
    this.controller?.abort();
  };

  /** Re-sends a failed run. One that changed nothing is replaced in place rather than repeated. */
  retry = (run: Run) => {
    if (this.state.busy) return;
    const clean = !run.answer.trim() && !run.receipts.length;
    if (clean) this.set({ runs: this.state.runs.filter((r) => r.id !== run.id) });
    this.send(run.message, run.mode, {
      label: run.ask?.label ?? run.label,
      subject: run.ask?.subject || undefined,
      ref: run.ask?.ref || undefined,
      origin: run.origin === "automatic" ? "ask" : run.origin,
      context: run.context,
    });
  };

  /** Asks the assistant to try a failed change again. */
  retryReceipt = (receipt: Receipt) => {
    this.send(`That didn't work: ${receipt.text}. Try it again, or tell me what's blocking it.`, "chat", {
      label: "Try again",
      origin: "ask",
    });
  };

  /** Clears the stored conversation (memories are kept). */
  clear = async (): Promise<void> => {
    this.stop();
    await this.options.clearHistory();
    this.set({ runs: [], truncated: false });
  };

  setDraft = (draft: string) => {
    if (draft !== this.state.draft) this.set({ draft });
  };

  /** Puts text in the composer (unsent) and asks it to take focus. */
  placeDraft = (draft: string) => {
    this.focusPending = true;
    this.set({ draft, focusNonce: this.state.focusNonce + 1 });
  };

  /** Asks the composer on screen to take focus, keeping its draft (⌘J over the /ai page). */
  focusComposer = () => {
    this.focusPending = true;
    this.set({ focusNonce: this.state.focusNonce + 1 });
  };

  /**
   * Claims the focus request placeDraft or focusComposer made: true for the first composer that
   * asks, false after that. A request moves focus once, so a composer that mounts later (the docked
   * Assistant arriving after /ai or a starter asked) doesn't take focus on arrival (§3.4).
   */
  takeFocus = (): boolean => {
    if (!this.focusPending) return false;
    this.focusPending = false;
    return true;
  };

  /**
   * A full view of the thread (the /ai page Thread) is mounted; returns the unmount. While one
   * is on screen, asks stream there instead of opening the Assistant panel over it.
   */
  registerView = (): (() => void) => {
    this.views++;
    this.viewListeners.forEach((l) => l());
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.views--;
      this.viewListeners.forEach((l) => l());
    };
  };

  /** Told when a full view mounts or unmounts (the shell hides the docked panel meanwhile). */
  subscribeViews = (fn: () => void) => {
    this.viewListeners.add(fn);
    return () => void this.viewListeners.delete(fn);
  };

  /** True while a full view of this thread is on screen. */
  get hasView(): boolean {
    return this.views > 0;
  }

  /** The last thing the person typed, for ↑ in an empty composer. */
  lastMessage = (): string | null => {
    for (let i = this.state.runs.length - 1; i >= 0; i--) {
      const r = this.state.runs[i];
      if (r.origin === "chat" && r.message) return r.message;
    }
    return null;
  };

  // ---------- Pending receipts ----------

  /** Records how an approval ended, so receipts read "Approved" or "Kept" at once. */
  markResolved = (id: number, state: Exclude<PendingState, "pending">) => {
    this.resolved.set(id, state);
    this.resolvedVersion++;
    this.listeners.forEach((l) => l());
  };

  /**
   * A receipt's state: what this tab decided, else the pending table's status (`live`, from GET
   * /api/pending), so a reload still reads "Approved" or "Kept". Unknown until that answers.
   */
  pendingStateOf(id: number, live: readonly PendingStatusRow[] | null): PendingState {
    const known = this.resolved.get(id) ?? this.options.pendingState?.(id);
    if (known) return known;
    if (!this.options.livePending || !live) return "pending";
    const status = live.find((p) => p.id === id)?.status;
    return status === undefined ? "resolved" : (PENDING_STATUS[status] ?? "resolved");
  }

  /** The thread's pending receipt ids, sorted and comma-joined (one shared status read). */
  pendingIdsKey = (): string => {
    const runs = this.state.runs;
    if (runs !== this.idsFor) {
      const ids = new Set<number>();
      for (const r of runs) for (const c of r.receipts) if (c.pendingId !== undefined) ids.add(c.pendingId);
      this.idsKey = [...ids].sort((a, b) => a - b).join(",");
      this.idsFor = runs;
    }
    return this.idsKey;
  };
}

/** The app's one thread. */
export const assistantStore = new AssistantStore();

// ---------- Opening the panel ----------

/**
 * Opens ?panel=assistant through the Inspector (Back and focus return work), unless a full view
 * of the thread is already on screen. That is decided by what is mounted, not by the route: a
 * page that renders `<Thread variant="page">` registers itself, and any page that doesn't still
 * gets the panel, so a hand-off never vanishes.
 */
export function openAssistantPanel() {
  if (typeof window === "undefined" || assistantStore.hasView) return;
  openPanel("assistant");
}

/**
 * One Ask: the header label, what is sent and the mode. `subject` names the object it acts on in
 * the run's header ("Break it down: “Write the pricing experiment”") and `ref` carries its id to
 * the model ("task t12") in the [Ask: …] marker, so neither has to sit in the message's prose.
 */
export type AskRequest = { label: string; message: string; mode: string; send?: boolean; subject?: string; ref?: string };

/**
 * Every in-page Ask action calls this (§3.8): opens the Assistant panel and streams the run into
 * the shared thread. `send: false` places the text in the composer instead (palette Tab).
 */
export function askAssistant(opts: AskRequest): void {
  openAssistantPanel();
  assistantStore.ensureLoaded();
  if (opts.send === false) {
    assistantStore.placeDraft(opts.message);
    return;
  }
  assistantStore.send(opts.message, opts.mode, { label: opts.label, origin: "ask", subject: opts.subject, ref: opts.ref });
}

// ---------- Page context ----------

const ROUTE_CONTEXT: Record<string, string> = {
  "/": "Today",
  "/tasks": "Tasks",
  "/calendar": "Calendar",
  "/university": "University",
  "/projects": "Projects",
  "/goals": "Goals and habits",
  "/learning": "Learning",
  "/content": "Content",
  "/fitness": "Fitness",
  "/analytics": "Review",
  "/memory": "Memory",
  "/settings": "Settings",
  "/welcome": "Setup",
};

function routeContext(pathname: string | null): string | null {
  return pathname ? (ROUTE_CONTEXT[pathname] ?? null) : null;
}

let contexts: { id: number; label: string }[] = [];
let contextSeq = 0;
const contextListeners = new Set<() => void>();
const registered = () => contexts[contexts.length - 1]?.label ?? null;
const subscribeContext = (fn: () => void) => {
  contextListeners.add(fn);
  return () => void contextListeners.delete(fn);
};

/**
 * A page or open entity names what the person is looking at ("CSC 263", "ZamonPrep"). The most
 * recently mounted one wins; it is attached to messages sent while it is mounted.
 */
export function useAssistantContext(label: string | null | undefined): void {
  useEffect(() => {
    if (!label) return;
    const entry = { id: ++contextSeq, label };
    contexts = [...contexts, entry];
    contextListeners.forEach((l) => l());
    return () => {
      contexts = contexts.filter((c) => c !== entry);
      contextListeners.forEach((l) => l());
    };
  }, [label]);
}

/** What a send would attach right now: the registered context, else the page's name. */
export function currentContext(): string | null {
  return registered() ?? (typeof window === "undefined" ? null : routeContext(window.location.pathname));
}

/** The context line under the composer ("Context: CSC 263"). Uses usePathname: render under Suspense. */
export function useAssistantPageContext(): string | null {
  const label = useSyncExternalStore(subscribeContext, registered, () => null);
  const pathname = usePathname();
  return label ?? routeContext(pathname);
}

// ---------- React bindings ----------

const StoreContext = createContext<AssistantStore | null>(null);
const OfflineContext = createContext<boolean | undefined>(undefined);

/** Scopes a different store (kit specimens) or a forced offline state to a subtree. */
export function AssistantProvider({
  store,
  offline,
  children,
}: {
  store?: AssistantStore;
  offline?: boolean;
  children: ReactNode;
}) {
  const parentStore = useContext(StoreContext);
  const parentOffline = useContext(OfflineContext);
  return createElement(
    StoreContext.Provider,
    { value: store ?? parentStore },
    createElement(OfflineContext.Provider, { value: offline ?? parentOffline }, children),
  );
}

export function useAssistantStore(): AssistantStore {
  return useContext(StoreContext) ?? assistantStore;
}

/**
 * True when there is no API key: every Ask control renders disabled with OFFLINE_REASON. The
 * shell's answer, unless an AssistantProvider forces it (kit specimens).
 */
export function useAssistantOffline(): boolean {
  const forced = useContext(OfflineContext);
  const shell = useShellOffline();
  return forced ?? shell;
}

/** Whether useAssistantOffline's answer is final: forced by an AssistantProvider, or the shell has answered. */
export function useAssistantKeyKnown(): boolean {
  const forced = useContext(OfflineContext);
  const known = useShellKeyKnown();
  return forced !== undefined || known;
}

/** The tooltip on every disabled Ask control (§3.12); one copy, owned by the shell. */
export { OFFLINE_REASON };

export type AssistantThread = {
  runs: readonly Run[];
  busy: boolean;
  stop(): void;
  send(text: string, mode?: string, opts?: SendOptions): boolean;
  clear(): Promise<void>;
  status: ThreadState["status"];
  loadError: string | null;
  truncated: boolean;
  reload(): Promise<void>;
  retry(run: Run): void;
  retryReceipt(receipt: Receipt): void;
  draft: string;
  setDraft(text: string): void;
  /** Puts text in the composer, unsent, and moves focus there (starters, palette Tab). */
  placeDraft(text: string): void;
  focusNonce: number;
  /** Claims the latest focus request: true once per request (the composer's takeFocus). */
  takeFocus(): boolean;
  lastMessage(): string | null;
};

/** The shared thread for the panel and /ai. Loads history on first use. */
export function useAssistantThread(): AssistantThread {
  const store = useAssistantStore();
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getServerState);
  useEffect(() => store.ensureLoaded(), [store]);
  return useMemo(
    () => ({
      runs: state.runs,
      busy: state.busy,
      stop: store.stop,
      send: store.send,
      clear: store.clear,
      status: state.status,
      loadError: state.loadError,
      truncated: state.truncated,
      reload: store.load,
      retry: store.retry,
      retryReceipt: store.retryReceipt,
      draft: state.draft,
      setDraft: store.setDraft,
      placeDraft: store.placeDraft,
      focusNonce: state.focusNonce,
      takeFocus: store.takeFocus,
      lastMessage: store.lastMessage,
    }),
    [state, store],
  );
}

/**
 * How each pending receipt stands: still waiting, or approved, kept, failed, undone or withdrawn,
 * here or elsewhere (another tab, the Inbox, before a reload). Reads the statuses of every pending id in
 * the thread from GET /api/pending (one request for all runs) only while `enabled` (a run shows a
 * receipt this tab hasn't seen decided); refreshAll after a decision reads them again.
 */
export function usePendingState(enabled: boolean): (id: number) => PendingState {
  const store = useAssistantStore();
  const version = useSyncExternalStore(store.subscribe, store.getResolvedVersion, () => 0);
  const ids = useSyncExternalStore(store.subscribe, store.pendingIdsKey, () => "");
  const { data } = useData<PendingStatusRow[]>(enabled && store.options.livePending && ids ? `/api/pending?ids=${ids}` : null);
  const live = data ?? null;
  return useCallback(
    (id: number) => {
      // `version` changes after markResolved, so the reader is new and receipts re-render.
      void version;
      return store.pendingStateOf(id, live);
    },
    [store, live, version],
  );
}

