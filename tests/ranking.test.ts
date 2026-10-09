import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/lib/db";
import { getDayState, rankingInputs, saveDayState, saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { buildSnapshot } from "../src/lib/snapshot";

// Ranking follows the calendar unless free time was set by hand; a manual value expires at the next event.
const at = (hhmm: string) => new Date(`2026-10-08T${hhmm}`);
const date = "2026-10-08";

test("day state: manual free time expires at the next event, then ranking uses the calendar", () => {
  db().prepare(`DELETE FROM events`).run();
  saveProfile({ workday_start: "09:00", workday_end: "22:00" });
  repo.insert("events", { title: "CSC 263 lecture", start_at: `${date}T14:00`, end_at: `${date}T15:00`, kind: "class" });

  saveDayState({ date, energy: null, available_min: 60 }, at("11:00"));
  assert.deepEqual(getDayState(date, at("11:30")), { date, energy: null, available_min: 60, available_until: `${date}T14:00` });
  assert.equal(rankingInputs(at("11:30")).availableMin, 60, "set by them");

  saveDayState({ ...getDayState(date, at("12:00")), energy: "low" }, at("12:00"));
  assert.equal(getDayState(date, at("12:00")).available_until, `${date}T14:00`, "changing energy keeps the expiry");

  assert.deepEqual(getDayState(date, at("14:00")), { date, energy: "low", available_min: null, available_until: null }, "ignored once it passes");
  const after = rankingInputs(at("14:30"));
  assert.deepEqual([after.availableMin, after.freeWindow?.start, after.freeWindow?.end], [420, `${date}T15:00`, `${date}T22:00`]);

  saveDayState({ date, energy: null, available_min: null }, at("16:00"));
  assert.equal(rankingInputs(at("16:00")).availableMin, 360, "the calendar's free window by default");
});

test("snapshot: carries the free window and the minutes ranking used", () => {
  const s = buildSnapshot(at("13:00"));
  assert.deepEqual([s.freeWindow?.minutes, s.freeWindow?.nextEvent?.title, s.availableMin], [60, "CSC 263 lecture", 60]);
});
