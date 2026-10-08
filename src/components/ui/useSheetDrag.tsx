"use client";

import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { cx, prefersReducedMotion } from "./utils";

/** Released past this far down, a sheet closes. */
const CLOSE_PX = 80;
/** A downward flick this fast (px per ms) closes it from any distance. */
const FLICK = 0.5;
/** The finger has to travel this far before the drag takes over, so taps still reach buttons. */
const SLOP = 6;
const SETTLE_MS = 200;

/** Marks what a drag can start on: the grabber and the sheet's header. */
export const SHEET_HANDLE = { "data-sheet-handle": "" } as const;

/**
 * Drag to dismiss for phone sheets (§3.9). Spread the returned handler on the sheet panel: a
 * touch that starts on the grabber or the header (anything with SHEET_HANDLE) drags the panel with
 * the finger. Released past 80px or on a fast downward flick it slides away and `onClose` runs;
 * otherwise it springs back. A close the caller declines (a dirty form asks "Discard changes?")
 * springs back too. Mouse input is ignored; the sheet's Cancel and × stay the pointer's way out.
 */
export function useSheetDrag(panelRef: RefObject<HTMLElement | null>, onClose: () => void, enabled = true) {
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });

  return (e: ReactPointerEvent<HTMLElement>) => {
    const panel = panelRef.current;
    if (!enabled || !panel || e.pointerType === "mouse" || !e.isPrimary) return;
    if (!(e.target instanceof Element) || !e.target.closest("[data-sheet-handle]")) return;
    const id = e.pointerId;
    const startY = e.clientY;
    let dragging = false;
    let dy = 0;
    let lastY = startY;
    let lastT = e.timeStamp;
    let speed = 0;

    const settle = (to: string, then?: () => void) => {
      const ms = prefersReducedMotion() ? 0 : SETTLE_MS;
      panel.style.transitionProperty = "translate";
      panel.style.transitionDuration = `${ms}ms`;
      panel.style.transitionTimingFunction = "var(--ease-drawer, ease-out)";
      panel.style.translate = to;
      window.setTimeout(() => {
        if (to === "0 0") clear();
        then?.();
      }, ms);
    };
    const clear = () => {
      for (const p of ["translate", "transition-property", "transition-duration", "transition-timing-function"]) panel.style.removeProperty(p);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      const delta = ev.clientY - startY;
      if (!dragging) {
        if (delta < -SLOP) return stop();
        if (delta < SLOP) return;
        dragging = true;
        panel.style.transitionDuration = "0ms";
        try {
          panel.setPointerCapture(id);
        } catch {
          // The pointer is already gone; the up handler cleans up.
        }
      }
      if (ev.timeStamp > lastT) speed = (ev.clientY - lastY) / (ev.timeStamp - lastT);
      lastY = ev.clientY;
      lastT = ev.timeStamp;
      dy = Math.max(0, delta);
      panel.style.translate = `0 ${dy}px`;
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      stop();
      if (!dragging) return;
      if (ev.type === "pointerup" && (dy > CLOSE_PX || speed > FLICK)) {
        settle("0 100%", () => {
          close.current();
          // Still here a moment later: the close was declined, so the sheet comes back.
          window.setTimeout(() => {
            if (panel.isConnected) settle("0 0");
          }, 120);
        });
      } else settle("0 0");
    };
    function stop() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
}

/**
 * The phone sheet's grabber: a 36×4 bar with a 44px-tall hit area that starts a drag (§3.9).
 * Hidden from assistive tech; Cancel and Close are the accessible ways out.
 */
export function SheetGrabber({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      {...SHEET_HANDLE}
      className={cx(
        "relative mx-auto mt-2 block h-1 w-9 shrink-0 touch-none rounded-full bg-fg-4",
        "before:absolute before:-inset-x-6 before:-top-5 before:h-11",
        className,
      )}
    />
  );
}
