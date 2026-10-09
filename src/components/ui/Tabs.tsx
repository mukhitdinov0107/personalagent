"use client";

import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { fadeClass, useScrollFade } from "./scrollFade";
import { cx } from "./utils";

export type TabItem<V extends string> = { value: V; label: string; count?: number };

export type TabsProps<V extends string> = {
  value: V;
  items: TabItem<V>[];
  /** Called on click and on arrow keys. The page keeps `?tab=` in sync. */
  onChange: (value: V) => void;
  /** Names the tab list ("Project sections"). */
  label: string;
  /** Id of the panel the tabs control. */
  panelId?: string;
  className?: string;
};

/**
 * Sub-page tabs for the SubBar (§4.3): 40px, neutral, a 2px --fg underline on the active tab.
 * The first tab's text sits on the page gutter. On narrow screens the list scrolls, fades 24px at
 * the edge that hides more, and keeps the active tab in view. Each tab's hit area reaches 6px past
 * its text; the list pads by the same 6px so that overhang never counts as overflow. Below 768px
 * the list fills the 56px phone SubBar, so the underline stays on its bottom edge.
 */
export function Tabs<V extends string>({ value, items, onChange, label, panelId, className }: TabsProps<V>) {
  const listRef = useRef<HTMLDivElement>(null);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const current = items.findIndex((t) => t.value === value);
  const edges = useScrollFade(listRef);

  useLayoutEffect(() => {
    const list = listRef.current;
    const tab = refs.current[current];
    if (!list || !tab || list.scrollWidth <= list.clientWidth) return;
    const left = tab.offsetLeft - list.offsetLeft;
    if (left < list.scrollLeft) list.scrollLeft = left - 24;
    else if (left + tab.offsetWidth > list.scrollLeft + list.clientWidth)
      list.scrollLeft = left + tab.offsetWidth - list.clientWidth + 24;
  }, [current]);

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const n = items.length;
    const next =
      e.key === "ArrowRight"
        ? (i + 1) % n
        : e.key === "ArrowLeft"
          ? (i - 1 + n) % n
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? n - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(items[next].value);
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      className={cx(
        "-mx-1.5 flex h-10 min-w-0 gap-5 overflow-x-auto px-1.5 [scrollbar-width:none] max-md:-mx-4 max-md:h-14 max-md:px-4",
        fadeClass(edges),
        className,
      )}
    >
      {items.map((tab, i) => {
        const selected = i === current;
        return (
          <button
            key={tab.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cx(
              "relative -mx-1.5 flex h-full shrink-0 items-center gap-1.5 rounded-sm px-1.5 text-ui font-medium whitespace-nowrap",
              "transition-colors duration-150 hover:duration-0 focus-ring-inset",
              // The underline is a fill, which forced colors repaint to Canvas: there it is CanvasText.
              "after:absolute after:inset-x-1.5 after:bottom-0 after:h-0.5 after:bg-fg forced-colors:after:bg-[CanvasText]",
              selected ? "text-fg" : "text-fg-3 after:opacity-0 hover:text-fg-2",
            )}
          >
            {tab.label}
            {tab.count !== undefined && <span className="text-meta font-normal text-fg-3 tabular">{tab.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
