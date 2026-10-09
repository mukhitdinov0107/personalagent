import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FIND_WORKOUT_SLOT } from "../src/components/assistant/prompts";
import { FIND_WORKOUT_SLOT as FROM_SIGNALS, signalActions } from "../src/components/assistant/signalActions";
import { assistantStore } from "../src/components/assistant/store";
import { Button, DemotePrimary } from "../src/components/ui/Button";
import { computeFit } from "../src/components/today/fit";
import { Dialog, type DialogProps } from "../src/components/ui/Dialog";
import { db } from "../src/lib/db";
import { fitnessSummary } from "../src/lib/fitness";

// Round 4 of the route reviews: the shared fixes behind it.

const src = (file: string) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");

test("the workout gap drafts one prompt everywhere: a chat message in the composer, never a sent plan run (§4.19)", () => {
  assert.equal(FROM_SIGNALS, FIND_WORKOUT_SLOT);
  assert.equal(FIND_WORKOUT_SLOT.mode, "chat");
  const [slot, ...rest] = signalActions("workout_gap", { go: () => undefined });
  assert.equal(rest.length, 0);
  assert.equal(slot.label, "Find a slot");
  assert.equal(slot.ask, true);

  const store = assistantStore as unknown as Record<"ensureLoaded" | "placeDraft" | "send", unknown>;
  const saved = { ensureLoaded: store.ensureLoaded, placeDraft: store.placeDraft, send: store.send };
  const drafted: string[] = [];
  let sent = 0;
  store.ensureLoaded = () => undefined;
  store.placeDraft = (text: string) => void drafted.push(text);
  store.send = () => ((sent += 1), true);
  try {
    slot.onClick();
  } finally {
    Object.assign(store, saved);
  }
  assert.deepEqual(drafted, [FIND_WORKOUT_SLOT.message]);
  assert.equal(sent, 0, "drafted, not sent");

  // The Inbox nudge and the palette take the same words; the old "keep it simple" copy is gone.
  const inbox = src("src/components/shell/InboxPanel.tsx");
  const palette = src("src/components/shell/CommandPalette.tsx");
  assert.match(inbox, /signalActions\("workout_gap"/);
  assert.match(palette, /\.\.\.FIND_WORKOUT_SLOT, id: "ask:slot", label: "Find a 45-min workout slot"/);
  for (const file of [inbox, palette]) assert.doesNotMatch(file, /keep it simple/);
  assert.doesNotMatch(src("src/components/assistant/signalActions.ts"), /mode: "plan"/);
});

test("a Dialog keeps its own primary inside a demoted region (law 3)", () => {
  // Children go in as arguments; the casts only cover the props types' required `children`.
  const demoted = (child: ReactElement) => createElement(DemotePrimary, { when: true } as ComponentProps<typeof DemotePrimary>, child);
  const plain = renderToStaticMarkup(demoted(createElement(Button, { variant: "primary" }, "Save")));
  assert.doesNotMatch(plain, /bg-primary/, "a primary in a demoted region renders as secondary");
  const form = { open: true, onClose: () => undefined, title: "Log reading", submitLabel: "Log reading", onSubmit: () => undefined } as DialogProps;
  const dialog = renderToStaticMarkup(demoted(createElement(Dialog, form, "Body")));
  assert.match(dialog, /bg-primary/, "the dialog's own primary stays primary");
  assert.match(src("src/components/ui/Popover.tsx"), /<DemotePrimary when=\{false\}>\{children\}<\/DemotePrimary>/);
});

test("/api/fitness says whether today already holds a workout, as the nudge decides it", () => {
  for (const t of ["workouts", "plans", "events", "tasks"]) db().prepare(`DELETE FROM ${t}`).run();
  const now = new Date(2026, 9, 8, 12, 0);
  db().prepare(`INSERT INTO workouts (date, kind, duration_min) VALUES ('2026-10-01', 'strength', 45)`).run();
  assert.equal(fitnessSummary(now).workoutToday, false);

  db().prepare(`INSERT INTO tasks (title, status, scheduled_for) VALUES ('Gym, upper body', 'todo', '2026-10-08')`).run();
  assert.equal(fitnessSummary(now).workoutToday, true, "an open workout task for today");
  db().prepare(`UPDATE tasks SET scheduled_for = '2026-10-09'`).run();
  assert.equal(fitnessSummary(now).workoutToday, false, "moved to tomorrow");

  db().prepare(`INSERT INTO plans (date, blocks) VALUES ('2026-10-08', ?)`).run(JSON.stringify([{ start: "17:00", end: "18:00", title: "Gym", kind: "gym" }]));
  assert.equal(fitnessSummary(now).workoutToday, true, "a gym block on today's plan");
});

test("fit: a later window that ends with the workday reads its start in the aria sentence, as the label does", () => {
  const fit = computeFit({
    now: new Date("2026-10-08T11:40"),
    title: "Task",
    estimate: 30,
    window: { start: "2026-10-08T21:46", end: "2026-10-08T22:00", minutes: 14, nextEvent: null },
    hours: { workday_start: "08:00", workday_end: "22:00" },
  })!;
  assert.match(fit.aria, /14 minutes free from 21:46 until your workday ends at 22:00\./);
  assert.doesNotMatch(fit.aria, /Free until 22:00/);
  assert.match(fit.label.text, /free from 21:46, until your workday ends at 22:00/);
});
