/*
 * A calendar address (an ICS link), read the same way by the Add calendar dialog and by the server
 * action that imports it.
 */

/** What Add calendar accepts: an https:// or webcal:// link with no spaces. */
export const ADDRESS = /^(https?|webcal):\/\/\S+$/i;

/**
 * The file name of a calendar imported from a downloaded .ics file, whose address is
 * "file:<file name>" (lib/calendar FILE_URL); null for a calendar that syncs from an address.
 */
export function fileOf(address: string | null | undefined): string | null {
  return address?.startsWith("file:") ? address.slice(5) || "calendar.ics" : null;
}

/** The address's host ("calendar.google.com"), or null when it can't be read. */
export function hostOf(address: string | null | undefined): string | null {
  if (!address) return null;
  try {
    return new URL(address.trim().replace(/^webcal:/i, "https:")).hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}
