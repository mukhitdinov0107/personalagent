"use client";

import { useState, type ReactNode } from "react";
import { buttonClass } from "./Button";
import { cx, hoverFill } from "./utils";

/**
 * Borderless text that edits in place and saves on blur (§4.9): an Inspector's title, description
 * and notes, a goal's why, a decision. Enter saves a single-line value, ⌘↵ saves a longer one, and
 * Esc puts the saved text back. It grows with its content.
 */
export function InlineText({
  value,
  label,
  placeholder,
  singleLine = false,
  onSave,
  className,
}: {
  value: string;
  /** The accessible name ("Title", "Description"). */
  label: string;
  placeholder?: string;
  singleLine?: boolean;
  onSave: (text: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onSave(draft);
    setDraft(null);
  };
  return (
    <textarea
      aria-label={label}
      placeholder={placeholder}
      rows={1}
      value={draft ?? value}
      onChange={(e) => setDraft(singleLine ? e.target.value.replace(/\n/g, " ") : e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Escape" && draft !== null) {
          e.preventDefault();
          e.stopPropagation();
          setDraft(null);
        } else if (e.key === "Enter" && (singleLine || e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      className={cx(
        // Focused, it shows the inset ring every control has (§2.2 item 5), not just a caret.
        "field-sizing-content -mx-1 block w-[calc(100%+8px)] min-w-0 resize-none rounded-sm bg-transparent px-1 focus-ring-inset placeholder:text-fg-3",
        hoverFill,
        "focus-visible:bg-transparent",
        className,
      )}
    />
  );
}

/**
 * A property value that opens a popover (§4.9): the value in --fg, or "None" in --fg-3, as a ghost
 * sm trigger. `tone` colors a deadline that is overdue (bad) or close (warn).
 */
export function ValueButton({
  label,
  open,
  onClick,
  tone,
  children,
}: {
  /** The property ("Deadline"); with the value it names the button. */
  label: string;
  open: boolean;
  onClick: (el: HTMLElement) => void;
  tone?: "bad" | "warn";
  children: ReactNode | null;
}) {
  return (
    <button
      type="button"
      data-touch=""
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`${label}: ${typeof children === "string" ? children : "None"}`}
      onClick={(e) => onClick(e.currentTarget)}
      className={buttonClass({ variant: "value", size: "sm", className: "min-w-0 justify-start" })}
    >
      <span className={cx("truncate tabular", !children ? "text-fg-3" : tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : undefined)}>
        {children ?? "None"}
      </span>
    </button>
  );
}
