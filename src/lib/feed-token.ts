import { randomBytes, timingSafeEqual } from "node:crypto";
import { exportFeed } from "./calendar";
import { getSetting, setSetting } from "./repo";

/*
 * The calendar export's private address, /api/calendar/feed/<token> (README, "Security"). In LAN
 * mode every other path needs the unlock cookie, which a calendar app on a phone never has, so
 * lib/guard lets this one shape of path through and the route checks the token here. Anyone with
 * the address can read the feed, so the token is 256 random bits, compared in constant time, and a
 * new one stops the old address at once. The plain /api/calendar/feed keeps working on this computer.
 */

const KEY = "calendar_feed_token";
/** The address a new one replaced, kept only so its Undo can bring it back. */
const PREVIOUS = "calendar_feed_token_previous";

/** 32 random bytes as base64url: 43 characters, the shape lib/guard's FEED_PATH lets through. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const make = () => randomBytes(32).toString("base64url");

/** The feed's private path, "/api/calendar/feed/<token>"; the token is made the first time it's asked for. */
export function feedPath(): string {
  let token = getSetting(KEY);
  if (!token || !TOKEN.test(token)) {
    token = make();
    setSetting(KEY, token);
  }
  return `/api/calendar/feed/${token}`;
}

/** A new private path: the old one stops working (its Undo is restoreFeedPath). */
export function newFeedPath(): string {
  const old = getSetting(KEY);
  if (old && TOKEN.test(old)) setSetting(PREVIOUS, old);
  setSetting(KEY, make());
  return feedPath();
}

/** Undo of newFeedPath: the address it replaced works again. Null when there is none to bring back. */
export function restoreFeedPath(): string | null {
  const old = getSetting(PREVIOUS);
  if (!old || !TOKEN.test(old)) return null;
  setSetting(KEY, old);
  setSetting(PREVIOUS, "");
  return feedPath();
}

/** Is `given` the feed's current token? Compared in constant time. */
export function isFeedToken(given: string): boolean {
  const token = getSetting(KEY);
  if (!token || !TOKEN.test(token) || !TOKEN.test(given)) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(token));
}

/** The export feed as a calendar app reads it (lib/calendar exportFeed). */
export function feedResponse(): Response {
  return new Response(exportFeed(), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="personal-os.ics"', "Cache-Control": "no-store" },
  });
}
