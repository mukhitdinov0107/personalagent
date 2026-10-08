"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";

/*
 * /tasks keeps its view and search in the URL (?view=, ?q=), read through a small store like the
 * Inspector's ?panel, so the page needs no Suspense boundary of its own. Writes replace the
 * history entry and keep every other parameter (?panel=task:12 stays readable).
 */

export const VIEWS = ["upnext", "today", "upcoming", "projects", "logbook"] as const;
export type View = (typeof VIEWS)[number];

type UrlState = { view: View; q: string };

const DEFAULT: UrlState = { view: "upnext", q: "" };
const listeners = new Set<() => void>();
let lastSearch: string | null = null;
let last: UrlState = DEFAULT;

function read(): UrlState {
  const search = window.location.search;
  if (search !== lastSearch) {
    lastSearch = search;
    const params = new URLSearchParams(search);
    const view = params.get("view");
    last = { view: (VIEWS as readonly string[]).includes(view ?? "") ? (view as View) : "upnext", q: params.get("q") ?? "" };
  }
  return last;
}

const notify = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

function write(patch: Partial<UrlState>) {
  const params = new URLSearchParams(window.location.search);
  const next = { ...read(), ...patch };
  if (next.view === "upnext") params.delete("view");
  else params.set("view", next.view);
  if (next.q) params.set("q", next.q);
  else params.delete("q");
  const query = params.toString().replace(/(^|&)panel=([a-z]+)%3A/, "$1panel=$2:");
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  notify();
}

/** The view and search in the URL, and setters that replace the entry. */
export function useTasksUrl(): UrlState & { setView: (view: View) => void; setQuery: (q: string) => void } {
  const state = useSyncExternalStore(subscribe, read, () => DEFAULT);
  return { ...state, setView: (view) => write({ view }), setQuery: (q) => write({ q }) };
}

/**
 * Re-reads the URL after router navigations (a Link to /tasks?view=today fires no popstate).
 * It reads search params, so render it under a Suspense boundary.
 */
export function TasksUrlSync() {
  const search = useSearchParams().toString();
  useEffect(() => {
    notify();
  }, [search]);
  return null;
}
