"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

export type FadeEdges = "start" | "end" | "both" | null;

/*
 * The 24px edge fade on a horizontally scrolling strip (§4.3 Tabs, §5.6 mobile): a transparency
 * mask, not a color gradient, so the clipped item reads as "more this way". Only the trailing edge
 * fades until the strip is scrolled, both edges in between, and only the leading edge at the end.
 */
const MASK: Record<Exclude<FadeEdges, null>, string> = {
  end: "[mask-image:linear-gradient(to_right,#000_calc(100%-24px),transparent)]",
  start: "[mask-image:linear-gradient(to_left,#000_calc(100%-24px),transparent)]",
  both: "[mask-image:linear-gradient(to_right,transparent,#000_24px,#000_calc(100%-24px),transparent)]",
};

/** The mask class for the edges that have more content past them. */
export const fadeClass = (edges: FadeEdges): string | undefined => (edges ? MASK[edges] : undefined);

/** Keeps `set` current with the strip's edges until the returned stop is called. */
function watchEdges(el: HTMLElement, set: (edges: FadeEdges) => void): () => void {
  const measure = () => {
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 1) return set(null);
    const before = el.scrollLeft > 1;
    const after = el.scrollLeft < max - 1;
    set(before && after ? "both" : before ? "start" : after ? "end" : null);
  };
  measure();
  el.addEventListener("scroll", measure, { passive: true });
  const ro = new ResizeObserver(measure);
  const observeContent = () => {
    // The border box: a child's padding or border can widen the content too.
    for (const child of el.children) ro.observe(child, { box: "border-box" });
  };
  ro.observe(el);
  observeContent();
  // Items added or removed change the content width too; new ones are observed from then on.
  const mo = new MutationObserver(() => {
    observeContent();
    measure();
  });
  mo.observe(el, { childList: true });
  return () => {
    el.removeEventListener("scroll", measure);
    ro.disconnect();
    mo.disconnect();
  };
}

/**
 * Which edges of the scrolling element hide content, kept current on scroll, on a resize of the
 * scroller and on a resize of its content (a tab label that changes, a column that grows), which
 * can move the edges while the scroller's own box stays the same. The ref may attach after the
 * first render (a strip that appears once data arrives), or move to another element: either is
 * picked up after the next render.
 */
export function useScrollFade(ref: RefObject<HTMLElement | null>): FadeEdges {
  const [edges, setEdges] = useState<FadeEdges>(null);
  const report = useRef(setEdges);
  const watching = useRef<{ el: HTMLElement | null; stop: () => void }>({ el: null, stop: () => {} });
  // No deps on purpose: a ref changes without a render of its own, so check after every render.
  // It only subscribes when the element changed, so it never sets state on an unchanged strip.
  useEffect(() => {
    const el = ref.current;
    if (el === watching.current.el) return;
    watching.current.stop();
    if (!el) report.current(null);
    watching.current = { el, stop: el ? watchEdges(el, report.current) : () => {} };
  });
  useEffect(
    () => () => {
      watching.current.stop();
      watching.current = { el: null, stop: () => {} };
    },
    [],
  );
  return edges;
}
