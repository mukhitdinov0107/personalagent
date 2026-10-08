"use client";

import { useSyncExternalStore } from "react";

/*
 * System notifications (the OS banner for a new Inbox item, §3.6), chosen per device: a Mac that
 * shows them says nothing about a phone. Showing one never throws. Chrome on Android exposes
 * `Notification` and grants permission, but its constructor throws ("Illegal constructor"; only a
 * service worker registration may show one); the first refusal marks this device unsupported, so
 * nothing tries again and Settings can say "Not supported in this browser."
 */

const CHOICE_KEY = "pos:notify:system";
const UNSUPPORTED_KEY = "pos:notify:unsupported";

export type SystemNotificationState = NotificationPermission | "unsupported";

/** Choices and refusals when storage is blocked; they hold for this page. */
const memory: { choice?: "on" | "off"; unsupported?: boolean } = {};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** This device's own choice, or null when it never made one. */
function choice(): boolean | null {
  const v = memory.choice ?? read(CHOICE_KEY);
  return v === "on" ? true : v === "off" ? false : null;
}

/** "unsupported", or the browser's permission for this site. */
export function systemNotificationState(): SystemNotificationState {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  if (memory.unsupported || read(UNSUPPORTED_KEY) === "1") return "unsupported";
  return Notification.permission;
}

/**
 * On for this device: its own choice. With none yet, the old profile-wide setting carries over on
 * a computer with a mouse, never on a touch device, so turning them on at a desk doesn't arm a phone.
 */
export function systemNotificationsOn(profileDefault: boolean): boolean {
  if (systemNotificationState() === "unsupported") return false;
  const own = choice();
  if (own !== null) return own;
  return profileDefault && !window.matchMedia("(pointer: coarse)").matches;
}

function markUnsupported() {
  if (!write(UNSUPPORTED_KEY, "1")) memory.unsupported = true;
  emit();
}

/**
 * Turns them on or off for this device. On asks the browser for permission first and stays off
 * unless it is granted; the result says which.
 */
export async function setSystemNotifications(on: boolean): Promise<"on" | "off" | "denied" | "unsupported"> {
  if (!on) {
    if (!write(CHOICE_KEY, "off")) memory.choice = "off";
    emit();
    return "off";
  }
  if (systemNotificationState() === "unsupported") return "unsupported";
  let permission = Notification.permission;
  if (permission !== "granted") {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = "denied";
    }
  }
  if (permission !== "granted") {
    emit();
    return "denied";
  }
  if (!write(CHOICE_KEY, "on")) memory.choice = "on";
  emit();
  return "on";
}

/**
 * Shows one notification and resolves true when it did. Never throws. Goes through an active
 * service worker registration when there is one (the only way Chrome on Android allows), else the
 * Notification constructor; a constructor the browser refuses marks this device unsupported.
 */
export async function showSystemNotification(
  n: { title: string; body?: string | null; tag?: string; url?: string | null },
  onClick?: () => void,
): Promise<boolean> {
  if (systemNotificationState() !== "granted") return false;
  const options: NotificationOptions = { body: n.body ?? undefined, tag: n.tag, data: { url: n.url ?? null } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.active && typeof reg.showNotification === "function") {
      await reg.showNotification(n.title, options);
      return true;
    }
  } catch {
    // No usable registration: try the constructor.
  }
  try {
    const os = new Notification(n.title, options);
    if (onClick) os.onclick = onClick;
    return true;
  } catch (e) {
    if (e instanceof TypeError) markUnsupported();
    return false;
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === CHOICE_KEY || e.key === UNSUPPORTED_KEY) l();
  };
  // Permission can change in the site settings while the page is open; re-read on return.
  const onFocus = () => l();
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", onFocus);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", onFocus);
  };
}

/**
 * The device's setting, live: `on` (systemNotificationsOn) and `state` (systemNotificationState).
 * Null while prerendering. Pass the profile's automation.browser_notifications as the carry-over.
 */
export function useSystemNotifications(profileDefault = false): { on: boolean; state: SystemNotificationState } | null {
  const snap = useSyncExternalStore(
    subscribe,
    () => `${systemNotificationsOn(profileDefault) ? 1 : 0}:${systemNotificationState()}`,
    () => null,
  );
  if (!snap) return null;
  const [on, state] = snap.split(":") as ["0" | "1", SystemNotificationState];
  return { on: on === "1", state };
}

