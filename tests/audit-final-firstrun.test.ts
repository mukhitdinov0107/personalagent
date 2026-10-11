import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { signals } from "../src/app/_components/WorthALook";
import { ProfileHours } from "../src/app/welcome/_components/WelcomeView";
import { executeTool } from "../src/lib/ai/tools";
import { db } from "../src/lib/db";
import { getIntake, INTAKE_TOPICS, intakeInstructions, startIntake, topicsOnFile, updateIntake } from "../src/lib/onboarding";
import { DEFAULT_PROFILE, getProfile, saveProfile } from "../src/lib/profile";
import * as repo from "../src/lib/repo";
import { buildSnapshot } from "../src/lib/snapshot";
import type { Course, Goal, Memory, Project } from "../src/lib/types";

// Final re-verification, Oct 2026, area firstrun. updateIntake refused finished on the interview's
// opening turn but still took whatever topics the model claimed, so a model finishing on turn 1 of a
// fresh setup left it active at 7 of 7 with nothing asked: "wrap up now" next turn, "Setup isn't
// finished. 7 of 7 topics covered." on Today, and the default hours shown as facts (firstrun-12
// again). A first run's opening turn now covers only what was on file when the interview started.

const ALL = INTAKE_TOPICS.map((t) => t.key);
const TABLES = ["tasks", "assessments", "courses", "goals", "projects", "memories", "chat_messages", "activity", "settings"];
function wipe() {
  for (const t of TABLES) db().prepare(`DELETE FROM ${t}`).run();
}
const OPENING = "Start the setup interview.";
const worthALook = () => {
  const now = new Date(2026, 9, 10, 15, 0);
  return signals(buildSnapshot(now), now, { content: new Set(), grades: new Set(), lead: false }, () => {}, false).find((s) => s.kind === "setup");
};
const hours = (covered: readonly string[]) =>
  renderToStaticMarkup(createElement(ProfileHours, { profile: getProfile(), defaults: DEFAULT_PROFILE, covered }))
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

test("final firstrun: a fresh setup's opening turn that claims every topic and finishes covers nothing (the verifier's repro)", () => {
  wipe();
  assert.deepEqual(startIntake().on_file, [], "nothing on file: the profile is the defaults");
  repo.addChatMessage("user", OPENING);

  const r = executeTool("update_intake", { covered: ALL, finished: true });
  assert.equal(r.ok, true);
  const res = r.result as ReturnType<typeof updateIntake>;
  assert.equal(res.status, "active");
  assert.deepEqual(res.covered, []);
  assert.match(res.note ?? "", /Not marked covered: About you, .*How to push you\. Nothing on file answered them before setup/);
  assert.match(res.note ?? "", /Not finished: the interview has only just started\. Ask your first question\./);
  assert.deepEqual(getIntake().covered, []);

  // Every surface reads the same honest state: nothing covered, everything left to ask.
  const text = intakeInstructions();
  assert.doesNotMatch(text, /none: wrap up now/);
  assert.match(text, /Topics covered: none yet\./);
  assert.match(text, /Topics left, in order: About you .*How to push you/);
  assert.match(text, /On file before setup: nothing\. Working hours and focus still at the defaults were never set, so they answer nothing\./);
  assert.equal(worthALook()?.detail, `0 of ${INTAKE_TOPICS.length} topics covered.`);
  const profile = hours(getIntake().covered);
  assert.match(profile, /Defaults until it asks: works 09:00–22:00, deep work in the morning, 60 min sessions\./);
  assert.doesNotMatch(profile, /Works 09:00/);

  // Once they answer, topics count and the interview can finish, as before.
  repo.addChatMessage("user", "I'm Najm, a second-year CCT student. I work 10 to 6.");
  assert.deepEqual(updateIntake(["about", "week"]).covered, ["about", "week"]);
  assert.equal(updateIntake(ALL, true).status, "done");
});

test("final firstrun: on a first run the opening turn keeps what the record answers and refuses the rest", () => {
  wipe();
  saveProfile({ name: "Najm", about: "You study CCT at UTM.", workday_start: "10:00" });
  repo.insert<Goal>("goals", { title: "Keep an A- average", area: "education", priority: 1 });
  repo.insert<Memory>("memories", { type: "behavior_pattern", content: "Loses evenings to YouTube", importance: 0.7 });
  // A course's preference is a syllabus fact, not how they want to be pushed.
  const course = repo.insert<Course>("courses", { code: "CCT211", name: "CCT211" });
  repo.insert<Memory>("memories", { type: "preference", content: "Prof prefers PDFs", importance: 0.5, course_id: course.id });
  assert.deepEqual(topicsOnFile(), ["about", "priorities", "commitments", "week", "pitfalls"]);

  startIntake();
  repo.addChatMessage("user", OPENING);
  const r = updateIntake(ALL, true);
  assert.equal(r.status, "active");
  assert.deepEqual(r.covered, ["about", "priorities", "commitments", "week", "pitfalls"]);
  assert.match(r.note ?? "", /Not marked covered: Focus and energy, How to push you\. Nothing on file answered them/);
  assert.match(intakeInstructions(), /On file before setup: About you, What matters most, Commitments, Your week, Where you get stuck\./);
  assert.match(intakeInstructions(), /Topics left, in order: Focus and energy .*; How to push you/);
});

test("final firstrun: what the opening turn files itself is not on file: the person hasn't said it", () => {
  wipe();
  startIntake();
  repo.addChatMessage("user", OPENING);
  // A model that invents answers on the opening turn still can't count them.
  executeTool("update_profile", { workday_start: "08:00", workday_end: "18:00", deep_work: "evening" });
  executeTool("create_goal", { title: "Ship ZamonPrep", area: "business", priority: 1 });
  repo.insert<Project>("projects", { name: "ZamonPrep", kind: "startup" });
  const r = updateIntake(["priorities", "commitments", "week", "energy"]);
  assert.deepEqual(r.covered, []);
  assert.deepEqual(getIntake().on_file, [], "the record as it was when setup started");
  assert.match(intakeInstructions(), /On file before setup: nothing\./);

  // From their first answer on, the model's judgement stands.
  repo.addChatMessage("user", "Yes, 8 to 6, evenings for deep work, and ZamonPrep is the priority.");
  assert.deepEqual(updateIntake(["priorities", "commitments", "week", "energy"]).covered, ["priorities", "commitments", "week", "energy"]);
});

test("final firstrun: with every topic on file, the opening turn covers all seven but asks them to confirm before finishing", () => {
  wipe();
  saveProfile({ name: "Najm", about: "You study CCT at UTM.", workday_end: "20:00", session_min: 45 });
  repo.insert<Goal>("goals", { title: "Keep an A- average", area: "education", priority: 1 });
  repo.insert<Memory>("memories", { type: "commitment", content: "TA shifts on Tuesdays", importance: 0.8 });
  repo.insert<Memory>("memories", { type: "behavior_pattern", content: "Starts late on Mondays", importance: 0.7 });
  repo.insert<Memory>("memories", { type: "preference", content: "Push bluntly, once a day", importance: 0.9 });
  assert.deepEqual(topicsOnFile(), ALL);

  startIntake();
  repo.addChatMessage("user", OPENING);
  const r = updateIntake(ALL, true);
  assert.equal(r.status, "active", "the turn that starts it never finishes it");
  assert.deepEqual(r.covered, ALL);
  assert.equal(r.note, "Not finished: they haven't said anything yet. Ask whether your summary of what's on file is right, and finish once they answer.");

  repo.addChatMessage("user", "That's right.");
  assert.equal(updateIntake([], true).status, "done");
});

test("final firstrun: an interview started before on_file existed falls back to the record as it is, and a re-run still covers nothing on its opening turn", () => {
  wipe();
  repo.insert<Course>("courses", { code: "CCT211", name: "CCT211" });
  repo.setSetting("intake", JSON.stringify({ status: "active", covered: [], started_at: new Date().toISOString(), finished_at: null, rerun: false }));
  repo.addChatMessage("user", OPENING);
  assert.deepEqual(updateIntake(["commitments", "week"]).covered, ["commitments"]);
  assert.equal(getIntake().on_file, undefined, "nothing invented for the old state");

  // A re-run: everything on file, yet its opening turn covers nothing (firstrun-6).
  repo.addChatMessage("user", "Done for now.");
  updateIntake(ALL, true);
  assert.equal(getIntake().status, "done");
  db().prepare(`DELETE FROM chat_messages`).run();
  const again = startIntake();
  assert.equal(again.rerun, true);
  assert.deepEqual(again.on_file, ["commitments"]);
  repo.addChatMessage("user", OPENING);
  const r = updateIntake(ALL, true);
  assert.deepEqual(r.covered, []);
  assert.match(r.note ?? "", /^Not marked covered: on a re-run/);
  assert.doesNotMatch(intakeInstructions(), /On file before setup/, "a re-run restates the record instead");
});
