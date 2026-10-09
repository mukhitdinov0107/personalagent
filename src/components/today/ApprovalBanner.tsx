"use client";

import { CircleDashed } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { cx } from "@/components/ui/utils";
import { useTodayActions } from "./actions";

/*
 * ApprovalBanner (docs/DESIGN.md §5.1): one line when the assistant is waiting on approvals,
 * worded as everywhere ("2 changes need your approval"). See changes opens the Inbox panel, where
 * Needs approval comes first; "Review" stays the name of the Review page. Never stacks, never wraps.
 */

export type ApprovalBannerProps = {
  /** Pending approvals: shell.inbox.pending (or snapshot.pending.length). Nothing renders at 0. */
  count: number;
  className?: string;
};

export function ApprovalBanner({ count, className }: ApprovalBannerProps) {
  const actions = useTodayActions();
  if (count <= 0) return null;
  return (
    <div
      role="status"
      className={cx(
        // pl-2 puts the icon at the spine's marker column and the sentence at its text edge
        // (content edge + 32px), the same x as the Now title and every spine title (§4.18).
        "flex h-10 min-w-0 items-center gap-2 rounded-lg bg-sunk pr-3 pl-2 max-md:h-12 max-md:pr-1 max-md:pl-3",
        "[--plane-hover:var(--selected)] [--ring-gap:var(--sunk)]",
        className,
      )}
    >
      <Icon icon={CircleDashed} className="text-fg-3" />
      <p className="min-w-0 flex-1 truncate text-ui text-fg">
        {count === 1 ? "1 change needs your approval" : `${count} changes need your approval`}
      </p>
      <Button variant="ghost" size="sm" className="-mr-1.5" onClick={actions.openInbox}>
        See changes
      </Button>
    </div>
  );
}
