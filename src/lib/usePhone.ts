"use client";

import { useSyncExternalStore } from "react";

/**
 * The phone layout (§2.11, §3.9), the same query as the max-md: variant in globals.css: under
 * 768px wide, or a phone on its side (touch, under 960px wide and under 512px tall).
 */
export const PHONE_QUERY = "(width < 48rem), (pointer: coarse) and (width < 60rem) and (height < 32rem)";

/** The sidebar's rail band (§3.1): the desktop layout under 1024px. */
export const RAIL_QUERY = "(width < 64rem)";

/** True while the phone layout applies. Outside React (event handlers, effects). */
export const isPhoneLayout = () => typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches;

/**
 * True while the media query matches. False while prerendering and on the first client render, so
 * server and client agree; it settles right after hydration. Prefer CSS variants (max-md:) for
 * anything that only changes appearance; use this when the tree itself differs.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** True in the phone layout (§3.9), PHONE_QUERY. See useMediaQuery for the hydration rule. */
export function usePhone(): boolean {
  return useMediaQuery(PHONE_QUERY);
}
