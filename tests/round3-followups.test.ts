import assert from "node:assert/strict";
import { test } from "node:test";
import { spineRows } from "../src/components/today/DaySpine";

// Round 3 follow-ups: the fixes that sat between owners.

const at = (hm: string) => new Date(`2026-10-08T${hm}`);
const items = (...hms: string[]) => hms.map((hm) => ({ key: hm, start: at(hm) }));
const keys = (list: readonly { key: string }[]) => list.map((x) => x.key);

test("spine: a block planned past the workday lists after the terminator, in time order", () => {
  // 20:40, workday ends 22:00: a script block, a free window, then a gym block at 22:45.
  const r = spineRows(items("21:00", "21:45", "22:45"), at("22:00"), false);
  assert.deepEqual(keys(r.beforeEnd), ["21:00", "21:45"]);
  assert.deepEqual(keys(r.pastEnd), ["22:45"]);
  assert.equal(r.endShown, true);
  assert.equal(r.endOnPhone, true);
  // Something at the workday's end is past it.
  assert.deepEqual(keys(spineRows(items("21:00", "22:00"), at("22:00"), false).pastEnd), ["22:00"]);
});

test("spine: the terminator shows when a row past it shows, even with more under the cap", () => {
  // Two before the end, three after: the cap of 4 shows two after the terminator.
  const r = spineRows(items("18:00", "19:00", "22:15", "22:30", "23:00"), at("22:00"), false);
  assert.deepEqual(keys(r.beforeEnd), ["18:00", "19:00"]);
  assert.deepEqual(keys(r.pastEnd), ["22:15", "22:30"]);
  assert.equal(r.endShown, true);
  // Phones show three rows: 18:00, 19:00 and 22:15, so the terminator shows between them.
  assert.equal(r.endOnPhone, true);
});

test("spine: with the cap full before the end, the terminator waits for Rest of day", () => {
  const r = spineRows(items("13:00", "14:00", "15:00", "16:00", "17:00", "22:30"), at("22:00"), false);
  assert.deepEqual(keys(r.beforeEnd), ["13:00", "14:00", "15:00", "16:00"]);
  assert.deepEqual(r.pastEnd, []);
  assert.equal(r.endShown, false);
  assert.equal(r.endOnPhone, false);
  const open = spineRows(items("13:00", "14:00", "15:00", "16:00", "17:00", "22:30"), at("22:00"), true);
  assert.deepEqual(keys(open.beforeEnd), ["13:00", "14:00", "15:00", "16:00", "17:00"]);
  assert.deepEqual(keys(open.pastEnd), ["22:30"]);
  assert.equal(open.endShown, true);
});

test("spine: a light day with nothing past the end keeps the terminator last; phones hide it past their cap", () => {
  const light = spineRows(items("15:30", "17:00"), at("22:00"), false);
  assert.deepEqual(keys(light.beforeEnd), ["15:30", "17:00"]);
  assert.deepEqual(light.pastEnd, []);
  assert.equal(light.endShown, true);
  assert.equal(light.endOnPhone, true);
  const four = spineRows(items("13:00", "14:00", "15:00", "16:00"), at("22:00"), false);
  assert.equal(four.endShown, true);
  assert.equal(four.endOnPhone, false);
  // Nothing left today: the terminator alone.
  const none = spineRows([], at("22:00"), false);
  assert.equal(none.endShown, true);
  assert.equal(none.endOnPhone, true);
});
