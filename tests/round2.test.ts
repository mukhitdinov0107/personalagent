import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { approvalAction, inputRows } from "../src/components/assistant/humanize";
import { db } from "../src/lib/db";
import { fitnessSummary } from "../src/lib/fitness";
import { PRIORITY_WORDS } from "../src/lib/format";
import { weeklyStats } from "../src/lib/snapshot";
import { PHONE_QUERY } from "../src/lib/usePhone";

// Round 2 of the release panel: the shared fixes behind it.

test("approvals name priorities in the pickers' words: Normal and Someday, never Medium or Lowest", () => {
  assert.deepEqual(PRIORITY_WORDS.slice(1), ["Critical", "High", "Normal", "Low", "Someday"]);
  const line = (p: number) => approvalAction("update_goal", `Update goal "Graduate successfully": priority to ${p}`, { id: 4, priority: p });
  assert.equal(line(3), "Change priority of “Graduate successfully” to Normal");
  assert.equal(line(5), "Change priority of “Graduate successfully” to Someday");
  assert.equal(line(1), "Change priority of “Graduate successfully” to Critical");
  const rows = inputRows({ id: 4, priority: 3, target_date: "2026-12-01", current_focus: "Ship the MVP" }, new Date(2026, 9, 8));
  assert.deepEqual(
    rows.map((r) => r.label),
    ["Priority", "Target", "Focus"],
    "the Inspector's property labels",
  );
  assert.equal(rows[0].value, "Normal");
  assert.ok(!JSON.stringify(rows).match(/Medium|Lowest/));
});

test("the phone layout: max-md: and md: in globals.css are PHONE_QUERY and its exact complement", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../src/app/globals.css"), "utf8");
  const variant = (name: string) => new RegExp(`@custom-variant ${name} \\{\\s*@media ([^{]+?) \\{ @slot; \\}`).exec(css)?.[1];
  assert.equal(variant("max-md"), PHONE_QUERY);
  const [narrow, sideways] = PHONE_QUERY.split(", ");
  assert.equal(narrow, "(width < 48rem)");
  assert.equal(variant("md"), `(width >= 48rem) and (not (${sideways}))`);
  assert.match(sideways, /pointer: coarse/);
});

test("Today's Last 7 days is rolling, as its label says: a workout 6 days back counts, 7 does not", () => {
  for (const t of ["activity", "workouts"]) db().prepare(`DELETE FROM ${t}`).run();
  const now = new Date(2026, 9, 8, 12, 0); // Thursday
  const workout = (date: string) =>
    db().prepare(`INSERT INTO workouts (date, kind, duration_min) VALUES (?, 'strength', 45)`).run(date);
  workout("2026-10-01"); // 7 days back: out
  workout("2026-10-02"); // last Friday: in the last 7 days, not in Fitness's Monday-to-Sunday week
  workout("2026-10-07");
  const fit = fitnessSummary(now);
  assert.equal(fit.workoutsThisWeek, 2);
  assert.equal(fit.minutesThisWeek, 90);
  const ago = (days: number) => `datetime('now', '-${days} days')`;
  db().exec(`INSERT INTO activity (kind, summary, created_at) VALUES ('task_completed', 'x', ${ago(6)}), ('task_completed', 'x', ${ago(8)})`);
  const stats = weeklyStats(7);
  assert.equal(stats.days, 7);
  assert.equal(stats.completed, 1);
});

// ---------- System notifications, per device, never throwing ----------

type Stub = { coarse: boolean; ctor: "ok" | "illegal"; permission: NotificationPermission };

function stubBrowser(s: Stub) {
  const store = new Map<string, string>();
  const shown: string[] = [];
  const g = globalThis as Record<string, unknown>;
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  g.window = {
    matchMedia: (q: string) => ({ matches: q.includes("coarse") ? s.coarse : false }),
    addEventListener() {},
    removeEventListener() {},
  };
  class FakeNotification {
    static permission = s.permission;
    static requestPermission = async () => FakeNotification.permission;
    onclick: (() => void) | null = null;
    constructor(title: string) {
      if (s.ctor === "illegal")
        throw new TypeError("Failed to construct 'Notification': Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.");
      shown.push(title);
    }
  }
  g.Notification = FakeNotification;
  return { store, shown };
}

test("system notifications: Android's illegal constructor marks the device unsupported instead of throwing", async () => {
  const lib = await import("../src/lib/systemNotifications");
  const { store, shown } = stubBrowser({ coarse: true, ctor: "illegal", permission: "granted" });
  assert.equal(lib.systemNotificationState(), "granted");
  assert.equal(await lib.setSystemNotifications(true), "on");
  assert.equal(lib.systemNotificationsOn(false), true);
  const ok = await lib.showSystemNotification({ title: "Exam in 2 days", body: "No prep yet", tag: "pos-1" });
  assert.equal(ok, false);
  assert.equal(shown.length, 0);
  assert.equal(store.get("pos:notify:unsupported"), "1");
  assert.equal(lib.systemNotificationState(), "unsupported");
  assert.equal(lib.systemNotificationsOn(true), false, "stops trying");
  assert.equal(await lib.setSystemNotifications(true), "unsupported");
});

test("system notifications: chosen per device; a profile-wide on carries over to a mouse computer only", async () => {
  const lib = await import("../src/lib/systemNotifications");
  stubBrowser({ coarse: true, ctor: "ok", permission: "granted" });
  assert.equal(lib.systemNotificationsOn(true), false, "turning them on at a desk doesn't arm a phone");
  assert.equal(await lib.setSystemNotifications(true), "on");
  assert.equal(lib.systemNotificationsOn(false), true, "the phone's own choice wins");

  const desk = stubBrowser({ coarse: false, ctor: "ok", permission: "granted" });
  assert.equal(lib.systemNotificationsOn(true), true);
  let clicked = false;
  assert.equal(await lib.showSystemNotification({ title: "Free window", url: "/" }, () => (clicked = true)), true);
  assert.deepEqual(desk.shown, ["Free window"]);
  assert.equal(clicked, false);
  assert.equal(await lib.setSystemNotifications(false), "off");
  assert.equal(lib.systemNotificationsOn(true), false, "the device's off beats the profile");

  stubBrowser({ coarse: false, ctor: "ok", permission: "default" });
  (globalThis as { Notification: { requestPermission: () => Promise<string> } }).Notification.requestPermission = async () => "denied";
  assert.equal(await lib.setSystemNotifications(true), "denied");
  assert.equal(lib.systemNotificationsOn(false), false);
});
