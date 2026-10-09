import type { ReactNode } from "react";
import { cx } from "./utils";

/**
 * The four exceptions that may wear a badge (§4.4), at most one per row:
 * approval (Needs approval), failed (Sync failed), proposed (an assistant suggestion not yet
 * applied) and inactive (Paused or Archived, only in lists that mix statuses).
 */
export type BadgeVariant = "approval" | "failed" | "proposed" | "inactive";

const VARIANT: Record<BadgeVariant, string> = {
  approval: "bg-warn-subtle text-warn",
  failed: "bg-bad-subtle text-bad",
  proposed: "border border-dashed border-edge text-fg-2",
  inactive: "inset-ring-1 inset-ring-line-strong text-fg-3",
};

const DEFAULT_TEXT: Partial<Record<BadgeVariant, string>> = {
  approval: "Needs approval",
  failed: "Sync failed",
  proposed: "Proposed",
};

export function Badge({
  variant,
  children,
  className,
}: {
  variant: BadgeVariant;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        "inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-sm px-1.5 text-meta font-medium",
        VARIANT[variant],
        className,
      )}
    >
      {children ?? DEFAULT_TEXT[variant]}
    </span>
  );
}
