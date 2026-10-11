"use client";

import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { Archive, ChevronDown, ChevronRight, PenLine, Trash } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { PropertyRow } from "@/components/ui/PropertyRow";
import { toast } from "@/components/ui/Toast";
import { cx, focusRing } from "@/components/ui/utils";
import { api, ApiError, refreshAll, useNow } from "@/lib/client";
import { relTime, toolVerb } from "@/lib/format";
import type { PendingAction } from "@/lib/types";
import {
  approvalAction,
  approvalOutcome,
  approvalSubject,
  failureReason,
  inputRows,
  isArchival,
  isDestructive,
  proposedAgo,
} from "./humanize";
import { useAssistantStore } from "./store";

/** failed: approved, but the change failed as it ran (what it changed was already gone). */
export type ApprovalOutcome = "approved" | "kept" | "failed" | "resolved";

export type ApprovalRowProps = {
  /** A row from the pending list (/api/dashboard `pending`). */
  action: PendingAction;
  /**
   * stacked: two lines, then Details and the buttons (Inbox, narrow columns). inline: one line
   * with the buttons at the end, wrapping on narrow widths (the /ai tray).
   */
  layout?: "stacked" | "inline";
  /** After the decision lands (or was already made elsewhere): hide the row. */
  onResolved?: (id: number, outcome: ApprovalOutcome) => void;
  /** Replaces POST /api/pending/:id (kit specimens). Rejects with an ApiError, status 404, once decided. */
  submit?: (id: number, approve: boolean) => Promise<unknown>;
  className?: string;
};

const post = (id: number, approve: boolean) => api(`/api/pending/${id}`, "POST", { approve });

function parseInput(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The error an approved tool reported, if any (executeTool can return ok with result.error). */
function outcomeError(res: unknown): string | null {
  if (!res || typeof res !== "object") return null;
  const r = res as { ok?: boolean; result?: { error?: unknown } };
  if (typeof r.result?.error === "string") return r.result.error;
  return r.ok === false ? "it failed" : null;
}

/**
 * How a decision the server took ended: kept, approved, or approved but failed as it ran, which
 * the thread's receipt must never call "Approved" (the server stores it as status "failed").
 */
export function decidedOutcome(approve: boolean, res: unknown): Exclude<ApprovalOutcome, "resolved"> {
  if (!approve) return "kept";
  return outcomeError(res) ? "failed" : "approved";
}

/** An approved delete kept what it took, so it can be put back (POST /api/pending/:id {undo: true}). */
const undoable = (res: unknown) => !!res && typeof res === "object" && (res as { undoable?: unknown }).undoable === true;

/**
 * A high-impact change the assistant proposed (§4.19): the exact action, who proposed it and
 * when, the humanized input behind Details, and a verb-specific approve next to Keep it.
 * ⌘↵ approves the focused row. Double submits are blocked; a 404 means it was already resolved.
 */
export function ApprovalRow({ action, layout = "stacked", onResolved, submit = post, className }: ApprovalRowProps) {
  const store = useAssistantStore();
  const now = useNow();
  const detailsId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"approve" | "keep" | null>(null);
  const [done, setDone] = useState(false);

  const input = useMemo(() => parseInput(action.input), [action.input]);
  const line = approvalAction(action.tool, action.description, input);
  const verb = toolVerb(action.tool, input);
  const subject = approvalSubject(action.description) ?? undefined;
  const destructive = isDestructive(action.tool);
  const icon = destructive ? Trash : isArchival(action.tool, action.description, input) ? Archive : PenLine;
  const rows = useMemo(() => inputRows(input, now), [input, now]);
  const ago = now ? relTime(action.created_at, now) : "";

  /** Puts an approved delete back (DESIGN §1 law 6: Undo wherever the API allows it). */
  async function undo() {
    try {
      await api(`/api/pending/${action.id}`, "POST", { undo: true });
      store.markResolved(action.id, "undone");
      toast("Restored", { detail: subject });
      void refreshAll();
    } catch (e) {
      // The server's sentence ("It can't be put back: something it was linked to is gone.").
      toast.error(e instanceof ApiError ? e.message : "Couldn't put it back.", { detail: subject });
    }
  }

  async function decide(approve: boolean) {
    if (busy || done) return;
    setBusy(approve ? "approve" : "keep");
    let outcome: ApprovalOutcome;
    try {
      const res = await submit(action.id, approve);
      outcome = decidedOutcome(approve, res);
      const failed = outcome === "failed" ? outcomeError(res) : null;
      if (failed) {
        const reason = failureReason(failed);
        toast.error(`Couldn't ${verb.charAt(0).toLowerCase()}${verb.slice(1)}${reason ? `: ${reason}` : "."}`, { detail: subject });
      } else if (approve && undoable(res)) {
        toast(approvalOutcome(action.tool, action.description, input), {
          detail: subject,
          actions: [{ label: "Undo", onClick: () => void undo() }],
        });
      } else {
        toast(approve ? approvalOutcome(action.tool, action.description, input) : "Kept", { detail: subject });
      }
    } catch (e) {
      // A 404 ("not pending"): another tab, a double click or an expiry already decided it.
      if (!(e instanceof ApiError && e.status === 404)) {
        setBusy(null);
        // The data layer's sentence ("The server isn't responding. Check that…") goes through as
        // written; anything else is a bug's text, which the person can't act on.
        toast.error(approve ? `Couldn't ${verb.charAt(0).toLowerCase()}${verb.slice(1)}.` : "Couldn't keep it.", {
          detail: e instanceof ApiError ? e.message : undefined,
          actions: [{ label: "Retry", onClick: () => void decide(approve) }],
        });
        return;
      }
      outcome = "resolved";
      toast("Already resolved", { detail: subject });
    }
    setDone(true);
    setBusy(null);
    store.markResolved(action.id, outcome);
    onResolved?.(action.id, outcome);
    void refreshAll();
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void decide(true);
    }
  };

  // Stacked, Details starts the button row under the title: it hangs its padding (-ml-2.5) so the
  // chevron sits on the title's edge. Inline, it is quiet text right after the title, so the
  // buttons on the right form columns from row to row.
  const details =
    rows.length > 0 &&
    (layout === "stacked" ? (
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2.5"
        icon={open ? ChevronDown : ChevronRight}
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((o) => !o)}
      >
        Details
      </Button>
    ) : (
      <button
        type="button"
        data-touch=""
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          "inline-flex shrink-0 items-center gap-0.5 rounded-sm text-meta text-fg-3 transition-colors duration-150 hover:text-fg-2 hover:duration-0",
          "max-md:h-11",
          focusRing,
        )}
      >
        Details
        <Icon icon={open ? ChevronDown : ChevronRight} size={12} />
      </button>
    ));
  const buttons = (
    <div className="ml-auto flex shrink-0 items-center gap-2">
      <Button variant="ghost" size="sm" loading={busy === "keep"} disabled={busy === "approve" || done} onClick={() => void decide(false)}>
        Keep it
      </Button>
      <Button
        variant={destructive ? "danger-solid" : "secondary"}
        size="sm"
        // One width for "Delete task" and "Pause project", so Keep it lines up from row to row.
        className="min-w-28"
        loading={busy === "approve"}
        disabled={busy === "keep" || done}
        onClick={() => void decide(true)}
      >
        {verb}
      </Button>
    </div>
  );
  const detailRows = open && (
    <div id={detailsId} className="mt-1.5 flex flex-col">
      {/* Read in full before deciding: values wrap rather than truncate (no hover on a phone). */}
      {rows.map((r) => (
        <PropertyRow key={r.label} label={r.label} wrap>
          {r.value}
        </PropertyRow>
      ))}
    </div>
  );
  const glyph = <Icon icon={icon} className={cx("mt-px max-md:mt-0.75", destructive ? "text-bad" : "text-fg-2")} />;

  return (
    <div
      role="group"
      aria-label={line}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={cx("focus-ring-inset rounded-md px-3 py-2.5", className)}
    >
      {layout === "inline" ? (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="flex min-w-0 flex-[1_1_14rem] items-center gap-3">
              {glyph}
              <span className="min-w-0 truncate text-ui font-medium text-fg max-md:text-touch" title={line}>
                {line}
              </span>
              {details}
            </span>
            {buttons}
          </div>
          {detailRows && <div className="pl-7">{detailRows}</div>}
        </>
      ) : (
        <div className="flex gap-3">
          {glyph}
          <div className="min-w-0 flex-1">
            <p className="text-ui font-medium text-fg max-md:text-touch">{line}</p>
            <p className="text-meta text-fg-3">{proposedAgo(ago)}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {details}
              {buttons}
            </div>
            {detailRows}
          </div>
        </div>
      )}
    </div>
  );
}

