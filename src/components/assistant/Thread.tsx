"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Skeleton, ErrorRow } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import { formatDay, fmtTime } from "@/lib/format";
import { AgentRun } from "./AgentRun";
import { useAssistantStore, useAssistantThread, type Run } from "./store";

export type ThreadProps = {
  /**
   * panel: the 400px Inspector column. page: the /ai 720px Document column. A page thread registers as the
   * thread's full view, so asks stream into it instead of opening the panel over it.
   */
  variant?: "panel" | "page";
  /** Shown when there are no turns yet: the contextual starters (see Starters). */
  empty?: ReactNode;
  /** Opens the approvals for a pending receipt (Inbox panel, or the /ai tray). */
  onReview?: (pendingId: number) => void;
  className?: string;
};

const GAP_MS = 30 * 60_000;
const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * "Today at 07:12", "Yesterday at 21:40", "Tue, Oct 6 at 09:00": drawn before the first turn and
 * wherever turns are more than 30 minutes apart, always with the time, so every divider reads alike.
 */
function dividerLabel(at: number, prev: number | null, now: Date): string | null {
  const d = new Date(at);
  if (prev !== null && at - prev <= GAP_MS) return null;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const day = sameDay(d, now) ? "Today" : sameDay(d, yesterday) ? "Yesterday" : formatDay(localDay(d), now);
  return `${day} at ${fmtTime(d)}`;
}

function Divider({ children }: { children: ReactNode }) {
  return (
    <div role="separator" className="flex h-8 items-center justify-center text-meta text-fg-3">
      {children}
    </div>
  );
}

/** A person's turn: right-aligned on --selected, never accent; the time shows on hover. */
function UserTurn({ run }: { run: Run }) {
  const at = new Date(run.startedAt);
  return (
    <div className="flex flex-col items-end">
      <div className="group/turn flex max-w-full items-end justify-end gap-2">
        <time
          dateTime={at.toISOString()}
          // No hover on touch: the time stays visible there.
          className="mb-2.5 shrink-0 text-meta text-fg-3 opacity-0 transition-opacity duration-150 group-hover/turn:opacity-100 [@media(hover:none)]:opacity-100"
        >
          {fmtTime(at)}
        </time>
        <p className="max-w-[80%] rounded-xl bg-selected px-3.5 py-2.5 text-reading whitespace-pre-wrap text-fg [overflow-wrap:anywhere] max-md:max-w-[88%]">
          {run.message}
        </p>
      </div>
      {run.context && <p className="mt-1 text-meta text-fg-3">Context: {run.context}</p>}
    </div>
  );
}

/** The nearest scrolling ancestor; the thread never scrolls the document itself. */
function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (overflowY === "auto" || overflowY === "scroll") return p;
  }
  return null;
}

/**
 * The shared conversation (§3.8, §5.11): day dividers, turns and runs, bottom-anchored. New
 * content keeps the view pinned to the latest turn while the person is at the bottom.
 */
export function Thread({ variant = "page", empty, onReview, className }: ThreadProps) {
  const thread = useAssistantThread();
  const store = useAssistantStore();
  const now = useNow(60_000);
  const anchor = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const count = useRef(0);

  useEffect(() => (variant === "page" ? store.registerView() : undefined), [store, variant]);

  // Track whether the person is reading the latest turn.
  useEffect(() => {
    const scroller = scrollerOf(anchor.current);
    if (!scroller) return;
    const onScroll = () => {
      pinned.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [thread.status]);

  // Pin to the bottom on first paint, on every new turn, and as the live run grows (when pinned).
  useLayoutEffect(() => {
    const scroller = scrollerOf(anchor.current);
    const added = thread.runs.length > count.current;
    count.current = thread.runs.length;
    if (scroller && (added || pinned.current)) {
      scroller.scrollTop = scroller.scrollHeight;
      pinned.current = true;
    }
  }, [thread.runs]);

  const { runs, status } = thread;

  if (!runs.length && (status === "idle" || status === "loading")) {
    return (
      <div aria-hidden className={cx("flex flex-col gap-6", className)}>
        <Skeleton className="ml-auto h-11 w-3/5 rounded-xl" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    );
  }
  if (!runs.length && status === "error") {
    return (
      <ErrorRow
        className={className}
        message="Couldn't load the conversation."
        detail={thread.loadError ?? undefined}
        onRetry={() => void thread.reload()}
      />
    );
  }

  return (
    <div className={cx("flex min-w-0 flex-col", className)} data-thread={variant}>
      {!runs.length && empty}
      {thread.truncated && <Divider>Earlier messages</Divider>}
      {runs.map((run, i) => {
        const label = now ? dividerLabel(run.startedAt, i ? runs[i - 1].startedAt : null, now) : null;
        const typed = run.origin === "chat" && !!run.message;
        const replied = !(run.fromHistory && !run.answer.trim() && !run.receipts.length);
        return (
          <Fragment key={run.id}>
            {label && <Divider>{label}</Divider>}
            <div className={cx("flex flex-col gap-3 [overflow-anchor:none]", i > 0 && !label && "mt-6", label && "mt-2")}>
              {typed && <UserTurn run={run} />}
              {(replied || !typed) && (
                <AgentRun
                  run={run}
                  onStop={thread.stop}
                  onRetry={thread.retry}
                  onReview={onReview}
                  onRetryReceipt={thread.retryReceipt}
                />
              )}
            </div>
          </Fragment>
        );
      })}
      <div ref={anchor} aria-hidden className="h-px shrink-0 [overflow-anchor:auto]" />
    </div>
  );
}
