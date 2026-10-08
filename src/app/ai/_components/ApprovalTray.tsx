"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CircleDashed } from "lucide-react";
import { ApprovalRow, type ApprovalOutcome } from "@/components/assistant/ApprovalRow";
import { openPanel } from "@/components/shell/Inspector";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { cx } from "@/components/ui/utils";
import type { PendingAction } from "@/lib/types";

export type ApprovalTrayProps = {
  approvals: PendingAction[];
  hidden: boolean;
  /** The row a receipt's Review pointed at, tinted for a moment so the eye lands on it. */
  highlight?: number | null;
  onToggle: () => void;
  onResolved: (id: number, outcome: ApprovalOutcome) => void;
};

/**
 * The changes the assistant is waiting on (§5.11), above the thread while any are pending. Only
 * the one summary line sticks under the header ("2 changes need your approval  Hide"); the rows
 * scroll away with the conversation, so the thread keeps the screen. Desktop lists them as inline
 * ApprovalRows and can fold them into that line; on a phone it is the one line "2 changes need your
 * approval  See changes" (the words Today's banner uses), which opens the Inbox sheet with its Needs
 * approval section.
 *
 * It renders as siblings of the thread (no wrapper box), so the sticky line's containing block is
 * the whole column and it stays put for the length of the conversation.
 */
export function ApprovalTray({ approvals, hidden, highlight, onToggle, onResolved }: ApprovalTrayProps) {
  const headingId = useId();
  const rowsId = useId();
  const rowsRef = useRef<HTMLDivElement>(null);
  const n = approvals.length;
  const open = n > 0 && !hidden;

  // Once the rows have scrolled up under the stuck line, the line stands alone: fully rounded, with
  // a strip of surface under it so the thread doesn't run straight into its edge.
  const [alone, setAlone] = useState(false);
  useEffect(() => {
    const rows = rowsRef.current;
    const root = rows?.closest<HTMLElement>(".scroll-region");
    if (!open || !rows || !root) {
      setAlone(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setAlone(!entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0)),
      // The header bar (48px) and the line (40px) cover the top of the scroll region.
      { root, rootMargin: "-88px 0px 0px 0px" },
    );
    observer.observe(rows);
    return () => observer.disconnect();
  }, [open]);

  if (!n) return null;
  const heading = n === 1 ? "1 change needs your approval" : `${n} changes need your approval`;
  return (
    <>
      {/* The surface strip behind the line masks the thread as it scrolls under, corners included. */}
      <div
        className={cx(
          "sticky top-12 z-5 bg-surface max-md:hidden md:-mx-3",
          hidden && "pb-4",
          alone && "after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-surface",
        )}
      >
        <div className={cx("flex h-10 items-center gap-2.5 bg-sunk pr-1.5 pl-3", hidden || alone ? "rounded-lg" : "rounded-t-lg")}>
          <Icon icon={CircleDashed} className="text-fg-3" />
          <h2 id={headingId} className="min-w-0 flex-1 truncate text-ui font-medium text-fg">
            {heading}
          </h2>
          <Button variant="ghost" size="sm" aria-expanded={!hidden} aria-controls={hidden ? undefined : rowsId} onClick={onToggle}>
            {hidden ? "Show" : "Hide"}
          </Button>
        </div>
      </div>
      {!hidden && (
        <div
          ref={rowsRef}
          id={rowsId}
          role="group"
          aria-labelledby={headingId}
          className="mb-4 flex flex-col rounded-b-lg bg-sunk pb-1 max-md:hidden md:-mx-3"
        >
          {approvals.map((a) => (
            <div
              key={a.id}
              data-approval={a.id}
              className={cx("rounded-md transition-colors duration-150", highlight === a.id && "bg-selected")}
            >
              {/* Scrolled to from a receipt's Review: clear of the header and the sticky line above, and the composer below. */}
              <ApprovalRow action={a} layout="inline" onResolved={onResolved} className="scroll-mt-24 scroll-mb-36" />
            </div>
          ))}
        </div>
      )}
      <div className="sticky top-0 z-5 bg-surface pb-4 md:hidden">
        <div className="flex h-11 items-center gap-2.5 rounded-lg bg-sunk pr-0 pl-3">
          <Icon icon={CircleDashed} className="text-fg-3" />
          <p className="min-w-0 flex-1 truncate text-ui text-fg">{heading}</p>
          <Button variant="ghost" size="sm" onClick={() => openPanel("inbox")}>
            See changes
          </Button>
        </div>
      </div>
    </>
  );
}
