"use client";

import { useEffect, useRef, type KeyboardEvent, type ReactElement } from "react";
import type { LucideIcon } from "lucide-react";
import { Icon } from "./glyphs";
import { fadeClass, useScrollFade } from "./scrollFade";
import { cx } from "./utils";

export type SegmentedOption<V extends string> = {
  value: V;
  label: string;
  count?: number;
  /** A short quiet value after the label, styled like a count ("47m" in "Calendar 47m"). */
  hint?: string;
  icon?: LucideIcon;
};

type Common<V extends string> = {
  options: SegmentedOption<V>[];
  /** Names the group for screen readers ("Free time"). */
  label: string;
  /** sm is the 28px compact track. Below 768px every track is 44px and full width. */
  size?: "md" | "sm";
  /**
   * "equal" (default) gives every option the widest option's width, so nothing jumps.
   * "content" sizes each option to its label (sharing any extra width), for one long option in a
   * narrow popover.
   */
  fit?: "equal" | "content";
  className?: string;
};

type Single<V extends string> = Common<V> & { allowUnset?: false; value: V; onChange: (value: V) => void };
type Unsettable<V extends string> = Common<V> & {
  /** Clicking the selected option clears it (Energy: "Not set"). */
  allowUnset: true;
  value: V | null;
  onChange: (value: V | null) => void;
};
export type SegmentedProps<V extends string> = Single<V> | Unsettable<V>;

/**
 * Modes and filters, one style everywhere (§4.3): equal-width options on a sunk track. A radio group.
 * Below 768px a track wider than the screen scrolls inside itself, with a 24px fade on the edge
 * that hides more, and keeps the selected option in view.
 */
export function Segmented<V extends string>(props: Unsettable<V>): ReactElement;
export function Segmented<V extends string>(props: Single<V>): ReactElement;
export function Segmented<V extends string>(props: SegmentedProps<V>): ReactElement {
  const { options, label, size = "md", fit = "equal", className, value, allowUnset } = props;
  const set = props.onChange as (value: V | null) => void;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const track = useRef<HTMLDivElement>(null);
  const current = options.findIndex((o) => o.value === value);
  const edges = useScrollFade(track);

  // Scrolls the track only, never the page or a dialog around it (scrollIntoView would), and
  // clears the 24px edge fade. The track is the options' offsetParent (relative).
  useEffect(() => {
    const el = refs.current[current];
    const list = track.current;
    if (!el || !list || list.scrollWidth <= list.clientWidth) return;
    if (el.offsetLeft - 24 < list.scrollLeft) list.scrollLeft = el.offsetLeft - 24;
    else if (el.offsetLeft + el.offsetWidth + 24 > list.scrollLeft + list.clientWidth)
      list.scrollLeft = el.offsetLeft + el.offsetWidth + 24 - list.clientWidth;
  }, [current]);

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const last = options.length - 1;
    const next =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? (i + 1) % options.length
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? (i - 1 + options.length) % options.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? last
              : -1;
    if (next < 0) return;
    e.preventDefault();
    refs.current[next]?.focus();
    set(options[next].value);
  };

  return (
    <div
      ref={track}
      role="radiogroup"
      aria-label={label}
      // Like a native segmented control: a quiet track with a hairline, and a raised thumb whose
      // --edge ring carries the ≥3:1 boundary for the selected state (WCAG 1.4.11).
      className={cx(
        "relative inline-grid shrink-0 grid-flow-col rounded-lg bg-sunk p-0.5 inset-ring-1 inset-ring-line",
        fit === "content" ? "auto-cols-auto" : "auto-cols-fr",
        size === "sm" ? "h-7" : "h-8",
        "max-md:h-11 max-md:w-full max-md:auto-cols-[minmax(max-content,1fr)] max-md:overflow-x-auto max-md:[scrollbar-width:none]",
        fadeClass(edges),
        className,
      )}
    >
      {options.map((option, i) => {
        const selected = i === current;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (current < 0 && i === 0) ? 0 : -1}
            onClick={() => set(selected && allowUnset ? null : option.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cx(
              "flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-ui font-medium max-md:px-2",
              "transition-colors duration-150 hover:duration-0 focus-ring-inset",
              // Forced colors drop the thumb's fill, ring and shadow: there a 1px outline marks the
              // selected option (the 2px focus ring still reads as more).
              selected
                ? "bg-raised text-fg inset-ring-1 inset-ring-edge shadow-now forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-solid"
                : "text-fg-3 hover:text-fg-2",
            )}
          >
            {option.icon && <Icon icon={option.icon} size={14} />}
            {option.label}
            {/* No zeros on a status switcher ("Paused", never "Paused 0"): a count shows only when it has something. */}
            {(Boolean(option.count) || option.hint) && (
              <span className="text-meta font-normal text-fg-3 tabular">{option.hint ?? option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
