"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { Icon } from "./glyphs";
import { cx } from "./utils";

const SAVED_MS = 1500;

export type PropertyRowProps = {
  label: string;
  /** A Combobox, DateInput trigger or Segmented; a plain string renders as a read-only value. */
  children: ReactNode;
  /** Set to Date.now() after a save: the row shows "Saved" with a check for 1.5s. */
  savedAt?: number;
  /**
   * A read-only text value (and its label) wraps onto more lines instead of truncating: an
   * approval's Details, read in full before deciding, where a phone has no hover to show the rest.
   * The first line of each sits where a one-line row's text does.
   */
  wrap?: boolean;
  className?: string;
};

/** One Inspector property (§4.9): a 96px label column, then the value control. */
export function PropertyRow({ label, children, savedAt, wrap = false, className }: PropertyRowProps) {
  const [settled, setSettled] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!savedAt) return;
    const t = window.setTimeout(() => setSettled(savedAt), SAVED_MS);
    return () => window.clearTimeout(t);
  }, [savedAt]);
  const flashing = savedAt !== undefined && settled !== savedAt;
  const plain = typeof children === "string" || typeof children === "number";

  return (
    // A control is a 44px target on phones; a read-only text row stays 32px.
    // Wrapping, both start at the top, padded so a first line centres in 32px like a one-line row:
    // the label 8 + 16 + 8, the value 7 + 18 + 7.
    <div
      className={cx(
        "grid min-h-8 grid-cols-[96px_minmax(0,1fr)]",
        wrap ? "items-start" : "items-center",
        !plain && "max-md:min-h-11",
        className,
      )}
    >
      <span className={cx("text-meta font-medium text-fg-3", wrap ? "py-2 break-words" : "truncate")}>{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        {plain ? (
          <span className={cx("px-2.5 text-ui text-fg tabular", wrap ? "min-w-0 py-1.75 break-words" : "truncate")}>{children}</span>
        ) : (
          children
        )}
        <span aria-live="polite" className="ml-auto shrink-0">
          {flashing && (
            <span className="flex items-center gap-1 text-meta text-fg-3">
              <Icon icon={Check} size={12} />
              Saved
            </span>
          )}
        </span>
      </div>
    </div>
  );
}
