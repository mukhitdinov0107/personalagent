"use client";

import { useId, useState, type ReactNode } from "react";
import { FieldError, Input } from "@/components/ui/Field";
import { cx } from "@/components/ui/utils";
import { parseGrade } from "./data";

/*
 * A grade typed in place (docs/DESIGN.md §5.4): the course Inspector's 56px cells and Up next's
 * Waiting for a grade. It reads "85", "85%" and "18/20"; Enter or leaving the field saves, Escape
 * puts the value back. A mark it can't read, or one over 100%, stays in the field with the reason
 * under it, and nothing is saved or clamped.
 */

export function useGradeCell({
  label,
  value,
  onCommit,
  className,
}: {
  label: string;
  value: number | null | undefined;
  /** Called with the new grade (null clears it), only when it differs from `value`. */
  onCommit: (grade: number | null) => void;
  className?: string;
}): { input: ReactNode; message: ReactNode } {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const current = value === null || value === undefined ? null : value;
  const commit = () => {
    if (draft === null) return;
    const parsed = parseGrade(draft);
    if ("error" in parsed) {
      setError(parsed.error);
      return;
    }
    setDraft(null);
    setError(null);
    if (parsed.grade !== current) onCommit(parsed.grade);
  };
  const input = (
    <Input
      aria-label={label}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      autoComplete="off"
      enterKeyHint="done"
      placeholder="—"
      value={draft ?? (current === null ? "" : String(current))}
      onChange={(e) => {
        setDraft(e.target.value);
        if (error) setError(null);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape" && draft !== null) {
          e.preventDefault();
          setDraft(null);
          setError(null);
        }
      }}
      className={cx("text-right tabular", className)}
    />
  );
  return { input, message: error ? <FieldError id={errorId}>{error}</FieldError> : null };
}
