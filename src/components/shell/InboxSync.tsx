"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { api, useData } from "@/lib/client";
import { parseUtc } from "@/lib/format";
import { showSystemNotification, useSystemNotifications } from "@/lib/systemNotifications";
import type { AppNotification } from "@/lib/types";

/** The inbox's nudges. The panel and this sync share the cache entry. */
export const NOTIFICATIONS_URL = "/api/notifications";

const SEEN_KEY = "pos:notified";

/** How often an open, visible app tells the server it is in use. */
const IN_USE_EVERY_MS = 10 * 60_000;
let lastInUse = 0;

/**
 * Tells the server someone has the app open (POST {action:'seen'}), at most every IN_USE_EVERY_MS
 * and only while this page is visible: the scheduler skips its paid morning plan and weekly review
 * when nobody has opened the app lately, and a tab left in the background doesn't count.
 */
function reportInUse() {
  if (document.visibilityState !== "visible" || Date.now() - lastInUse < IN_USE_EVERY_MS) return;
  lastInUse = Date.now();
  void api(NOTIFICATIONS_URL, "POST", { action: "seen" }).catch(() => undefined);
}

function readSeen(): Set<number> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as number[]);
  } catch {
    return new Set();
  }
}

function writeSeen(s: Set<number>) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...s].slice(-200)));
  } catch {
    // Storage blocked: a nudge may be mirrored again after a reload.
  }
}

/**
 * Headless, mounted once in the shell (§3.6). Polls /api/notifications every 60s, hidden tab
 * included, and mirrors new nudges to system notifications when this device has them on
 * (lib/systemNotifications), deduped through `pos:notified`. It never marks anything read. While
 * the page is visible it also reports that the app is in use (reportInUse).
 */
export function InboxSync() {
  const { data, reload } = useData<AppNotification[]>(NOTIFICATIONS_URL);
  const { data: prefs } = useData<{ automation: { browser_notifications: boolean } }>("/api/profile");
  const system = useSystemNotifications(prefs?.automation.browser_notifications ?? false);
  const on = system?.on === true && system.state === "granted";
  const router = useRouter();

  useEffect(() => {
    reportInUse();
    const id = setInterval(() => {
      void reload();
      reportInUse();
    }, 60_000);
    document.addEventListener("visibilitychange", reportInUse);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", reportInUse);
    };
  }, [reload]);

  // System notifications for nudges this browser hasn't shown yet.
  useEffect(() => {
    if (!Array.isArray(data) || !on) return;
    const seen = readSeen();
    const fresh = data.filter((n) => !n.read_at && !seen.has(n.id) && Date.now() - parseUtc(n.created_at).getTime() < 15 * 60_000);
    // Recorded before anything is shown: whatever showing does, a nudge is offered once.
    for (const n of data) seen.add(n.id);
    writeSeen(seen);
    for (const n of fresh)
      void showSystemNotification({ title: n.title, body: n.body, tag: `pos-${n.id}`, url: n.url }, () => {
        window.focus();
        if (n.url) router.push(n.url);
      });
  }, [data, on, router]);

  return null;
}

