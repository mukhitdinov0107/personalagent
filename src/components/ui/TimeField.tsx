"use client";

import { useId, useState } from "react";
import { fmtTime } from "@/lib/format";
import { Input } from "./Field";
import { cx } from "./utils";

/** Minutes in a day. An end of 1440 is midnight at the end of the day. */
export const DAY_MIN = 1440;

/**
 * Reads a typed time as minutes since midnight: "9", "930", "09:30", "9.30", "9h30", and "9:30 pm"
 * (a 12-hour time typed with am or pm is read, never shown). Null when it can't be read.
 */
export function readTime(text: string): number | null {
  const m = /^\s*(\d{1,2})(?:[:.h]?(\d{2}))?\s*(am|pm|a|p)?\s*$/i.exec(text);
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  const half = m[3]?.toLowerCase()[0];
  if (half) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (half === "p" ? 12 : 0);
  }
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return h * 60 + min;
}

export type TimeFieldProps = {
  /** Minutes since midnight, or null for no time. */
  value: number | null;
  onChange: (minute: number | null) => void;
  /** The accessible name ("Starts", "Time"); the field sits beside another control, so it has no label of its own. */
  "aria-label": string;
  id?: string;
  /** An end time: 00:00 (or 24:00) is midnight at the end of the day, 1440. */
  end?: boolean;
  /** Empty text clears the time (value null) instead of putting the last time back. */
  clearable?: boolean;
  invalid?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
};

/**
 * A 24-hour time field ("09:30"), the same format as everywhere else (§2.5): native time and
 * datetime-local inputs follow the browser's 12-hour locale. Arrow keys step 15 minutes. Text it
 * can't read puts the last good time back. Shared by the event form and EntityForm's datetime.
 */
export function TimeField({
  value,
  onChange,
  end = false,
  clearable = false,
  invalid,
  placeholder = "--:--",
  disabled,
  className,
  ...rest
}: TimeFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  // Its own id: inside a Field the label points at the field's first control (a DateInput beside it).
  const ownId = useId();
  const shown = value === null ? "" : end && value >= DAY_MIN ? "00:00" : fmtTime(Math.min(value, DAY_MIN - 1));
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (clearable && !draft.trim()) {
      if (value !== null) onChange(null);
      return;
    }
    // Unreadable text puts the last good time back.
    const m = readTime(draft);
    if (m !== null) onChange(end && (m === 0 || m === DAY_MIN) ? DAY_MIN : Math.min(DAY_MIN - 1, m));
  };
  return (
    <Input
      id={rest.id ?? ownId}
      aria-label={rest["aria-label"]}
      aria-invalid={invalid || undefined}
      inputMode="numeric"
      autoComplete="off"
      disabled={disabled}
      placeholder={placeholder}
      className={cx("tabular", className)}
      value={draft ?? shown}
      onFocus={(e) => {
        const input = e.currentTarget;
        requestAnimationFrame(() => input.select());
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter" && draft !== null) {
          commit();
          // Plain Enter only commits the time; ⌘↵ goes on to save, with the time just committed.
          if (!e.metaKey && !e.ctrlKey) e.preventDefault();
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const base = draft !== null ? (readTime(draft) ?? value ?? 9 * 60) : (value ?? 9 * 60);
          const next = Math.round(base / 15) * 15 + (e.key === "ArrowUp" ? 15 : -15);
          setDraft(null);
          onChange(Math.max(0, Math.min(end ? DAY_MIN : DAY_MIN - 15, next)));
        }
      }}
    />
  );
}
