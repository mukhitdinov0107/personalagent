"use client";

import { useData } from "@/lib/client";
import type { ShellData } from "@/lib/types";

export type { ShellData };

/** The URL the shell polls. Optimistic changes to counts or focus update this cache key. */
export const SHELL_URL = "/api/shell";

/**
 * Shell data (§3.11): sidebar counts, inbox totals, the running focus session, done today and
 * assistant status. Polled every 30s while the tab is visible and on refreshAll(); every caller
 * shares one cache entry and one request. Null until the first response. The shell never
 * fetches /api/dashboard.
 */
export function useShell(): ShellData | null {
  return useData<ShellData>(SHELL_URL, { refreshMs: 30_000 }).data;
}

/** True only once the shell knows there is no API key, so Ask controls never flash disabled. */
export function useAssistantOffline(): boolean {
  return useShell()?.hasApiKey === false;
}

/**
 * Whether useAssistantOffline's answer is final: the shell has answered, or its request failed
 * (which keeps the key assumed, as above). Until then a composer can't tell whether it will hold
 * a field or the offline line, so it doesn't take focus yet (§5.11).
 */
export function useAssistantKeyKnown(): boolean {
  const { data, error } = useData<ShellData>(SHELL_URL, { refreshMs: 30_000 });
  return data !== null || error !== null;
}

/** The tooltip and hint every disabled Ask control carries (§3.12). */
export const OFFLINE_REASON = "Assistant offline. Add your API key in Settings.";
/** The same reason where only a few words fit: the right side of a menu item or palette row. */
export const OFFLINE_HINT = "Assistant offline";
