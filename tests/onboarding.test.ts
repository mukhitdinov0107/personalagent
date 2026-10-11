import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { executeTool, SILENT, toolDefinitions } from "../src/lib/ai/tools";
import { getIntake, intakeInstructions, needsIntake, skipIntake, startIntake, updateIntake } from "../src/lib/onboarding";
import { getProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import type { Course } from "../src/lib/types";

test("intake: a fresh system needs setup; courses alone don't count as set up", () => {
  assert.equal(getIntake().status, "new");
  assert.equal(needsIntake(), true);
  repo.insert<Course>("courses", { code: "CCT 260", name: "Web Development" });
  assert.equal(needsIntake(), true, "imported syllabi still leave goals and tasks empty");
});

test("intake: topics accumulate in order, finishing ends it, and a skip never redirects again", () => {
  startIntake();
  updateIntake(["week", "about", "nonsense"]);
  updateIntake(["about", "priorities"]);
  const s = getIntake();
  assert.equal(s.status, "active");
  assert.deepEqual(s.covered, ["about", "priorities", "week"], "canonical order, no duplicates, unknown keys dropped");
  assert.match(intakeInstructions(), /Topics left, in order: Commitments/);

  updateIntake([], true);
  assert.equal(getIntake().status, "done");
  assert.ok(getIntake().finished_at);
  assert.equal(needsIntake(), false);

  // Running it again starts over.
  startIntake();
  assert.deepEqual(getIntake().covered, []);
  assert.equal(getIntake().status, "active");
  skipIntake();
  assert.equal(needsIntake(), false);
});

test("tools: update_profile saves what it's told and rejects malformed hours", () => {
  const ok = executeTool("update_profile", { name: "Najmiddin", deep_work: "evening", session_min: 50, workday_start: "08:30" });
  assert.equal(ok.ok, true);
  assert.equal(ok.summary, "Updated your profile: name Najmiddin, workday starts 08:30, deep work in the evening, 50 min sessions");
  const p = getProfile();
  assert.equal(p.name, "Najmiddin");
  assert.equal(p.deep_work, "evening");
  assert.equal(p.session_min, 50);
  assert.equal(p.workday_start, "08:30");

  const bad = executeTool("update_profile", { workday_end: "10pm" });
  assert.equal(bad.ok, false);
  assert.match(String((bad.result as { error: string }).error), /HH:MM[\s\S]*workday_end/);
  assert.equal(getProfile().workday_end, "22:00", "unchanged");
});

test("tools: update_intake is bookkeeping, plan_prep is offered to the model", () => {
  startIntake();
  const r = executeTool("update_intake", { covered: ["energy"] });
  assert.equal(r.ok, true);
  assert.ok(getIntake().covered.includes("energy"));
  assert.ok(SILENT.has("update_intake"), "never shown or stored as a change");
  const names = toolDefinitions().map((t) => t.name);
  for (const n of ["update_profile", "update_intake", "plan_prep"]) assert.ok(names.includes(n), `${n} is defined`);
});
