"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cx } from "@/components/ui/utils";

/*
 * The goal Inspector's progress slider (§5.7): the 4px neutral ProgressBar track with a knob, in
 * steps of 5. Arrows step by 5, Page Up and Page Down by 10, Home and End jump to the ends.
 * Dragging previews locally and saves once on release.
 */

const STEP = 5;
const snap = (n: number) => Math.max(0, Math.min(100, Math.round(n / STEP) * STEP));

export function ProgressSlider({
  value,
  label,
  onChange,
  className,
}: {
  value: number;
  /** Names the slider ("Graduate successfully progress"). */
  label: string;
  onChange: (value: number) => void;
  className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? value;

  const at = (e: PointerEvent) => {
    const rect = track.current!.getBoundingClientRect();
    return snap(((e.clientX - rect.left) / rect.width) * 100);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const next =
      e.key === "ArrowRight" || e.key === "ArrowUp"
        ? value + STEP
        : e.key === "ArrowLeft" || e.key === "ArrowDown"
          ? value - STEP
          : e.key === "PageUp"
            ? value + 2 * STEP
            : e.key === "PageDown"
              ? value - 2 * STEP
              : e.key === "Home"
                ? 0
                : e.key === "End"
                  ? 100
                  : null;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    const v = snap(next);
    if (v !== value) onChange(v);
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown}
      aria-valuetext={`${shown}%`}
      data-touch=""
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(at(e));
      }}
      onPointerMove={(e) => {
        if (drag !== null) setDrag(at(e));
      }}
      onPointerUp={(e) => {
        if (drag === null) return;
        const v = at(e);
        setDrag(null);
        if (v !== value) onChange(v);
      }}
      onPointerCancel={() => setDrag(null)}
      className={cx("group/slider relative flex h-7 cursor-pointer touch-none items-center rounded-md focus-ring max-md:h-11", className)}
    >
      <div ref={track} className="relative h-1 w-full rounded-xs bg-line-strong">
        <div className="h-full rounded-xs bg-fg-2" style={{ width: `${shown}%` }} />
        <span
          aria-hidden
          className="absolute top-1/2 size-3.5 -translate-1/2 rounded-full bg-raised inset-ring-1 inset-ring-edge shadow-now group-hover/slider:inset-ring-fg-3"
          style={{ left: `${shown}%` }}
        />
      </div>
    </div>
  );
}
