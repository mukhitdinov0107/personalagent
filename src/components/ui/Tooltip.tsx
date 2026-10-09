"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type HTMLAttributes,
  type PointerEvent,
  type ReactElement,
  type Ref,
} from "react";
import { Portal, useFloating, usePresence, type Placement } from "@/lib/ui/position";
import { Kbd } from "./Kbd";
import { cx, focusRing, Slot } from "./utils";

// The first tooltip waits 500ms; for the next 600ms after one hides, others show at once.
const DELAY_MS = 500;
const WARM_MS = 600;
/** Leaving the trigger waits this long, so the pointer can cross the 6px gap onto the tooltip. */
const LINGER_MS = 100;
let lastHidden = 0;

type TriggerProps = HTMLAttributes<HTMLElement> & { disabled?: boolean; ref?: Ref<HTMLElement> };

export type TooltipProps = {
  label: string;
  /** Shortcut in the keys.ts syntax, shown as caps after the label. */
  kbd?: string;
  placement?: Placement;
  /**
   * Show the tooltip on a disabled control. Reserved for the "Assistant offline" reason (§4.10);
   * the control is wrapped in a focusable span that also carries the reason for screen readers.
   */
  whenDisabled?: boolean;
  children: ReactElement<TriggerProps>;
};

/**
 * A label (and shortcut) for a control, on hover after a delay or on keyboard focus. Never on touch.
 * The pointer can move onto the tooltip and it stays (WCAG 1.4.13, so a magnifier can read it); it
 * hides when the pointer leaves both, and on Esc.
 */
export function Tooltip({ label, kbd, placement = "bottom", whenDisabled = false, children }: TooltipProps) {
  const id = useId();
  const anchor = useRef<Element | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const mounted = usePresence(open, 100);
  const { ref: panelRef, style: panelStyle } = useFloating<HTMLDivElement>({
    open: mounted,
    anchor,
    placement,
    offset: 6,
  });
  const disabled = Boolean(children.props.disabled);

  const show = (el: Element) => {
    window.clearTimeout(timer.current);
    anchor.current = el;
    if (Date.now() - lastHidden < WARM_MS) setOpen(true);
    else timer.current = window.setTimeout(() => setOpen(true), DELAY_MS);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    if (open) lastHidden = Date.now();
    setOpen(false);
  };
  /** Off the trigger: hide soon, unless the pointer arrives on the tooltip first. */
  const linger = () => {
    window.clearTimeout(timer.current);
    if (!open) return;
    timer.current = window.setTimeout(hide, LINGER_MS);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      window.clearTimeout(timer.current);
      lastHidden = Date.now();
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const handlers = {
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "touch") show(e.currentTarget);
    },
    onPointerLeave: linger,
    onPointerDown: hide,
    onFocus: (e: FocusEvent<HTMLElement>) => {
      if (e.currentTarget.matches(":focus-visible")) show(e.currentTarget);
    },
    onBlur: hide,
  };

  let trigger: ReactElement;
  if (disabled && whenDisabled) {
    trigger = (
      <span tabIndex={0} className={cx("inline-flex rounded-md", focusRing)} {...handlers}>
        {children}
        <span className="sr-only">{label}</span>
      </span>
    );
  } else if (disabled) {
    return children;
  } else {
    const own = children.props;
    const describedBy = open && own["aria-label"] !== label ? id : own["aria-describedby"];
    trigger = <Slot extra={{ ...handlers, "aria-describedby": describedBy }}>{children}</Slot>;
  }

  return (
    <>
      {trigger}
      {mounted && (
        <Portal>
          <div
            ref={panelRef}
            id={id}
            role="tooltip"
            style={panelStyle}
            data-closed={open ? undefined : ""}
            onPointerEnter={() => window.clearTimeout(timer.current)}
            onPointerLeave={hide}
            className={cx(
              "z-80 flex max-w-80 items-center gap-2 rounded-md bg-raised px-2 py-1 text-meta text-fg shadow-pop data-closed:pointer-events-none",
              "transition-[opacity,scale] duration-160 ease-out starting:opacity-0 motion-safe:starting:scale-97",
              "data-closed:opacity-0 data-closed:duration-100",
            )}
          >
            {label}
            {kbd && <Kbd combo={kbd} aria-hidden />}
          </div>
        </Portal>
      )}
    </>
  );
}
