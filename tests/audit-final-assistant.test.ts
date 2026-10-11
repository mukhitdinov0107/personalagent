import "./setup";
import "./next-als";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { inputRows } from "../src/components/assistant/humanize";
import { PropertyRow, type PropertyRowProps } from "../src/components/ui/PropertyRow";
import { buildContext } from "../src/lib/ai/context";
import { executeToolAsync } from "../src/lib/ai/tools";
import { db } from "../src/lib/db";
import * as repo from "../src/lib/repo";
import type { Task } from "../src/lib/types";

// Final re-verification (audit Oct 10), area "assistant": an approved change that fails as it runs
// reads "Failed", never "Approved" (live and after a reload); approval Details that wrap and fit
// their label column; and Today's today-rail gate, which a pushed panel no longer fails.

process.env.ANTHROPIC_API_KEY ??= "test-key";

const ROOT = path.resolve(__dirname, "..");
const decidePOST = async (req: Request, ctx: { params: Promise<{ id: string }> }) => (await import("../src/app/api/pending/[id]/route")).POST(req, ctx);
const pendingGET = async (req: Request) => (await import("../src/app/api/pending/route")).GET(req);

/** Route handlers that call connection() run inside a request's work store. */
async function inRequest<T>(fn: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  return workAsyncStorage.run({ forceStatic: true, route: "/test" } as never, fn);
}

const decide = (id: number, body: unknown) =>
  decidePOST(new Request(`http://127.0.0.1:3100/api/pending/${id}`, { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: String(id) }),
  });

const statuses = async (ids: number[]) =>
  (await (await inRequest(() => pendingGET(new Request(`http://127.0.0.1:3100/api/pending?ids=${ids.join(",")}`)))).json()) as { id: number; status: string }[];

const queueDelete = async (task: Task) => (await executeToolAsync("delete_task", { id: `t${task.id}` })).pending_id!;

// ---------- Regression 1: a failed approval is stored and read as failed ----------

test("an approved delete whose task is already gone is stored as failed, and its receipt reads Failed after a reload", async () => {
  const gone = repo.createTask({ title: "List 5 potential ZamonPrep customers" }) as Task;
  const fine = repo.createTask({ title: "Old reading notes" }) as Task;
  const [failing, ok] = [await queueDelete(gone), await queueDelete(fine)];
  // The flow7 repro: the task is deleted by hand before the person approves.
  db().prepare(`DELETE FROM tasks WHERE id = ?`).run(gone.id);

  const res = await decide(failing, { approve: true });
  assert.equal(res.status, 200);
  const outcome = (await res.json()) as { ok: boolean; result: { error?: string }; undoable?: boolean };
  assert.equal(outcome.result.error, "task not found");
  assert.equal(outcome.undoable, undefined, "nothing was taken, so there is nothing to undo");
  await decide(ok, { approve: true });

  assert.equal(repo.getPendingAction(failing)!.status, "failed");
  assert.equal(repo.getPendingAction(ok)!.status, "approved", "one that ran stays approved");
  assert.deepEqual(
    (await statuses([failing, ok])).map((s) => s.status),
    ["failed", "approved"],
  );
  // It can't be decided again, and Undo has nothing to put back.
  assert.equal((await decide(failing, { approve: true })).status, 404);
  assert.equal((await decide(failing, { undo: true })).status, 409);
  // The context still says it didn't happen (wave 2's action_failed).
  const line = buildContext("hi").split("\n").find((l) => l.includes("List 5 potential ZamonPrep customers")) ?? "";
  assert.match(line, /approved, but it failed when it ran, so it did not happen$/);

  // After a reload the thread reads the stored status: Failed, not Approved.
  const { AssistantStore } = await import("../src/components/assistant/store");
  const store = new AssistantStore({ history: async () => [], afterRun: () => {}, livePending: true });
  const live = await statuses([failing, ok]);
  assert.equal(store.pendingStateOf(failing, live), "failed");
  assert.equal(store.pendingStateOf(ok, live), "approved");
});

test("ApprovalRow marks an approval that failed as it ran as failed, not approved", async () => {
  const { decidedOutcome } = await import("../src/components/assistant/ApprovalRow");
  // What POST /api/pending/:id returns when the tool fails (ok false), or returns { error } (ok true).
  assert.equal(decidedOutcome(true, { tool: "delete_task", ok: false, result: { error: "task not found" } }), "failed");
  assert.equal(decidedOutcome(true, { tool: "delete_task", ok: true, result: { error: "task not found" } }), "failed");
  assert.equal(decidedOutcome(true, { tool: "delete_task", ok: true, result: { ok: true }, undoable: true }), "approved");
  assert.equal(decidedOutcome(false, { ok: true, rejected: true }), "kept");
});

test("a failed approval's receipt reads Failed with the failure icon, live", async () => {
  const { AssistantProvider, AssistantStore } = await import("../src/components/assistant/store");
  const { AgentRun } = await import("../src/components/assistant/AgentRun");
  const { toReceipt } = await import("../src/components/assistant/humanize");
  const store = new AssistantStore({ history: async () => [], afterRun: () => {} });
  const receipts = [
    toReceipt({ tool: "delete_task", ok: true, summary: 'Awaiting confirmation: Delete task "List 5 potential ZamonPrep customers"', pending_id: 41 }),
    toReceipt({ tool: "delete_task", ok: true, summary: 'Awaiting confirmation: Delete task "Old reading notes"', pending_id: 42 }),
  ];
  const run = {
    id: "r1",
    origin: "chat" as const,
    label: "Clean up",
    message: "Clean up",
    sent: "Clean up",
    mode: "chat",
    context: null,
    status: "done" as const,
    startedAt: Date.now(),
    endedAt: Date.now(),
    trace: [],
    answer: "Queued two deletes.",
    receipts,
    error: null,
    fromHistory: false,
  };
  // What ApprovalRow records once the decision lands.
  store.markResolved(41, "failed");
  store.markResolved(42, "approved");
  const provider = { store, offline: false } as Parameters<typeof AssistantProvider>[0];
  const html = renderToStaticMarkup(createElement(AssistantProvider, provider, createElement(AgentRun, { run, header: "none" })));
  const rows = html.split("<li").slice(1);
  const failedRow = rows.find((r) => r.includes("List 5 potential ZamonPrep customers")) ?? "";
  const okRow = rows.find((r) => r.includes("Old reading notes")) ?? "";
  assert.match(failedRow, />Failed</);
  assert.doesNotMatch(failedRow, /Approved/);
  assert.match(failedRow, /text-bad/, "CircleX in --bad, like any failed receipt");
  assert.match(okRow, />Approved</);
});

// ---------- Regression 2: approval Details fit and wrap ----------

test("a project delete's Details labels fit the 96px label column", () => {
  const rows = inputRows({ id: 1, also_deleted: "3 metric readings and 1 experiment", kept_without_the_project: "1 open task" }, new Date());
  assert.deepEqual(rows, [
    { label: "Also deleted", value: "3 metric readings and 1 experiment" },
    { label: "Stays, unlinked", value: "1 open task" },
  ]);
  // 12px medium system text: "Kept, without the project" measured 143px in the 96px column;
  // "Stays, unlinked" measures 88px, "Also deleted" 72px (headless Chrome, canvas measureText).
  for (const r of rows) assert.ok(r.label.length <= 15, `${r.label} fits the label column`);
});

test("PropertyRow wrap: an approval's Details wrap instead of truncating; other rows still truncate", () => {
  const row = (props: Omit<PropertyRowProps, "children">, value: string) => renderToStaticMarkup(createElement(PropertyRow, props as PropertyRowProps, value));
  const wrapped = row({ label: "Also deleted", wrap: true }, "3 metric readings and 1 experiment");
  assert.doesNotMatch(wrapped, /\btruncate\b/);
  assert.match(wrapped, /items-start/);
  assert.equal((wrapped.match(/break-words/g) ?? []).length, 2, "the label and the value");
  assert.match(wrapped, /3 metric readings and 1 experiment/);

  const plain = row({ label: "Status" }, "In progress");
  assert.equal((plain.match(/\btruncate\b/g) ?? []).length, 2, "the Inspector's rows are unchanged");
  assert.match(plain, /items-center/);

  // The approval row asks for it (its Details open only on a click, so this reads the source).
  const src = fs.readFileSync(path.join(ROOT, "src/components/assistant/ApprovalRow.tsx"), "utf8");
  assert.match(src, /<PropertyRow key=\{r\.label\} label=\{r\.label\} wrap>/);
});

// ---------- Regression 3: today-rail with a pushed panel ----------

/** design-audit.mjs's layoutChecks, run against a stand-in document. */
function layoutChecks(doc: {
  pushed?: boolean;
  docked?: boolean;
  room: number;
  comingUpTop: number | null;
}): Record<string, { ok: boolean; detail: string; samples: string[] }> {
  const src = fs.readFileSync(path.join(ROOT, "scripts/design-audit.mjs"), "utf8");
  const fn = /\nfunction layoutChecks\(\{ height, todayFold \}\) \{[\s\S]*?\n\}\n/.exec(src)?.[0];
  assert.ok(fn, "layoutChecks is in the audit script");
  const visible = { checkVisibility: () => true };
  const document = {
    querySelector: (sel: string) => (sel === "[data-inspector][data-docked]" && doc.docked ? visible : null),
    querySelectorAll: (sel: string) => (sel === '[data-inspector][data-mode="push"]:not([data-docked])' && doc.pushed ? [visible] : []),
    getElementById: (id: string) =>
      id === "content"
        ? { clientWidth: doc.room }
        : id === "coming-up-title" && doc.comingUpTop !== null
          ? { getBoundingClientRect: () => ({ top: doc.comingUpTop }) }
          : null,
  };
  return new Function("document", `return (${fn})`)(document)({ height: 900, todayFold: true });
}

test("today-rail: Coming up above the fold with nothing pushed; a pushed panel's one column only reports it", () => {
  // Nothing pushed at 1440×900: the rail must start above the fold.
  assert.equal(layoutChecks({ room: 1176, comingUpTop: 82 })["today-rail"].ok, true);
  const folded = layoutChecks({ room: 1176, comingUpTop: 902 })["today-rail"];
  assert.equal(folded.ok, false);
  assert.deepEqual(folded.samples, ["Coming up starts at 902px of 900px"]);
  // The verifier's run: --panel inbox or --panel assistant pushes 400px, Today is one column (§5.1).
  const pushed = layoutChecks({ pushed: true, room: 808, comingUpTop: 902 })["today-rail"];
  assert.equal(pushed.ok, true);
  assert.match(pushed.detail, /one column beside the pushed panel \(808px of page\): Coming up at 902px/);
  // The docked Assistant leaves room for the rail (dock-room), so the gate still holds there.
  assert.equal(layoutChecks({ docked: true, room: 1200, comingUpTop: 902 })["today-rail"].ok, false);
});
