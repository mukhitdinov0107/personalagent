"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useScopeLayer } from "@/lib/keys";

/*
 * Floating layers (docs/DESIGN.md §4.10): placement with flip and shift, a portal into the
 * topmost layer, nesting with outside-press dismissal, keyboard ownership, and exit presence.
 * No dependency.
 */

export type Side = "top" | "bottom" | "left" | "right";
export type Align = "start" | "center" | "end";
export type Placement = Side | `${Side}-${"start" | "end"}`;
export type Rect = { x: number; y: number; width: number; height: number };
export type Position = { x: number; y: number; side: Side; maxHeight: number; origin: string };

const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, Math.max(min, max)));

/** Places a floating box next to an anchor: flips to the roomier side, then shifts into the viewport. */
export function computePosition(
  anchor: Rect,
  floating: { width: number; height: number },
  placement: Placement = "bottom-start",
  { offset = 4, padding = 8, viewport = { width: window.innerWidth, height: window.innerHeight } } = {},
): Position {
  const [preferred, align = "center"] = placement.split("-") as [Side, Align?];
  const room: Record<Side, number> = {
    top: anchor.y - offset - padding,
    bottom: viewport.height - anchor.y - anchor.height - offset - padding,
    left: anchor.x - offset - padding,
    right: viewport.width - anchor.x - anchor.width - offset - padding,
  };
  const vertical = preferred === "top" || preferred === "bottom";
  const need = vertical ? floating.height : floating.width;
  const side = room[preferred] < need && room[OPPOSITE[preferred]] > room[preferred] ? OPPOSITE[preferred] : preferred;

  const cross = (start: number, size: number, own: number) =>
    align === "start" ? start : align === "end" ? start + size - own : start + (size - own) / 2;

  let x: number;
  let y: number;
  if (vertical) {
    y = side === "bottom" ? anchor.y + anchor.height + offset : anchor.y - offset - floating.height;
    x = clamp(cross(anchor.x, anchor.width, floating.width), padding, viewport.width - padding - floating.width);
    y = clamp(y, padding, viewport.height - padding - floating.height);
  } else {
    x = side === "right" ? anchor.x + anchor.width + offset : anchor.x - offset - floating.width;
    y = clamp(cross(anchor.y, anchor.height, floating.height), padding, viewport.height - padding - floating.height);
  }

  const edge = align === "start" ? "start" : align === "end" ? "end" : "center";
  const origin = vertical
    ? `${edge === "start" ? "left" : edge === "end" ? "right" : "center"} ${side === "bottom" ? "top" : "bottom"}`
    : `${side === "right" ? "left" : "right"} ${edge === "start" ? "top" : edge === "end" ? "bottom" : "center"}`;

  return {
    x: Math.round(x),
    y: Math.round(y),
    side,
    maxHeight: Math.floor(vertical ? room[side] : viewport.height - padding * 2),
    origin,
  };
}

export type Anchor = RefObject<Element | null> | Rect | null;

const anchorRect = (anchor: Anchor): Rect | null =>
  !anchor ? null : "current" in anchor ? (anchor.current?.getBoundingClientRect() ?? null) : anchor;

/**
 * Keeps a fixed-position floating element beside its anchor while open: on open, on resize of
 * either element, and on any scroll. Until the first measure the element is transparent, not
 * hidden, so autofocus inside it still lands.
 */
export function useFloating<T extends HTMLElement>({
  open,
  anchor,
  placement = "bottom-start",
  offset = 4,
}: {
  open: boolean;
  anchor: Anchor;
  placement?: Placement;
  offset?: number;
}) {
  const ref = useRef<T>(null);
  const [pos, setPos] = useState<Position | null>(null);
  const latest = useRef({ anchor, placement, offset });
  useLayoutEffect(() => {
    latest.current = { anchor, placement, offset };
  });

  const update = useCallback(() => {
    const el = ref.current;
    const rect = anchorRect(latest.current.anchor);
    if (!el || !rect) return;
    const next = computePosition(rect, { width: el.offsetWidth, height: el.offsetHeight }, latest.current.placement, {
      offset: latest.current.offset,
    });
    setPos((prev) =>
      prev && prev.x === next.x && prev.y === next.y && prev.side === next.side && prev.maxHeight === next.maxHeight
        ? prev
        : next,
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    update();
    const observer = new ResizeObserver(update);
    if (ref.current) observer.observe(ref.current);
    const a = latest.current.anchor;
    if (a && "current" in a && a.current) observer.observe(a.current);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, update]);

  // A stale position from the last opening is replaced in the layout effect, before paint.
  const style: CSSProperties = pos
    ? { position: "fixed", left: pos.x, top: pos.y, maxHeight: pos.maxHeight, transformOrigin: pos.origin }
    : { position: "fixed", left: 0, top: 0, opacity: 0 };
  return { ref, style, side: pos?.side, update };
}

/** The element floating layers render into: the topmost modal <dialog>, else the body. */
export function layerRoot(): HTMLElement {
  try {
    const modals = document.querySelectorAll<HTMLElement>("dialog:modal");
    if (modals.length) return modals[modals.length - 1];
  } catch {
    // :modal is unsupported; fall through to the body.
  }
  return document.body;
}

function subscribeLayers(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
  return () => observer.disconnect();
}

/**
 * The live layer root. A modal <dialog> makes everything outside it inert and paints above any
 * z-index, so long-lived layers (the toaster) move into it while it is open.
 * A <dialog> that hosts layers must not carry a transform; animate an inner element instead.
 */
export function useLayerRoot(): HTMLElement | null {
  return useSyncExternalStore(subscribeLayers, layerRoot, () => null);
}

/**
 * Renders children into the layer root that was on top when it mounted. Floating layers mount
 * on interaction, so the root is known on the first render and focus can move in right away.
 */
export function Portal({ children }: { children: ReactNode }) {
  const [root] = useState(() => (typeof document === "undefined" ? null : layerRoot()));
  return root ? createPortal(children, root) : null;
}

type LayerValue = { register: (ref: RefObject<Element | null>) => () => void };
const LayerContext = createContext<LayerValue | null>(null);

/** Wraps a floating layer's content so layers opened from inside it count as inside it. */
export const LayerProvider = LayerContext.Provider;

/**
 * Nesting, outside-press dismissal and keyboard ownership for a floating layer. Layers opened
 * from inside this one (a combobox in a popover) register through context, so a press or focus
 * inside them is not outside. `contains` answers that for focus handling. While open, the layer
 * pushes the dialog scope, so a key it does not handle (X on a segmented radio, ← in a menu)
 * never reaches page, list or global shortcuts behind it.
 */
export function useLayer({
  open,
  floating,
  anchor,
  onDismiss,
}: {
  open: boolean;
  floating: RefObject<Element | null>;
  anchor?: RefObject<Element | null>;
  onDismiss: () => void;
}) {
  useScopeLayer("dialog", open);
  const parent = useContext(LayerContext);
  const [nested] = useState(() => new Set<RefObject<Element | null>>());
  const layer = useMemo<LayerValue>(
    () => ({
      register(ref) {
        nested.add(ref);
        const up = parent?.register(ref);
        return () => {
          nested.delete(ref);
          up?.();
        };
      },
    }),
    [parent, nested],
  );
  useEffect(() => parent?.register(floating), [parent, floating]);

  const contains = useCallback(
    (node: Node | null) => !!node && [floating, anchor, ...nested].some((r) => r?.current?.contains(node)),
    [floating, anchor, nested],
  );

  const dismiss = useRef(onDismiss);
  useLayoutEffect(() => {
    dismiss.current = onDismiss;
  });
  useEffect(() => {
    if (!open) return;
    // A press on a toast (its Undo, its close) is not a press outside: an open quick-create
    // popover keeps what was typed in it.
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (contains(target) || (target instanceof Element && target.closest("[data-toasts]"))) return;
      dismiss.current();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, contains]);

  // Counted while open, so the toast stack can yield to it (useFloatingOpen).
  useEffect(() => {
    if (!open) return;
    setOpenLayers(openLayers + 1);
    return () => setOpenLayers(openLayers - 1);
  }, [open]);

  return { layer, contains };
}

let openLayers = 0;
const openListeners = new Set<() => void>();
function setOpenLayers(n: number) {
  openLayers = Math.max(0, n);
  openListeners.forEach((l) => l());
}

/**
 * True while any menu, popover or combobox list is open. The toast stack drops below floating
 * layers then, so a popover's footer near the bottom of the window is never covered by a toast.
 */
export function useFloatingOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      openListeners.add(l);
      return () => {
        openListeners.delete(l);
      };
    },
    () => openLayers > 0,
    () => false,
  );
}

/**
 * Focus return for a floating layer (§4.10: Esc closes it and returns focus). It remembers what
 * had focus when the layer opened. `restore()` focuses the first element `targets(opener)` lists
 * that can take focus. When the layer closes with focus still inside it (Esc, a pick, or its owner
 * closing it), this runs at once, before the exit transition unmounts the layer, so focus never
 * drops to <body>. An outside press is the exception: call `skipNext()` from onDismiss and focus
 * stays where the press puts it.
 */
export function useReturnFocus(
  open: boolean,
  floating: RefObject<Element | null>,
  targets: (opener: HTMLElement | null) => ReadonlyArray<Element | null | undefined>,
) {
  const opener = useRef<HTMLElement | null>(null);
  const moving = useRef(false);
  const skip = useRef(false);
  const latest = useRef(targets);
  useLayoutEffect(() => {
    latest.current = targets;
  });

  const restore = useCallback(() => {
    moving.current = true;
    try {
      for (const el of latest.current(opener.current)) {
        if (!(el instanceof HTMLElement) || !el.isConnected) continue;
        el.focus({ preventScroll: true });
        if (document.activeElement === el) return;
      }
    } finally {
      moving.current = false;
    }
  }, []);

  // Layout effects run before the layer's own focus-in effect, so the opener is still focused here.
  useLayoutEffect(() => {
    if (open) {
      const from = document.activeElement;
      opener.current = from instanceof HTMLElement && from !== document.body && !floating.current?.contains(from) ? from : null;
      skip.current = false;
      return;
    }
    if (skip.current) {
      skip.current = false;
      return;
    }
    if (floating.current?.contains(document.activeElement)) restore();
  }, [open, floating, restore]);

  return {
    restore,
    /** True while restore() moves focus, so the layer's blur handler doesn't read it as leaving. */
    restoring: useCallback(() => moving.current, []),
    skipNext: useCallback(() => {
      skip.current = true;
    }, []),
  };
}

/** Keeps a closing layer mounted for its exit transition. */
export function usePresence(open: boolean, exitMs = 100): boolean {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open || !mounted) return;
    const t = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(t);
  }, [open, mounted, exitMs]);
  return mounted;
}
