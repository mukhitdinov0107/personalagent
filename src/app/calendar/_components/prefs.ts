"use client";

import { useSyncExternalStore } from "react";
import { ALL_ON, type Filters } from "./model";

// Per-viewer conveniences kept in localStorage (wrapped, so blocked storage only forgets them):
// which calendars are shown, and the length of the last event created.

const FILTERS_KEY = "pos:calendar:filters";
const DURATION_KEY = "pos:calendar:duration";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the change holds for this page view.
  }
}

let cachedRaw: string | null | undefined;
let cached: Filters = ALL_ON;
let memory: Filters | null = null;

function readFilters(): Filters {
  if (memory) return memory;
  const raw = read(FILTERS_KEY);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cached = raw ? { ...ALL_ON, ...(JSON.parse(raw) as Partial<Filters>) } : ALL_ON;
    } catch {
      cached = ALL_ON;
    }
  }
  return cached;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Which kinds the grid shows: Classes, Events, Plan, Deadlines. The rail's toggles double as the legend. */
export function useFilters(): [Filters, (key: keyof Filters, on: boolean) => void] {
  const filters = useSyncExternalStore(subscribe, readFilters, () => ALL_ON);
  const set = (key: keyof Filters, on: boolean) => {
    const next = { ...readFilters(), [key]: on };
    memory = next;
    write(FILTERS_KEY, JSON.stringify(next));
    emit();
  };
  return [filters, set];
}

/** The end of a new event defaults to its start plus the last duration used (60 minutes at first). */
export function lastDuration(): number {
  const n = Number(read(DURATION_KEY));
  return Number.isFinite(n) && n >= 5 && n <= 24 * 60 ? n : 60;
}
export function rememberDuration(minutes: number) {
  if (minutes >= 5 && minutes <= 24 * 60) write(DURATION_KEY, String(minutes));
}

// ---------- Phone layout ----------

