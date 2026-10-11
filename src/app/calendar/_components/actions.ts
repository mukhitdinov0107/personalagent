"use server";

import { importSource } from "@/lib/calendar";
import { ADDRESS } from "./address";

/*
 * Add calendar (docs/DESIGN.md §5.3), on the server. The address is fetched and read before
 * anything is stored, so an add that fails leaves no source behind, whatever happens to the dialog
 * next (Cancel, a reload, a closed tab).
 */

export type AddCalendarResult = { ok: true; id: number; name: string; events: number } | { ok: false; error: string };

/**
 * Fetches the feed once, then stores the calendar and its events in one transaction (lib/calendar
 * importSource). The name is what they typed, else the feed's own name, else its host, so two
 * calendars never read the same by default. On failure it returns the sentence that says what is
 * wrong (§6.7) and nothing is kept.
 */
export async function addCalendar(input: { name?: unknown; url?: unknown }): Promise<AddCalendarResult> {
  const url = typeof input?.url === "string" ? input.url.trim() : "";
  if (!ADDRESS.test(url)) return { ok: false, error: "Use an https:// or webcal:// address." };
  const typed = typeof input?.name === "string" ? input.name.trim() : "";
  return importSource(typed, url);
}
