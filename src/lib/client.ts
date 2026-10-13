"use client";

// The client data layer (docs/DESIGN.md §3.11): a module-level stale-while-revalidate cache with
// deduped requests, optimistic mutations that roll back, and deferred commits for destructive
// actions. Cached data paints immediately; skeletons only show on a cache miss.

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";

// ---------- Requests ----------

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * What a failed request says, after "Couldn't save the change." (§6.7, §6.8): the cause and the
 * fix, never a transport string ("HTTP 500", "Failed to fetch") or a server's internal one ("not
 * found", "unknown table").
 */
export const ERROR_SENTENCE = {
  offline: "The server isn't responding. Check that Personal OS is running, then retry.",
  server: "The server hit an error. Retry, or reload the page.",
  gone: "It no longer exists. Reload the page.",
} as const;

/** A server message already written for people: capitalized, a full stop, no payload or env names. */
const isSentence = (s: string) => /^[A-Z]/.test(s) && /[.!?]$/.test(s.trim()) && !/[{}[\]]|[A-Z_]{6,}|\bHTTP\b/.test(s);

/** The sentence for a failed response: its status and the server's `error`, if any. */
export function errorSentence(status: number, serverMessage?: string | null): string {
  if (status === 404 || /\bnot found\b/i.test(serverMessage ?? "")) return ERROR_SENTENCE.gone;
  if (serverMessage && isSentence(serverMessage)) return serverMessage;
  return ERROR_SENTENCE.server;
}

/** A failed request. `message` is the sentence the UI shows; `status` (null offline) and `raw` are for code. */
export class ApiError extends Error {
  readonly status: number | null;
  readonly raw: string | null;
  constructor(message: string, status: number | null, raw: string | null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.raw = raw;
  }
}

function jsonInit(method: string, body: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

/**
 * Fetches JSON and keeps the raw text, so an unchanged response can keep its old object. Every
 * failure becomes one sentence here, once, so toasts, ErrorRows and forms all say the same thing.
 */
async function request<T>(url: string, method = "GET", body?: unknown): Promise<{ data: T; raw: string }> {
  let res: Response;
  try {
    res = await fetch(url, { ...jsonInit(method, body), cache: "no-store" });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(ERROR_SENTENCE.offline, null, errorMessage(e));
  }
  const raw = await res.text();
  let data: unknown = {};
  try {
    if (raw) data = JSON.parse(raw);
  } catch {
    // Not JSON: callers get {} as before.
  }
  if (!res.ok) {
    const server = (data as { error?: unknown } | null)?.error;
    const said = typeof server === "string" ? server : null;
    throw new ApiError(errorSentence(res.status, said), res.status, said);
  }
  return { data: data as T, raw };
}

export async function api<T = unknown>(url: string, method = "GET", body?: unknown): Promise<T> {
  return (await request<T>(url, method, body)).data;
}

// ---------- Toasts ----------

export type ToastAction = { label: string; run: () => void };
/** What the data layer asks the Toaster to show: failures with Retry, deferred commits with Undo. */
export type ToastRequest = {
  message: string;
  detail?: string;
  tone?: "error";
  actions?: ToastAction[];
  duration?: number;
  /**
   * Called once when the toast leaves: its timer ran out ("timeout"), it was dismissed, or one of
   * its actions was clicked ("action"). A deferred commit sends its request from here.
   */
  onClose?: (reason: "timeout" | "dismiss" | "action") => void;
};

const toasters = new Set<(t: ToastRequest) => void>();

/** The Toaster subscribes here so data-layer errors and Undo prompts reach the screen. */
export function onToast(show: (t: ToastRequest) => void): () => void {
  toasters.add(show);
  return () => void toasters.delete(show);
}

/** False when no Toaster is mounted, so nothing was shown. */
function showToast(t: ToastRequest): boolean {
  toasters.forEach((show) => show(t));
  if (!toasters.size && t.tone === "error") console.error(t.message, t.detail ?? "");
  return toasters.size > 0;
}

// ---------- Cache ----------

/** `errorStatus` is the failed response's HTTP status: null with no error, or when the server didn't answer. */
type Entry = { data: unknown; raw: string | null; error: string | null; errorStatus: number | null; validating: boolean; at: number };
type Overlay = { match: (url: string) => boolean; fn: (data: unknown) => unknown };

const DEDUPE_MS = 2000;
const cache = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
const inflight = new Map<string, { epoch: number; promise: Promise<void> }>();
/** Optimistic changes still pending on the server; they are reapplied to every fresh response. */
const overlays = new Set<Overlay>();
/** Bumped by every local write. A response requested before the bump is stale and dropped. */
let epoch = 0;
/** Entries fetched before the last refreshAll() revalidate on their next mount. */
let freshAfter = 0;

function write(url: string, patch: Partial<Entry>) {
  const prev = cache.get(url) ?? { data: null, raw: null, error: null, errorStatus: null, validating: false, at: 0 };
  cache.set(url, { ...prev, ...patch });
  listeners.get(url)?.forEach((notify) => notify());
}

function listen(url: string, notify: () => void) {
  let set = listeners.get(url);
  if (!set) listeners.set(url, (set = new Set()));
  set.add(notify);
  return () => {
    set.delete(notify);
    if (!set.size) listeners.delete(url);
  };
}

function withOverlays(url: string, data: unknown) {
  for (const o of overlays) if (data != null && o.match(url)) data = o.fn(data);
  return data;
}

function revalidate(url: string): Promise<void> {
  const running = inflight.get(url);
  if (running?.epoch === epoch) return running.promise;
  const started = epoch;
  write(url, { validating: true });
  const promise = request(url)
    .then(
      ({ data, raw }) => {
        if (started !== epoch) return;
        // An unchanged response keeps the same object, so nothing re-renders.
        if (cache.get(url)?.raw === raw) return write(url, { error: null, errorStatus: null, at: Date.now() });
        const shown = withOverlays(url, data);
        // Data with pending changes applied is not the server's, so it never counts as unchanged.
        write(url, { data: shown, raw: shown === data ? raw : null, error: null, errorStatus: null, at: Date.now() });
      },
      (e: unknown) => {
        if (started === epoch) write(url, { error: errorMessage(e), errorStatus: e instanceof ApiError ? e.status : null });
      },
    )
    .finally(() => {
      if (inflight.get(url)?.promise !== promise) return;
      inflight.delete(url);
      write(url, { validating: false });
    });
  inflight.set(url, { epoch: started, promise });
  return promise;
}

/** Revalidates every mounted URL. Unmounted entries revalidate when next used. */
export function refreshAll(): Promise<void> {
  freshAfter = Date.now();
  return Promise.all([...listeners.keys()].map(revalidate)).then(() => undefined);
}

/**
 * The tables a write to a table can change besides itself: rows whose links a delete clears or
 * cascades (lib/db foreign keys), and prep and syllabus rules an assessment's date moves.
 */
const REACHES: Readonly<Record<string, readonly string[]>> = {
  goals: ["projects", "tasks", "habits"],
  projects: ["tasks", "courses", "memories", "metrics", "experiments", "content_items", "skills", "resources"],
  courses: ["assessments", "tasks", "events", "memories"],
  assessments: ["tasks", "memories"],
  calendar_sources: ["events"],
  skills: ["resources"],
};

/** The table a write to `url` changes, or null when it could change anything (an assistant run, an import). */
function writtenTable(url: string): string | null {
  const path = url.split("?")[0];
  const data = /^\/api\/data\/([a-z_]+)(?:\/|$)/.exec(path);
  if (data) return data[1];
  if (/^\/api\/tasks\/\d+\/action$/.test(path) || path === "/api/focus") return "tasks";
  return null;
}

/**
 * Whether the cached `url` can show what a write to `writeUrl` changed. A plain table list
 * (/api/data/<table>, filtered or not) shows only its table, so it is touched only by writes that
 * reach that table; everything else (the dashboard, the shell, the ranked list, a calendar range,
 * a workspace) is built from many tables and always is.
 */
export function touchedBy(writeUrl: string): (url: string) => boolean {
  const table = writtenTable(writeUrl);
  if (!table) return () => true;
  const reach = new Set([table, ...(REACHES[table] ?? [])]);
  return (url) => {
    const list = /^\/api\/data\/([a-z_]+)(?:[/?]|$)/.exec(url);
    return !list || reach.has(list[1]);
  };
}

/**
 * After a write to `writeUrl` lands: revalidates the mounted URLs it can have changed, and marks
 * the unmounted ones stale for their next use. A task completed on Goals no longer re-downloads
 * the memories, the workouts and every other list on the page.
 */
export function refreshAfter(writeUrl: string): Promise<void> {
  const touched = touchedBy(writeUrl);
  for (const [url, entry] of cache) if (!listeners.has(url) && touched(url)) cache.set(url, { ...entry, at: 0 });
  return Promise.all([...listeners.keys()].filter(touched).map(revalidate)).then(() => undefined);
}

/**
 * Revalidates every cached URL, mounted or not, and resolves once all have answered. The route
 * error boundary's Try again runs it first: a page that crashed on a cached list has unmounted its
 * readers, so refreshAll would leave that list as it was and the retry would crash on it again.
 */
export function refreshCache(): Promise<void> {
  freshAfter = Date.now();
  return Promise.all([...cache.keys()].map(revalidate)).then(() => undefined);
}

/** Warms the cache before a page needs it (palette "Go to", nav hover). Deduped with in-flight requests. */
export function preload(url: string): Promise<void> {
  return revalidate(url);
}

/** The cached value for a URL, if any; for instant reads such as the palette's task search. */
export function readCache<T>(url: string): T | undefined {
  return cache.get(url)?.data as T | undefined;
}

/** Every cached value whose URL matches, newest request last: a lookup across scoped lists. */
export function readCaches<T>(match: (url: string) => boolean): T[] {
  return [...cache].filter(([url, entry]) => entry.data != null && match(url)).map(([, entry]) => entry.data as T);
}

let watchingVisibility = false;
function revalidateOnReturn() {
  if (watchingVisibility || typeof document === "undefined") return;
  watchingVisibility = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refreshAll();
  });
  // The Mac app dispatches pos:refresh after it changes data from the menu bar or the notch island,
  // so the page shows the change at once rather than at its next poll.
  window.addEventListener("pos:refresh", () => void refreshAll());
}

type View<T> = { data: T | null; error: string | null; errorStatus: number | null; validating: boolean };
const EMPTY: View<never> = { data: null, error: null, errorStatus: null, validating: false };

export type UseDataOptions = {
  /**
   * Also revalidate every `refreshMs` while the tab is visible (the shell polls /api/shell every
   * 30s). Requests stay deduped, so several components polling one URL cost one request.
   */
  refreshMs?: number;
};

/**
 * Stale-while-revalidate read. Returns cached data at once and revalidates in the background.
 * `data` is null only on a cache miss. Components re-render when data or error change, and on
 * validation changes only if they read `isValidating`. `error` is the sentence to show;
 * `errorStatus` is its HTTP status for code that branches on it (`=== 404`: the record is gone),
 * null when there is no error or the server didn't answer.
 */
export function useData<T>(url: string | null, opts: UseDataOptions = {}): {
  data: T | null;
  error: string | null;
  errorStatus: number | null;
  reload: () => Promise<void>;
  readonly isValidating: boolean;
} {
  const tracksValidating = useRef(false);
  const view = useRef<View<T>>(EMPTY);
  const subscribe = useCallback((notify: () => void) => (url ? listen(url, notify) : () => {}), [url]);
  const getSnapshot = () => {
    const entry = url ? cache.get(url) : undefined;
    const next: View<T> = {
      data: (entry?.data ?? null) as T | null,
      error: entry?.error ?? null,
      errorStatus: entry?.errorStatus ?? null,
      validating: entry?.validating ?? false,
    };
    const prev = view.current;
    const same =
      prev.data === next.data &&
      prev.error === next.error &&
      prev.errorStatus === next.errorStatus &&
      (!tracksValidating.current || prev.validating === next.validating);
    return same ? prev : (view.current = next);
  };
  const state = useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);

  useEffect(() => {
    if (!url) return;
    revalidateOnReturn();
    const entry = cache.get(url);
    if (!entry || entry.error || entry.at < freshAfter || Date.now() - entry.at > DEDUPE_MS) void revalidate(url);
  }, [url]);

  const { refreshMs } = opts;
  useEffect(() => {
    if (!url || !refreshMs || refreshMs <= 0) return;
    const id = setInterval(() => {
      const entry = cache.get(url);
      // Several pollers of one URL share a request; a fresh entry is left alone.
      if (document.visibilityState === "visible" && (!entry || Date.now() - entry.at >= refreshMs / 2)) void revalidate(url);
    }, refreshMs);
    return () => clearInterval(id);
  }, [url, refreshMs]);

  const reload = useCallback(() => (url ? revalidate(url) : Promise.resolve()), [url]);
  return {
    data: state.data,
    error: state.error,
    errorStatus: state.errorStatus,
    reload,
    get isValidating() {
      tracksValidating.current = true;
      return state.validating;
    },
  };
}

// ---------- Mutations ----------

/** The local cache as an optimistic change sees it. `update` applies to every cached URL it matches. */
export type CacheDraft = {
  get: <T>(url: string) => T | undefined;
  update: <T>(match: string | ((url: string) => boolean), fn: (data: T) => T) => void;
};

/** Applies an optimistic change now, and to every response until it is released or reverted. */
function applyLocal(change: (draft: CacheDraft) => void) {
  const saved = new Map<string, Pick<Entry, "data" | "raw">>();
  const mine: Overlay[] = [];
  change({
    get: <T>(url: string) => cache.get(url)?.data as T | undefined,
    update: <T>(match: string | ((url: string) => boolean), fn: (data: T) => T) => {
      const o: Overlay = { match: typeof match === "string" ? (u) => u === match : match, fn: fn as (data: unknown) => unknown };
      mine.push(o);
      overlays.add(o);
      for (const [url, entry] of cache) {
        if (entry.data == null || !o.match(url)) continue;
        const next = o.fn(entry.data);
        // A change that leaves this entry as it was keeps its raw text, so nothing re-renders later.
        if (next === entry.data) continue;
        if (!saved.has(url)) saved.set(url, { data: entry.data, raw: entry.raw });
        write(url, { data: next, raw: null });
      }
    },
  });
  epoch++;
  const release = () => mine.forEach((o) => overlays.delete(o));
  return {
    /** The server has the change; the next response replaces the optimistic data. */
    release,
    /** The change failed or was undone: restore what was cached, then resync. */
    revert: () => {
      release();
      epoch++;
      saved.forEach((entry, url) => write(url, entry));
      void refreshAll();
    },
  };
}

export type MutateOptions = {
  optimistic?: (cache: CacheDraft) => void;
  /** Restores state outside the cache (a component's local state) when the request fails. */
  rollback?: () => void;
  /** The error toast ("Couldn't complete “Email TA”."), or false when the caller reports errors itself. */
  toast?: string | false;
};

/**
 * Sends a change and revalidates what it can have changed (refreshAfter). Rejects on failure, as
 * before. With options, the change is applied locally first, rolled back on failure, and the
 * failure shows a toast with Retry; callers still catch.
 */
export async function mutate<T = unknown>(url: string, method: string, body?: unknown, opts?: MutateOptions): Promise<T> {
  const local = opts?.optimistic ? applyLocal(opts.optimistic) : null;
  try {
    const result = await api<T>(url, method, body);
    local?.release();
    epoch++;
    void refreshAfter(url);
    return result;
  } catch (e) {
    local?.revert();
    opts?.rollback?.();
    if (opts && opts.toast !== false)
      showToast({
        tone: "error",
        message: opts.toast ?? "Couldn't save the change.",
        detail: errorMessage(e),
        actions: [{ label: "Retry", run: () => void mutate(url, method, body, opts).catch(() => undefined) }],
      });
    throw e;
  }
}

export type DeferOptions = {
  /** Hides the item locally right away, usually by filtering it out of cached lists. */
  optimistic?: (cache: CacheDraft) => void;
  rollback?: () => void;
  /**
   * The Undo toast ("Deleted “Learn Rust”"). The request goes out when it closes other than by Undo.
   * Omit it to show your own toast: its Undo calls `undo` and any other close calls `commit`.
   */
  toast?: string;
  /** The error toast if the request fails when it is finally sent. */
  error?: string;
  /** How long the Undo toast shows (the Toaster's 6s by default). It pauses on hover, focus and a hidden tab. */
  delayMs?: number;
};

export type DeferredCommit = {
  /** Cancels the request and restores the item. False once the request has been sent. */
  undo: () => boolean;
  /** Sends the request now instead of waiting for the toast to close. */
  commit: () => void;
};

const pendingFlushes = new Set<() => void>();
let watchingPagehide = false;

function flushOnPagehide() {
  if (watchingPagehide || typeof window === "undefined") return;
  watchingPagehide = true;
  window.addEventListener("pagehide", () => pendingFlushes.forEach((flush) => flush()));
}

/**
 * Destructive actions (delete, dismiss, clear all, disconnect) commit late: the item hides now and
 * the request goes out when the Undo toast closes. The toast is the only clock, so Undo works for as
 * long as it is on screen, however long hover, focus or a hidden tab hold it. If the page closes
 * first, the request goes out with keepalive. Undo cancels the request.
 */
export function deferCommit(url: string, method: string, body?: unknown, opts: DeferOptions = {}): DeferredCommit {
  flushOnPagehide();
  const local = opts.optimistic ? applyLocal(opts.optimistic) : null;
  let settled = false;
  const settle = () => {
    if (settled) return false;
    settled = true;
    pendingFlushes.delete(flush);
    return true;
  };
  const flush = () => {
    if (!settle()) return;
    local?.release();
    void fetch(url, { ...jsonInit(method, body), keepalive: true }).catch(() => undefined);
  };
  const commit = () => {
    if (!settle()) return;
    request(url, method, body).then(
      () => {
        local?.release();
        epoch++;
        void refreshAfter(url);
      },
      (e: unknown) => {
        local?.revert();
        opts.rollback?.();
        showToast({
          tone: "error",
          message: opts.error ?? "Couldn't save the change.",
          detail: errorMessage(e),
          actions: [{ label: "Retry", run: () => void mutate(url, method, body, { optimistic: opts.optimistic, toast: opts.error }).catch(() => undefined) }],
        });
      },
    );
  };
  const undo = () => {
    if (!settle()) return false;
    local?.revert();
    opts.rollback?.();
    return true;
  };
  pendingFlushes.add(flush);
  if (opts.toast) {
    const shown = showToast({
      message: opts.toast,
      actions: [{ label: "Undo", run: undo }],
      duration: opts.delayMs,
      // Closing by "action" is Undo, which cancels by itself.
      onClose: (reason) => {
        if (reason !== "action") commit();
      },
    });
    // With no Toaster mounted there is no Undo to wait for.
    if (!shown) commit();
  }
  return { undo, commit };
}

// ---------- Assistant stream ----------

/** /api/chat's events (lib/ai/orchestrator ChatEvent): `delta` streams a text block, `text` closes it. */
export type ChatEvent =
  | { type: "action"; action: { tool: string; ok: boolean; summary: string; pending_id?: number; readOnly: boolean } }
  | { type: "delta"; text: string }
  | { type: "text"; text: string }
  | { type: "error"; error: string }
  | { type: "done"; text: string; actions: { tool: string; ok: boolean; summary: string; pending_id?: number }[] };

/** POST to /api/chat and consume the NDJSON event stream. Pass a signal to stop it. Callers refresh data afterwards. */
export async function sendChat(message: string, mode: string, onEvent: (e: ChatEvent) => void, opts: { signal?: AbortSignal } = {}) {
  const res = await fetch("/api/chat", { ...jsonInit("POST", { message, mode }), signal: opts.signal });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string } | null)?.error ?? `HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line) as ChatEvent);
    }
  }
}

// ---------- Clock ----------

type Clock = { read: () => number; subscribe: (notify: () => void) => () => void };
const clocks = new Map<number, Clock>();

/** One shared clock per step, ticking on step boundaries (09:13:00, 09:13:30, …). */
function clock(step: number): Clock {
  let c = clocks.get(step);
  if (!c) {
    // One reading per synchronous pass: React reads a snapshot twice in a row and warns ("should
    // be cached") when a step boundary falls between the two reads; components in one render
    // also agree on the time.
    let held: number | null = null;
    c = {
      read: () => {
        if (held === null) {
          held = Math.floor(Date.now() / step) * step;
          queueMicrotask(() => {
            held = null;
          });
        }
        return held;
      },
      subscribe: (notify) => {
        let id: ReturnType<typeof setTimeout>;
        const tick = () => {
          id = setTimeout(() => {
            notify();
            tick();
          }, step - (Date.now() % step) + 5);
        };
        tick();
        return () => clearTimeout(id);
      },
    };
    clocks.set(step, c);
  }
  return c;
}

/** The current time, floored to `stepMs` (30s by default; 1000 for a running timer). Null during prerender. */
export function useNow(stepMs = 30_000): Date | null {
  const c = clock(stepMs);
  const t = useSyncExternalStore(c.subscribe, c.read, () => 0);
  return useMemo(() => (t ? new Date(t) : null), [t]);
}

