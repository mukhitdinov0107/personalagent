"use client";

import { useSyncExternalStore } from "react";

/*
 * The Display popover's choices (§5.2): ordering, Show blocked, Show cancelled. A per-viewer
 * convenience, so it lives in localStorage (every access wrapped; it can be missing or blocked).
 */

export type Ordering = "rank" | "deadline" | "created";
export type Display = { order: Ordering; showBlocked: boolean; showCancelled: boolean };

const KEY = "pos:tasks:display";
const DEFAULT: Display = { order: "rank", showBlocked: true, showCancelled: false };
const listeners = new Set<() => void>();
let lastRaw: string | null = null;
let last: Display = DEFAULT;

function read(): Display {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return last;
  }
  if (raw !== lastRaw) {
    lastRaw = raw;
    try {
      const saved = raw ? (JSON.parse(raw) as Partial<Display>) : {};
      last = {
        order: saved.order === "deadline" || saved.order === "created" ? saved.order : "rank",
        showBlocked: saved.showBlocked !== false,
        showCancelled: saved.showCancelled === true,
      };
    } catch {
      last = DEFAULT;
    }
  }
  return last;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The current display choices and a setter that saves them. */
export function useDisplay(): [Display, (patch: Partial<Display>) => void] {
  const display = useSyncExternalStore(subscribe, read, () => DEFAULT);
  const set = (patch: Partial<Display>) => {
    const next = { ...read(), ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Storage is blocked: keep the choice for this page only.
      lastRaw = null;
    }
    last = next;
    listeners.forEach((l) => l());
  };
  return [display, set];
}
