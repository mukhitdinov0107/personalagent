"use client";

import { useCallback } from "react";
import { useSearchParams } from "next/navigation";

/*
 * Page state kept in the URL (§7.4: ?tab, ?view, ?range, filters), shared by every route. Read
 * through the router, so a component that calls these renders under a Suspense boundary; written
 * with replaceState, which Next syncs into useSearchParams without a navigation or a server round
 * trip.
 */

/** The current URL with `name` set (or removed for null), keeping ?panel=task:12 readable. */
function withParam(name: string, value: string | null): string {
  const params = new URLSearchParams(window.location.search);
  if (value === null) params.delete(name);
  else params.set(name, value);
  const query = params.toString().replace(/(^|&)panel=([a-z]+)%3A/, "$1panel=$2:");
  return `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
}

/** Replaces one search param in place (no history entry). */
export function setQueryParam(name: string, value: string | null) {
  window.history.replaceState(null, "", withParam(name, value));
}

/** One enumerated param: an unknown or missing value reads as `fallback`, which is never written. */
export function useQueryParam<V extends string>(name: string, allowed: readonly V[], fallback: V): [V, (value: V) => void] {
  const raw = useSearchParams().get(name);
  const value = raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as V) : fallback;
  const set = useCallback((next: V) => setQueryParam(name, next === fallback ? null : next), [name, fallback]);
  return [value, set];
}

/** A free-form param (a filter value), or null. */
export function useQueryString(name: string): [string | null, (value: string | null) => void] {
  const value = useSearchParams().get(name);
  const set = useCallback((next: string | null) => setQueryParam(name, next || null), [name]);
  return [value, set];
}

