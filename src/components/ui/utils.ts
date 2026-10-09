import { cloneElement, useCallback, type HTMLAttributes, type ReactElement, type Ref } from "react";

/** Joins class names, skipping falsy values. Variants never overlap, so no merging is needed. */
export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

/**
 * The focus ring (§2.2 item 5): the one `focus-ring` utility in globals.css. It is an outline,
 * so it sits beside a control's own ring, inset ring and shadow instead of replacing them, and
 * its 2px gap shows whatever plane is behind. Use `focus-ring-inset` where a parent clips.
 */
export const focusRing = "focus-ring";

/**
 * Hover fill for quiet controls. Planes override --plane-hover: raised layers use
 * --menu-selected, the sidebar uses --nav-hover (§4.1).
 */
export const hoverFill = "hover:bg-[var(--plane-hover,var(--hover))]";

/** Class for a floating layer on --raised: sets the ring gap and hover fill for that plane. */
export const raisedPlane = "bg-raised [--plane-hover:var(--menu-selected)] [--ring-gap:var(--raised)]";

/** One stable ref callback that feeds a primitive's own ref and the caller's. */
export function useMergedRef<T>(a: Ref<T> | undefined, b: Ref<T> | undefined) {
  return useCallback(
    (node: T | null) => {
      for (const ref of [a, b]) {
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }
    },
    [a, b],
  );
}

type SlotProps = HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLElement>; disabled?: boolean };
type Handler = (event: unknown) => void;

/**
 * Renders its one child with extra props, for primitives that wrap a caller's control (a Menu
 * trigger, a Tooltip target). The child's own handlers run first, then ours; refs are merged.
 */
export function Slot({ children, extra }: { children: ReactElement<SlotProps>; extra: SlotProps }) {
  const own = children.props;
  const ref = useMergedRef(own.ref, extra.ref);
  const merged: Record<string, unknown> = { ...extra, ref };
  for (const [key, ours] of Object.entries(extra)) {
    const theirs = own[key as keyof SlotProps];
    if (key.startsWith("on") && typeof ours === "function" && typeof theirs === "function") {
      merged[key] = (event: unknown) => {
        (theirs as Handler)(event);
        (ours as Handler)(event);
      };
    }
  }
  return cloneElement(children, merged);
}

/** Type-ahead for lists: characters typed within 500ms of each other build one search string. */
export function createTypeahead(windowMs = 500) {
  let text = "";
  let at = 0;
  return {
    /** Adds a key and returns the search so far. */
    push(key: string): string {
      const now = Date.now();
      text = (now - at < windowMs ? text : "") + key.toLowerCase();
      at = now;
      return text;
    },
    /** True while a search is still building (Space then types a space instead of activating). */
    busy(): boolean {
      return text !== "" && Date.now() - at < windowMs;
    },
  };
}

// Curly quotes around an entity name (§6 rule 5) live in lib/format, so server copy says the same.
export { quoted } from "@/lib/format";

/** True while `el` takes up layout: not in a display: none subtree such as a hidden route. */
export function isRendered(el: Element): boolean {
  return el.getClientRects().length > 0;
}

/**
 * The first element matching `selector` that is rendered. With cacheComponents the router keeps
 * the routes left behind mounted but hidden (React Activity, display: none) inside #content, so
 * a plain querySelector for a page-level element (a search field, the Now block, a sticky bar)
 * can return the hidden page's copy instead of the one on screen.
 */
export function shownElement<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T | null {
  for (const el of root.querySelectorAll<T>(selector)) if (isRendered(el)) return el;
  return null;
}

/** True when the viewer asked for less motion (§2.9). False during prerender. */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** scrollIntoView's behavior: smooth, or an instant jump under reduced motion (§2.9 keeps only opacity changes). */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth";
}

/** How the person last interacted: keys, or a pointer (mouse, pen, touch). Tracked once, page-wide. */
let modality: "keyboard" | "pointer" = "pointer";
if (typeof window !== "undefined") {
  const set = (to: typeof modality) => () => {
    modality = to;
  };
  window.addEventListener("keydown", set("keyboard"), { capture: true, passive: true });
  window.addEventListener("pointerdown", set("pointer"), { capture: true, passive: true });
}

/**
 * "keyboard" after a key press, "pointer" after a click or tap. Code that moves focus on its own
 * (a row that leaves, a block whose buttons change) moves it to a control only for keyboard users;
 * after a tap, a focused control would show its ring and tooltip as if they had tabbed there.
 */
export function lastInput(): "keyboard" | "pointer" {
  return modality;
}

