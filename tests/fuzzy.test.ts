import assert from "node:assert/strict";
import { test } from "node:test";
import { fuzzyScore, fuzzySearch } from "../src/lib/fuzzy";

// Synonyms stand in for the typed word: scored on its scale, a little lower, never by their own
// length. The general matcher cases live in format.test.ts.

/** The palette's rows for a query, best first (labels only; no keywords, no recency). */
const rank = (labels: string[], query: string) => fuzzySearch(labels, query, { text: (l) => l }).map((r) => r.item);

test("fuzzy: a literal word start outranks a synonym", () => {
  // A task title against the palette commands its query word is a synonym of.
  assert.deepEqual(rank(["Log workout", "Plan my training week", "Gym — upper body"], "gym")[0], "Gym — upper body");
  assert.deepEqual(rank(["Log meals", "Food diary for CSC"], "food"), ["Food diary for CSC", "Log meals"]);
  assert.deepEqual(rank(["Not today", "Later: read paper"], "later"), ["Later: read paper", "Not today"]);
  assert.deepEqual(rank(["Weigh-in", "Weight training plan"], "weight"), ["Weight training plan", "Weigh-in"]);
  assert.deepEqual(rank(["Add memory", "Remember to email TA"], "remember"), ["Remember to email TA", "Add memory"]);
  assert.deepEqual(rank(["Calendar", "Events planning doc"], "events"), ["Events planning doc", "Calendar"]);

  // Mid-title word starts beat a synonym too, not only a title that starts with the query.
  assert.ok(fuzzyScore("gym", "Leg day at the gym")! > fuzzyScore("gym", "Log workout")!);
  assert.ok(fuzzyScore("training", "Plan my training week")! > fuzzyScore("training", "Log workout")!);
});

test("fuzzy: synonyms still stand in, scored as the typed word", () => {
  assert.ok(fuzzyScore("complete", "Done") !== null, "complete finds Done");
  assert.ok(fuzzyScore("gym", "Log workout") !== null, "gym finds Log workout");
  assert.ok(fuzzyScore("food", "Log meals") !== null);
  assert.ok(fuzzyScore("timer", "Start focus") !== null);
  assert.deepEqual(rank(["Done", "Complete", "Delete"], "complete"), ["Complete", "Done"]);

  // A long synonym is worth no more than a perfect match of the short word typed: an exact synonym
  // lands at the same score whatever its length, below the word's own literal match.
  const viaShort = fuzzyScore("defer", "Not today")!;
  const literal = fuzzyScore("defer", "Defer")!;
  assert.ok(viaShort < literal);
  assert.ok(fuzzyScore("gym", "Log workout")! < fuzzyScore("gym", "Gym")!);
  assert.ok(Math.abs(fuzzyScore("exercise", "Log workout")! - fuzzyScore("exercise", "Gym")!) < 1, "same stand-in score for a long and a short synonym");
});

