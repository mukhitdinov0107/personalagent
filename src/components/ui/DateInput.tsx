"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useNow } from "@/lib/client";
import { formatDay } from "@/lib/format";
import { readDate } from "@/lib/parse";
import { IconButton } from "./Button";
import { FieldError, inputClass, useFieldControl } from "./Field";
import { Popover } from "./Popover";
import { cx } from "./utils";

// ---------- Dates (local calendar days as YYYY-MM-DD) ----------

const INITIALS = ["M", "T", "W", "T", "F", "S", "S"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monthOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);

/**
 * Reads one typed day ("fri", "oct 19", "in 3 days", the formatted "Mon, Oct 12, 2027") with the
 * one date reader in @/lib/parse. Returns YYYY-MM-DD, null for empty text, undefined when unreadable.
 */
export function parseDay(text: string, now?: Date): string | null | undefined {
  return readDate(text, { now });
}

/** "Mon, Oct 12" ("Mon, Oct 12, 2027" in another year), from @/lib/format. */
export { formatDay };

// ---------- MiniMonth ----------

export type MiniMonthProps = {
  /** Selected day, YYYY-MM-DD. The grid follows it when it changes. */
  value: string | null;
  /**
   * The month to show, YYYY-MM, independent of `value`: the calendar rail follows week paging
   * without marking a day. Its own chevrons still page freely until this changes.
   */
  month?: string;
  /** A week to band, by its Monday (YYYY-MM-DD): the calendar rail's viewed week. */
  week?: string | null;
  onChange: (value: string) => void;
  /** Today as an accent pill: only on the Calendar page (§2.2 item 4). Elsewhere it is a neutral ring. */
  accentToday?: boolean;
  /** Move focus to the selected day (or today) on mount. */
  autoFocus?: boolean;
  /** Fill the container's width (a phone sheet): the day columns share it and centre their circles. */
  fill?: boolean;
  className?: string;
};

/**
 * A Monday-first month grid. Arrows move by day and week, Page Up and Down by month. The caption
 * drops the year in the current year ("October"). Below 768px each day is a 44px target whose
 * today or selected fill stays a 28px circle.
 */
export function MiniMonth({
  value,
  month,
  week: band = null,
  onChange,
  accentToday = false,
  autoFocus = false,
  fill = false,
  className,
}: MiniMonthProps) {
  // Today is unknown while prerendering; the grid fills in once the page is live.
  const now = useNow(60_000);
  const todayIso = now ? toIso(now) : null;
  const [picked, setCursor] = useState<string | null>(value);
  const cursor = picked ?? todayIso;
  const [shown, setView] = useState<Date | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const keyboard = useRef(autoFocus);

  // A new value or month from outside resets the paging: the grid shows that month again.
  const [outside, setOutside] = useState({ value, month });
  if (outside.value !== value || outside.month !== month) {
    setOutside({ value, month });
    if (value && value !== outside.value) setCursor(value);
    setView(null);
  }
  const view = shown ?? (month ? monthOf(fromIso(`${month}-01`)) : cursor ? monthOf(fromIso(cursor)) : null);
  const bandEnd = band ? toIso(addDays(fromIso(band), 6)) : null;

  useEffect(() => {
    if (!keyboard.current || !cursor) return;
    gridRef.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus({ preventScroll: true });
  }, [cursor, view]);

  if (!view || !cursor)
    return <div aria-hidden className={cx("h-50 max-md:h-72", fill ? "w-full" : "w-49 max-md:w-77", className)} />;

  const moveTo = (d: Date) => {
    keyboard.current = true;
    setCursor(toIso(d));
    setView(monthOf(d));
  };
  const shiftMonth = (by: number) => setView(new Date(view.getFullYear(), view.getMonth() + by, 1));

  const onKeyDown = (e: KeyboardEvent) => {
    const at = fromIso(cursor);
    const step: Record<string, () => Date> = {
      ArrowLeft: () => addDays(at, -1),
      ArrowRight: () => addDays(at, 1),
      ArrowUp: () => addDays(at, -7),
      ArrowDown: () => addDays(at, 7),
      Home: () => addDays(at, -((at.getDay() + 6) % 7)),
      End: () => addDays(at, 6 - ((at.getDay() + 6) % 7)),
      PageUp: () => new Date(at.getFullYear(), at.getMonth() - 1, 1),
      PageDown: () => new Date(at.getFullYear(), at.getMonth() + 1, 1),
    };
    if (!step[e.key]) return;
    e.preventDefault();
    moveTo(step[e.key]());
  };

  const lead = (view.getDay() + 6) % 7;
  const count = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const cells = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: count }, (_, i) => new Date(view.getFullYear(), view.getMonth(), i + 1)),
  ];
  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  const cursorInView =
    fromIso(cursor).getMonth() === view.getMonth() && fromIso(cursor).getFullYear() === view.getFullYear();

  return (
    <div className={cx(fill ? "w-full" : "w-fit", className)}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="pl-1.5 text-ui font-medium text-fg" aria-live="polite">
          {view.toLocaleDateString("en-US", {
            month: "long",
            year: now && view.getFullYear() === now.getFullYear() ? undefined : "numeric",
          })}
        </span>
        <span className="flex">
          <IconButton icon={ChevronLeft} label="Previous month" size="sm" onClick={() => shiftMonth(-1)} />
          <IconButton icon={ChevronRight} label="Next month" size="sm" onClick={() => shiftMonth(1)} />
        </span>
      </div>
      <div
        ref={gridRef}
        role="grid"
        onKeyDown={onKeyDown}
        className={cx("grid grid-cols-7 text-caption tabular", fill && "justify-items-center")}
      >
        <div role="row" className="contents">
          {INITIALS.map((d, i) => (
            <span
              key={i}
              role="columnheader"
              aria-label={WEEKDAYS[(i + 1) % 7]}
              className="grid h-7 place-items-center text-fg-3 max-md:h-9"
            >
              {d}
            </span>
          ))}
        </div>
        {weeks.map((week, w) => (
          <div key={w} role="row" className="contents">
            {week.map((d, i) => {
              if (!d) return <span key={i} role="gridcell" />;
              const iso = toIso(d);
              const selected = iso === value;
              const isToday = iso === todayIso;
              const tabbable = cursorInView ? iso === cursor : d.getDate() === 1;
              const inWeek = band && bandEnd ? iso >= band && iso <= bandEnd : false;
              return (
                <button
                  key={iso}
                  type="button"
                  role="gridcell"
                  data-day={iso}
                  data-touch=""
                  tabIndex={tabbable ? 0 : -1}
                  aria-selected={selected}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={d.toLocaleDateString("en-US", {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  })}
                  onClick={() => {
                    setCursor(iso);
                    onChange(iso);
                  }}
                  className={cx(
                    "group/day relative grid size-7 place-items-center rounded-full focus-ring-inset max-md:size-11",
                    // The viewed week: a 28px band across its days, rounded at its ends.
                    inWeek &&
                      "before:absolute before:inset-x-0 before:top-1/2 before:h-7 before:-translate-y-1/2 before:bg-selected",
                    inWeek && iso === band && "before:rounded-l-full",
                    inWeek && iso === bandEnd && "before:rounded-r-full",
                  )}
                >
                  <span
                    className={cx(
                      "relative grid size-7 place-items-center rounded-full transition-colors duration-150 group-hover/day:duration-0",
                      selected
                        ? "bg-primary text-on-primary"
                        : isToday && accentToday
                          ? "bg-accent font-semibold text-on-accent"
                          : cx(
                              "text-fg-2 group-hover/day:bg-[var(--plane-hover,var(--hover))] group-hover/day:text-fg",
                              isToday && "font-semibold text-fg inset-ring-1 inset-ring-edge",
                            ),
                    )}
                  >
                    {d.getDate()}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- DateInput ----------

export type DateInputProps = {
  /** YYYY-MM-DD or null. */
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder?: string;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /**
   * Told when typed text becomes unreadable (false) or readable again (true). A Dialog already
   * refuses to save while the field is marked aria-invalid; this is for forms outside one.
   */
  onValidityChange?: (valid: boolean) => void;
  className?: string;
};

/**
 * A text field that reads "fri", "tomorrow", "oct 19" or "in 3 days", with a MiniMonth behind the
 * calendar button (§4.2). It shows "Mon, Oct 12" when not editing; text it cannot read gets an
 * inline hint.
 */
export function DateInput({
  value,
  onChange,
  placeholder = "No date",
  disabled,
  autoFocus,
  onValidityChange,
  className,
  ...aria
}: DateInputProps) {
  const errorId = useId();
  const now = useNow(60_000);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalidState] = useState(false);
  const setInvalid = (next: boolean) => {
    if (next === invalid) return;
    setInvalidState(next);
    onValidityChange?.(!next);
  };
  const [picking, setPicking] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const control = useFieldControl({
    ...aria,
    "aria-describedby": [aria["aria-describedby"], invalid && errorId].filter(Boolean).join(" ") || undefined,
    "aria-invalid": invalid || undefined,
  });

  const commit = () => {
    if (draft === null) return;
    const parsed = parseDay(draft);
    if (parsed === undefined) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft(null);
    if (parsed !== value) onChange(parsed);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && draft !== null) {
      e.preventDefault();
      commit();
      const input = e.currentTarget;
      requestAnimationFrame(() => input.select());
    } else if (e.key === "Escape" && draft !== null) {
      e.preventDefault();
      e.stopPropagation();
      setDraft(null);
      setInvalid(false);
    } else if (e.key === "ArrowDown" && e.altKey) {
      e.preventDefault();
      setPicking(true);
    }
  };

  return (
    <div className={cx("min-w-0", className)}>
      <div ref={wrapRef} className="relative">
        <input
          {...control}
          ref={inputRef}
          type="text"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={draft ?? (value ? formatDay(value, now) : "")}
          onFocus={(e) => {
            // After the click has placed the caret, so typing replaces the whole date.
            const input = e.currentTarget;
            requestAnimationFrame(() => input.select());
          }}
          onChange={(e) => {
            setDraft(e.target.value);
            if (invalid) setInvalid(false);
          }}
          onBlur={commit}
          onKeyDown={onKeyDown}
          className={cx(inputClass, "pr-9 tabular max-md:pr-12")}
        />
        <IconButton
          icon={CalendarDays}
          label="Choose a date"
          size="sm"
          disabled={disabled}
          onClick={() => setPicking((p) => !p)}
          className="absolute top-1/2 right-0.5 -translate-y-1/2"
        />
      </div>
      {invalid && <FieldError id={errorId}>Try “fri” or “oct 19”</FieldError>}
      <Popover open={picking} onOpenChange={setPicking} anchor={wrapRef} label="Choose a date">
        <MiniMonth
          value={value}
          autoFocus
          onChange={(iso) => {
            setPicking(false);
            setDraft(null);
            setInvalid(false);
            if (iso !== value) onChange(iso);
            inputRef.current?.focus({ preventScroll: true });
          }}
        />
      </Popover>
    </div>
  );
}
