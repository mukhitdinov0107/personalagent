"use client";

import { useState } from "react";
import Link from "next/link";
import {
  CalendarClock,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CircleMinus,
  CircleX,
  Clock,
  Copy,
  type LucideIcon,
} from "lucide-react";
import { Button, IconButton, buttonClass } from "@/components/ui/Button";
import { Icon, StopFilled } from "@/components/ui/glyphs";
import { ErrorRow } from "@/components/ui/States";
import { toast } from "@/components/ui/Toast";
import { cx, focusRing } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import { fmtTime } from "@/lib/format";
import { AskButton } from "./AskButton";
import { fmtElapsed, runErrorDetail, TRACE_START, traceSummary, type Receipt } from "./humanize";
import { Markdown } from "./Markdown";
import { useAssistantOffline, useAssistantStore, usePendingState, type PendingState, type Run } from "./store";

export type AgentRunProps = {
  run: Run;
  /**
   * label: an Ask run ("Plan my day", Working 4s, Stop). event: a scheduler run ("Morning plan,
   * ran automatically at 07:00"). none: a typed turn, whose user bubble is the header. Defaults by origin.
   */
  header?: "label" | "event" | "none";
  onStop?: () => void;
  /** Re-sends a run that failed. */
  onRetry?: (run: Run) => void;
  /** Opens the approvals (Inbox panel, the /ai tray). Shows See changes on pending receipts. */
  onReview?: (pendingId: number) => void;
  /** Asks the assistant to try a failed change again. */
  onRetryReceipt?: (receipt: Receipt) => void;
  /**
   * A "Continue in Assistant" link under the run, for runs hosted outside the thread (a capture
   * toast, a page's own result). Never inside the panel or /ai: they are the assistant.
   */
  continueHref?: string;
  className?: string;
};

const AUTOMATIC: Record<string, { icon: LucideIcon; href: string; link: string }> = {
  "Morning plan": { icon: CalendarClock, href: "/", link: "Open Today" },
  "Weekly review": { icon: ChartColumn, href: "/analytics", link: "Open Review" },
  "Daily review": { icon: ChartColumn, href: "/analytics", link: "Open Review" },
};

/** "Working 4s": ticks every second, only while mounted (only running runs mount it). */
function Elapsed({ since, prefix }: { since: number; prefix?: string }) {
  const now = useNow(1000);
  const text = now ? fmtElapsed(now.getTime() - since) : "";
  return (
    <span className="shrink-0 text-meta text-fg-3 tabular">
      {prefix}
      {prefix && text ? " " : ""}
      {text}
    </span>
  );
}

/** Reads, in the present tense while running; one past-tense line once done, which expands. */
function Trace({ run, showElapsed }: { run: Run; showElapsed: boolean }) {
  const [open, setOpen] = useState(false);
  const running = run.status === "running";
  const reads = run.trace.length;
  const line = running
    ? (run.trace[reads - 1]?.present ?? TRACE_START)
    : traceSummary({ ms: run.endedAt === null ? null : run.endedAt - run.startedAt, reads, stopped: run.status === "stopped" });
  const steps = [...new Set(run.trace.map((s) => s.past))];
  const body = (
    <>
      <span className="min-w-0 truncate">{line}</span>
      {showElapsed && running && <Elapsed since={run.startedAt} />}
    </>
  );

  if (!reads) {
    // The empty slot keeps the text where it will be once a read adds the chevron: no jump.
    return (
      <p className="flex min-h-7 items-center gap-2.5 text-meta text-fg-3">
        <span aria-hidden className="size-4 shrink-0" />
        <span className="flex min-w-0 items-center gap-1.5">{body}</span>
      </p>
    );
  }
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          "-ml-0.5 flex min-h-7 max-w-full items-center gap-2.5 rounded-md pr-1 pl-0.5 text-left text-meta text-fg-3 max-md:min-h-11",
          "transition-colors duration-150 hover:text-fg-2 hover:duration-0",
          focusRing,
        )}
      >
        {/* The chevron sits in the receipts' 16px icon slot with their 10px gap, so the trace and
            its receipts start their text on one edge. */}
        <span className="flex size-4 shrink-0 items-center justify-center">
          <Icon icon={open ? ChevronDown : ChevronRight} size={12} />
        </span>
        <span className="flex min-w-0 items-center gap-1.5">{body}</span>
      </button>
      {open && (
        <ul aria-label="What it read" className="mb-1 flex flex-col gap-0.5 pl-6.5 text-meta text-fg-3">
          {steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
          {running && <li>{run.trace[reads - 1].present}</li>}
        </ul>
      )}
    </div>
  );
}

const RECEIPT_ICON: Record<"ok" | "failed" | PendingState, { icon: LucideIcon; tone: string }> = {
  ok: { icon: Check, tone: "text-fg-2" },
  approved: { icon: Check, tone: "text-fg-2" },
  // Dashed means proposed (law 9): only a receipt still waiting keeps it. Decided ones are solid.
  pending: { icon: CircleDashed, tone: "text-fg-2" },
  kept: { icon: CircleMinus, tone: "text-fg-3" },
  undone: { icon: CircleMinus, tone: "text-fg-3" },
  withdrawn: { icon: CircleMinus, tone: "text-fg-3" },
  resolved: { icon: CircleMinus, tone: "text-fg-3" },
  failed: { icon: CircleX, tone: "text-bad" },
};

const RESOLVED_WORD: Record<Exclude<PendingState, "pending">, string> = {
  approved: "Approved",
  kept: "Kept",
  // Approved, but it failed as it ran (what it changed was already gone): it didn't happen.
  failed: "Failed",
  undone: "Undone",
  withdrawn: "Withdrawn",
  resolved: "Resolved",
};

function ReceiptRow({
  receipt,
  pending,
  onReview,
  onRetry,
}: {
  receipt: Receipt;
  pending: PendingState | null;
  onReview?: (id: number) => void;
  onRetry?: (receipt: Receipt) => void;
}) {
  const key = receipt.status === "pending" ? (pending ?? "pending") : receipt.status;
  const { icon, tone } = RECEIPT_ICON[key];
  const settled = receipt.status === "pending" && pending && pending !== "pending" ? pending : null;
  const text = settled ? (receipt.action ?? receipt.text) : receipt.text;
  // Ghost buttons hang their padding (-mr-2.5) so their label ends on the column edge, with the
  // status words and the run time above.
  const trailing = settled ? (
    <span className="text-meta text-fg-3">{RESOLVED_WORD[settled]}</span>
  ) : key === "pending" && onReview && receipt.pendingId !== undefined ? (
    <Button variant="ghost" size="sm" className="-mr-2.5" onClick={() => onReview(receipt.pendingId as number)}>
      See changes
    </Button>
  ) : key === "failed" && receipt.open ? (
    // What it changed no longer exists, so Retry would fail the same way: open its page instead.
    <Link href={receipt.open.href} data-touch="" className={buttonClass({ variant: "ghost", size: "sm", className: "-mr-2.5" })}>
      {receipt.open.label}
    </Link>
  ) : key === "failed" && onRetry ? (
    <AskButton variant="ghost" size="sm" className="-mr-2.5" onClick={() => onRetry(receipt)}>
      Retry
    </AskButton>
  ) : null;
  // 32px rows (44px on touch when there is a button). The icon and the trailing slot centre on the
  // first 20px line, so a receipt that wraps keeps them level with its first line.
  return (
    <li className={cx("flex items-start gap-2.5 py-1.5", trailing && !settled && "max-md:py-3")}>
      <Icon icon={icon} className={cx("mt-0.5", tone)} />
      <span className="min-w-0 flex-1 py-px text-ui text-fg-2">{text}</span>
      {trailing && <span className="flex h-5 shrink-0 items-center">{trailing}</span>}
    </li>
  );
}

function copy(text: string) {
  navigator.clipboard?.writeText(text).then(
    () => toast("Copied"),
    () => toast.error("Couldn't copy the reply."),
  );
}

/**
 * One assistant run (§4.19): header, trace, the answer first (text-reading, max 68ch), then
 * receipts for every change. Used for /ai turns, Inspector runs and capture follow-ups.
 */
export function AgentRun({ run, header, onStop, onRetry, onReview, onRetryReceipt, continueHref, className }: AgentRunProps) {
  const offline = useAssistantOffline();
  const store = useAssistantStore();
  // Only receipts still unresolved here need the pending table's statuses.
  const hasPending = run.receipts.some((r) => r.pendingId !== undefined && store.pendingStateOf(r.pendingId, null) === "pending");
  const pendingOf = usePendingState(hasPending);
  const mode = header ?? (run.origin === "ask" ? "label" : run.origin === "automatic" ? "event" : "none");
  const running = run.status === "running";
  const auto = AUTOMATIC[run.label] ?? { icon: Clock, href: "", link: "" };
  const partial = !!run.answer.trim() || run.receipts.length > 0 || run.trace.length > 0;

  return (
    <article aria-label={run.label || "Assistant reply"} aria-busy={running || undefined} className={cx("group/run min-w-0", className)}>
      {mode === "label" && (
        <div className="flex min-h-8 items-center gap-3">
          <p className="min-w-0 flex-1 truncate text-ui font-medium text-fg">{run.label}</p>
          {running ? (
            <>
              <Elapsed since={run.startedAt} prefix="Working" />
              {onStop && (
                <Button variant="ghost" size="sm" icon={StopFilled} className="-mr-2.5" onClick={onStop}>
                  Stop
                </Button>
              )}
            </>
          ) : (
            <time className="shrink-0 text-meta text-fg-3" dateTime={new Date(run.startedAt).toISOString()}>
              {fmtTime(new Date(run.startedAt))}
            </time>
          )}
        </div>
      )}
      {mode === "event" && (
        <div className="flex min-h-8 items-center gap-2">
          <Icon icon={auto.icon} className="text-fg-3" />
          <p className="min-w-0 flex-1 text-ui text-fg-2">
            {run.label}, ran automatically at {fmtTime(new Date(run.startedAt))}
          </p>
          {auto.href && (
            <Link
              href={auto.href}
              className={cx("flex shrink-0 items-center rounded-sm text-ui text-fg-2 hover:text-fg hover:underline max-md:min-h-11", focusRing)}
            >
              {auto.link}
            </Link>
          )}
        </div>
      )}

      {!run.fromHistory && (run.status !== "error" || partial) && <Trace run={run} showElapsed={mode === "none"} />}

      {run.answer.trim() && <Markdown text={run.answer} className={mode === "none" && run.fromHistory ? undefined : "mt-1"} />}

      {run.status === "error" && (
        <ErrorRow
          className="mt-2"
          message={partial ? "The assistant stopped partway." : "Couldn't reach the assistant."}
          detail={runErrorDetail(run.error ?? "") ?? undefined}
          onRetry={onRetry && !offline ? () => onRetry(run) : undefined}
        />
      )}

      {run.receipts.length > 0 && (
        <ul aria-label="Changes" className="mt-2 flex flex-col">
          {run.receipts.map((r, i) => (
            <ReceiptRow
              key={`${i}-${r.pendingId ?? r.text}`}
              receipt={r}
              pending={r.pendingId !== undefined ? pendingOf(r.pendingId) : null}
              onReview={onReview}
              onRetry={onRetryReceipt}
            />
          ))}
        </ul>
      )}

      {!running && run.answer.trim() && (
        // With a mouse, Copy is a hover row under the answer (§5.11). On touch nothing hovers, so it
        // is always shown and labeled: a bare icon under the receipts would read as a stray glyph.
        <div className="mt-1 flex h-7 items-center opacity-0 transition-opacity duration-150 group-hover/run:opacity-100 focus-within:opacity-100 max-md:h-11 [@media(hover:none)]:opacity-100">
          <IconButton icon={Copy} label="Copy reply" className="-ml-1.5 max-md:-ml-3 [@media(hover:none)]:hidden" onClick={() => copy(run.answer)} />
          <Button variant="ghost" size="sm" icon={Copy} flush="start" className="[@media(hover:hover)]:hidden" onClick={() => copy(run.answer)}>
            Copy reply
          </Button>
        </div>
      )}

      {continueHref && !running && (
        <div className="mt-1 flex justify-end">
          <Link
            href={continueHref}
            className={cx("flex items-center rounded-sm text-ui text-fg-2 hover:text-fg hover:underline max-md:min-h-11", focusRing)}
          >
            Continue in Assistant
          </Link>
        </div>
      )}
    </article>
  );
}

