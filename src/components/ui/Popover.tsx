"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import {
  LayerProvider,
  Portal,
  useFloating,
  useLayer,
  usePresence,
  useReturnFocus,
  type Anchor,
  type Placement,
} from "@/lib/ui/position";
import { DemotePrimary } from "./Button";
import { cx, raisedPlane, Slot } from "./utils";

const FOCUSABLE =
  'input:not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])';

/** What Tab can land on, in document order. */
const TABBABLE =
  'a[href], button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

const tabbable = (el: HTMLElement) => el.tabIndex >= 0 && !el.closest("[inert], [hidden]") && el.getClientRects().length > 0;

/**
 * The first control Tab reaches after `from`, outside `skip` (the popover), within the modal
 * dialog that holds `from` when there is one (everything else is inert).
 */
function nextTabbable(from: HTMLElement, skip: HTMLElement | null): HTMLElement | null {
  const scope = from.closest("dialog[open]") ?? document;
  for (const el of scope.querySelectorAll<HTMLElement>(TABBABLE)) {
    if (el === from || skip?.contains(el) || !tabbable(el)) continue;
    if (from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) return el;
  }
  return null;
}

type TriggerProps = HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLElement> };

export type PopoverProps = {
  /** The control that toggles the popover. Omit it and pass `anchor` to open at a point or element. */
  trigger?: ReactElement<TriggerProps>;
  anchor?: Anchor;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  placement?: Placement;
  /** Explicit width in px (§4.10): 320 for ranking and fits, 340 for calendar quick-create. */
  width?: number;
  /** Names the popover for screen readers. */
  label: string;
  /** Content. To close from inside (after an action), control `open`. */
  children: ReactNode;
  className?: string;
};

/**
 * A non-modal panel on --raised beside its trigger (§4.10). Focus moves in on open, onto its first
 * control (on a touch screen, the panel itself); Esc, an outside press or focus leaving closes it.
 * Esc, and any close while focus is inside (a pick that closes it), return focus to the trigger,
 * or in anchor mode to the anchor element, before the panel unmounts. Tab past its last control closes it and moves on to whatever follows the
 * trigger; Shift+Tab before its first closes it onto the trigger, so keyboard users keep their
 * place in the page (the panel itself is portaled to the end of the body). While it is open,
 * shortcuts behind it stay silent (useLayer).
 */
export function Popover({
  trigger,
  anchor,
  open: controlled,
  onOpenChange,
  placement = "bottom-start",
  width,
  label,
  children,
  className,
}: PopoverProps) {
  const id = useId();
  const [uncontrolled, setUncontrolled] = useState(false);
  const open = controlled ?? uncontrolled;
  const mounted = usePresence(open, 100);
  const triggerRef = useRef<HTMLElement>(null);
  const { ref: panelRef, style: panelStyle } = useFloating<HTMLDivElement>({
    open: mounted,
    anchor: trigger ? triggerRef : (anchor ?? null),
    placement,
  });

  const setOpen = (next: boolean) => {
    setUncontrolled(next);
    onOpenChange?.(next);
  };
  const anchorRef = trigger ? triggerRef : anchor && "current" in anchor ? anchor : undefined;
  // Focus goes back to the trigger, else the anchor element (a row, a value button), else whatever
  // had it when the popover opened: on Esc, and whenever it closes with focus inside.
  const focusBack = useReturnFocus(open, panelRef, (opener) => [triggerRef.current, anchorRef?.current, opener]);
  const close = () => {
    setOpen(false);
    focusBack.restore();
  };
  const { layer, contains } = useLayer({
    open,
    floating: panelRef,
    anchor: anchorRef,
    onDismiss: () => {
      focusBack.skipNext();
      setOpen(false);
    },
  });

  // On a touch screen focus rests on the panel itself: landing in a text field would raise the
  // keyboard unasked, shrink the page and push the panel off its anchor.
  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel || panel.contains(document.activeElement)) return;
    const touch = window.matchMedia("(pointer: coarse)").matches;
    (touch ? panel : (panel.querySelector<HTMLElement>(FOCUSABLE) ?? panel)).focus({ preventScroll: true });
  }, [open, panelRef]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab" && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const panel = panelRef.current;
      if (!panel) return;
      const items = [...panel.querySelectorAll<HTMLElement>(TABBABLE)].filter(tabbable);
      const at = items.indexOf(document.activeElement as HTMLElement);
      const leaving = !items.length || (e.shiftKey ? at <= 0 : at === items.length - 1);
      if (!leaving) return;
      e.preventDefault();
      e.stopPropagation();
      // Back onto the trigger (or anchor, or opener); forward on to what follows it.
      close();
      const origin = document.activeElement instanceof HTMLElement && !panel.contains(document.activeElement) ? document.activeElement : null;
      if (!e.shiftKey && origin) nextTabbable(origin, panel)?.focus();
      return;
    }
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!open || focusBack.restoring()) return;
    if (e.relatedTarget && !contains(e.relatedTarget as Node)) setOpen(false);
  };

  return (
    <>
      {trigger && (
        <Slot
          extra={{
            ref: triggerRef,
            "aria-haspopup": "dialog",
            "aria-expanded": open,
            "aria-controls": open ? id : undefined,
            onClick: () => setOpen(!open),
          }}
        >
          {trigger}
        </Slot>
      )}
      {mounted && (
        <Portal>
          <LayerProvider value={layer}>
            <div
              ref={panelRef}
              id={id}
              role="dialog"
              aria-label={label}
              tabIndex={-1}
              style={{ ...panelStyle, width }}
              data-closed={open ? undefined : ""}
              onKeyDown={onKeyDown}
              onBlur={onBlur}
              className={cx(
                "z-60 overflow-y-auto rounded-lg p-3 shadow-pop outline-none",
                raisedPlane,
                "transition-[opacity,scale] duration-160 ease-out starting:opacity-0 motion-safe:starting:scale-97",
                "data-closed:pointer-events-none data-closed:opacity-0 data-closed:duration-100",
                className,
              )}
            >
              {/* Its own view with its own primary (law 3), even when opened from a demoted region. */}
              <DemotePrimary when={false}>{children}</DemotePrimary>
            </div>
          </LayerProvider>
        </Portal>
      )}
    </>
  );
}

