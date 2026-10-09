import assert from "node:assert/strict";
import { test } from "node:test";
import { buildStarters } from "../src/components/assistant/Starters";
import { railTimer } from "../src/components/shell/FocusPlayer";
import { quoted } from "../src/components/ui/utils";

// Pure helpers that live beside their components. Thursday Oct 8 2026, 12:00 local.
const now = new Date(2026, 9, 8, 12, 0);
const NB = "\u00a0"; // format.ts joins a number and its unit with a non-breaking space

test("starters: most pressing first, each task once, at most four (§5.11)", () => {
  const starters = buildStarters(
    {
      deadlines: [
        { kind: "task", id: 1, title: "Email TA", due: "2026-10-07", context: null },
        { kind: "assessment", id: 2, title: "Assignment: PS2", due: "2026-10-10", context: "CSC 263" },
        { kind: "task", id: 3, title: "Draft essay", due: "2026-10-12", context: null },
        { kind: "task", id: 4, title: "Read ch 5", due: "2026-10-14", context: null },
        { kind: "task", id: 5, title: "Quiz prep", due: "2026-10-15", context: null },
      ],
      avoided: [{ id: 3, title: "Draft essay", reschedule_count: 4 }],
      freeWindow: { start: "2026-10-08T11:30", end: "2026-10-08T13:00", minutes: 90, nextEvent: { title: "CSC 263 lecture" } },
      next: { id: 3, title: "Draft essay" },
    },
    now,
  );
  // A past deadline is skipped; "Draft essay" shows once (as deferred), not again as next or as a deadline.
  assert.deepEqual(
    starters.map((s) => s.id),
    ["deadline-assessment-2", "deferred-3", "free", "deadline-task-4"],
  );
  const [deadline, deferred, free] = starters;
  assert.equal(deadline.label, "“PS2” is due in 2 days");
  assert.equal(deadline.prompt, "Plan the first session for “PS2” (CSC 263), due in 2 days.");
  assert.equal(deferred.label, "You've deferred “Draft essay” 4 times");
  assert.deepEqual(deferred.parts, { before: "You've deferred “", name: "Draft essay", after: "” 4 times" });
  // The window already open counts from now, not from its start.
  assert.equal(free.label, `1${NB}h until CSC 263 lecture at 13:00`);
  // Only the name truncates: the runs always join back into the label.
  for (const s of starters) assert.equal(`${s.parts.before ?? ""}${s.parts.name ?? ""}${s.parts.after ?? ""}`, s.label);
});

test("starters: short windows are skipped, later windows say when they open", () => {
  assert.deepEqual(
    buildStarters({ freeWindow: { start: "2026-10-08T14:00", end: "2026-10-08T14:08", minutes: 8, nextEvent: null } }, now),
    [],
  );
  const [later] = buildStarters({ freeWindow: { start: "2026-10-08T14:00", end: "2026-10-08T16:00", minutes: 120, nextEvent: null } }, now);
  assert.equal(later.label, `2${NB}h free from 14:00`);
  assert.equal(later.prompt, `I have 2${NB}h free from 14:00. What should I do with it?`);
  const [next] = buildStarters({ next: { id: 9, title: "Gym" } }, now);
  assert.equal(next.label, "“Gym” is up next");
});

test("quoted: curly quotes, and quotes inside a name nest as single ones (§6)", () => {
  assert.equal(quoted("Email TA"), "“Email TA”");
  assert.equal(quoted("“Email Prof. Lee…” is due tomorrow"), "“‘Email Prof. Lee…’ is due tomorrow”");
  assert.equal(quoted('Read "SICP" ch 1'), "“Read ‘SICP’ ch 1”");
  // An unpaired straight quote is an inch mark, and an apostrophe stays one.
  assert.equal(quoted('5" screen'), "“5\" screen”");
  assert.equal(quoted("It’s fine"), "“It’s fine”");
});

test("focus rail timer: minutes, then hours and minutes; never 0 (§3.7)", () => {
  assert.equal(railTimer(null), "--");
  assert.equal(railTimer(1000), "1m");
  assert.equal(railTimer(32 * 60_000 + 38_000), "32m");
  assert.equal(railTimer(59 * 60_000 + 59_000), "59m");
  assert.equal(railTimer(65 * 60_000), "1:05");
  assert.equal(railTimer(2 * 3_600_000 + 10 * 60_000), "2:10");
});

test("chart scales: a zero-based scale always spans its data (§4.17)", async () => {
  const { niceScale } = await import("../src/components/charts/scale");
  assert.deepEqual(niceScale(0, 7, 3, { zero: true, integer: true }).ticks, [0, 5, 10]);
  assert.deepEqual(niceScale(0, 7, 5, { zero: true, integer: true }).ticks, [0, 2, 4, 6, 8]);
  for (const max of [3, 7, 11, 23, 47, 99]) {
    const { ticks, domain } = niceScale(0, max, 3, { zero: true });
    assert.ok(ticks[ticks.length - 1] >= max && domain[1] >= max, `top tick ${ticks.at(-1)} for ${max}`);
  }
});
