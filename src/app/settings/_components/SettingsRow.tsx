"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { FieldError } from "@/components/ui/Field";
import { Icon } from "@/components/ui/glyphs";
import { cx } from "@/components/ui/utils";

/*
 * One settings row (§5.14): the label in text-body medium and its description in text-ui --fg-3 on
 * the left, the control (at most 240px) on the right, at least 56px tall. Phones stack the label
 * over a full-width control, except switches, which stay inline on the right. After a save the row
 * shows "Saved" with a check for 1.5s; a failure shows its error under the description.
 */

const SAVED_MS = 1500;

export function useSavedFlash(): [number | undefined, () => void] {
  const [at, setAt] = useState<number | undefined>(undefined);
  return [at, () => setAt(Date.now())];
}

export function SettingsRow({
  label,
  htmlFor,
  labelId,
  description,
  error,
  errorId: errorIdProp,
  savedAt,
  inline = false,
  wide = false,
  top = false,
  footer,
  children,
}: {
  label: string;
  /** The control's id, so the label is wired with htmlFor. */
  htmlFor?: string;
  /** For controls a <label> can't point at (a radio group): the label's own id for aria-labelledby. */
  labelId?: string;
  description?: ReactNode;
  error?: string | null;
  /** The error message's id, for a control that isn't the htmlFor target. Defaults to `${htmlFor}-error`. */
  errorId?: string;
  savedAt?: number;
  /** Switches: stays on one line on phones. */
  inline?: boolean;
  /** The control takes the full width under the label (About you). */
  wide?: boolean;
  /** Aligns the control with the label line instead of the middle, for rows with a long description. */
  top?: boolean;
  /**
   * A line of extra fields under the label that spans the row, past the control column (the weekly
   * review's day and time). The row's error shows under it.
   */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const [settled, setSettled] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!savedAt) return;
    const t = window.setTimeout(() => setSettled(savedAt), SAVED_MS);
    return () => window.clearTimeout(t);
  }, [savedAt]);
  const flashing = savedAt !== undefined && settled !== savedAt;
  const errorId = errorIdProp ?? (htmlFor ? `${htmlFor}-error` : undefined);

  const saved = (
    <span aria-live="polite" className="flex shrink-0 items-center empty:hidden">
      {flashing && (
        <span className="flex items-center gap-1 text-meta text-fg-3">
          <Icon icon={Check} size={12} />
          Saved
        </span>
      )}
    </span>
  );

  return (
    <div
      className={cx(
        "grid min-h-14 gap-x-6 py-3",
        top ? "items-start" : "items-center",
        wide ? "grid-cols-1 gap-y-2" : "grid-cols-[minmax(0,1fr)_auto]",
        !wide && !inline && "max-md:grid-cols-1 max-md:gap-y-2",
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          {htmlFor ? (
            <label htmlFor={htmlFor} id={labelId} className="text-body font-medium text-fg">
              {label}
            </label>
          ) : (
            <span id={labelId} className="text-body font-medium text-fg">
              {label}
            </span>
          )}
          {wide && saved}
        </div>
        {description && <div className="mt-0.5 text-ui text-fg-3">{description}</div>}
        {error && !footer && <FieldError id={errorId}>{error}</FieldError>}
      </div>
      <div className={cx("flex min-w-0 items-center justify-end gap-3", top && "pt-px", !wide && !inline && "max-md:justify-start")}>
        {!wide && saved}
        {children}
      </div>
      {footer && (
        <div className="col-span-full mt-2 min-w-0">
          {footer}
          {error && <FieldError id={errorId}>{error}</FieldError>}
        </div>
      )}
    </div>
  );
}

/** A section: heading in text-heading, 32px above, a hairline between sections. */
export function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mt-8 scroll-mt-16 border-t border-line pt-8 first:mt-0 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <h2 id={`${id}-title`} className="text-heading text-fg">
          {title}
        </h2>
        {description && <p className="text-ui text-fg-3">{description}</p>}
      </div>
      <div className="mt-2 flex flex-col">{children}</div>
    </section>
  );
}

