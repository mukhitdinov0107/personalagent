import assert from "node:assert/strict";
import { test } from "node:test";
import { api, ApiError, deferCommit, ERROR_SENTENCE, mutate, onToast, preload, readCache, type CacheDraft, type ToastRequest } from "../src/lib/client";

// The data layer's cache, dedupe, optimistic writes and deferred commits, against a fake fetch.
// Each test uses its own URLs because the cache is module-level, as it is in the browser.

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
const calls: { url: string; init: RequestInit }[] = [];
let handler: Handler = () => json({});
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  calls.push({ url: String(input), init });
  return handler(String(input), init);
}) as typeof fetch;
// deferCommit listens for pagehide on window; the client only touches fetch and window when called.
const page = new EventTarget();
(globalThis as unknown as { window: EventTarget }).window = page;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const callsTo = (url: string, method = "GET") => calls.filter((c) => c.url === url && (c.init.method ?? "GET") === method).length;
type Item = { id: number; title: string };

test("client: api returns JSON, and failures say what happened and what to do", async () => {
  handler = (url) => {
    if (url === "/api/ok") return json({ ok: true });
    if (url === "/api/missing") return json({ error: "not found" }, 404);
    if (url === "/api/crash") return new Response("<html>oops</html>", { status: 500 });
    if (url === "/api/raw") return json({ error: "unknown table" }, 400);
    if (url === "/api/human") return json({ error: "No file uploaded." }, 400);
    if (url === "/api/sqlite") return json({ error: "NOT NULL constraint failed: tasks.title" }, 400);
    throw new TypeError("Failed to fetch");
  };
  assert.deepEqual(await api("/api/ok"), { ok: true });
  const fails = async (url: string) => {
    try {
      await api(url);
    } catch (e) {
      return e as ApiError;
    }
    throw new Error(`${url} did not fail`);
  };
  const missing = await fails("/api/missing");
  assert.equal(missing.message, ERROR_SENTENCE.gone);
  assert.deepEqual([missing.status, missing.raw], [404, "not found"], "code can still tell a 404 apart");
  assert.equal((await fails("/api/crash")).message, ERROR_SENTENCE.server, "never “HTTP 500”");
  assert.equal((await fails("/api/raw")).message, ERROR_SENTENCE.server, "a lowercase server string stays out of the UI");
  assert.equal((await fails("/api/sqlite")).message, ERROR_SENTENCE.server);
  assert.equal((await fails("/api/human")).message, "No file uploaded.", "a sentence written for people passes through");
  const offline = await fails("/api/offline");
  assert.equal(offline.message, ERROR_SENTENCE.offline, "never “Failed to fetch”");
  assert.equal(offline.status, null);
});

test("client: a failed mutation's toast detail is the sentence, not the transport error", async () => {
  const shown: ToastRequest[] = [];
  const off = onToast((t) => shown.push(t));
  handler = () => new Response("", { status: 502 });
  await assert.rejects(mutate("/api/flaky", "POST", { a: 1 }, { toast: "Couldn't defer “Lab report”." }));
  off();
  assert.equal(shown.at(-1)?.message, "Couldn't defer “Lab report”.");
  assert.equal(shown.at(-1)?.detail, ERROR_SENTENCE.server);
});

test("client: concurrent reads of one URL share a request", async () => {
  const g = gate();
  handler = async () => {
    await g.opened;
    return json([{ id: 1, title: "Email TA" }]);
  };
  const reads = [preload("/api/dedupe"), preload("/api/dedupe"), preload("/api/dedupe")];
  g.open();
  await Promise.all(reads);
  assert.equal(callsTo("/api/dedupe"), 1);
  assert.deepEqual(readCache("/api/dedupe"), [{ id: 1, title: "Email TA" }]);
});

test("client: an unchanged response keeps the same object", async () => {
  let body: unknown = { n: 1 };
  handler = () => json(body);
  await preload("/api/stable");
  const first = readCache("/api/stable");
  await preload("/api/stable");
  assert.equal(readCache("/api/stable"), first, "same raw response, same reference");
  body = { n: 2 };
  await preload("/api/stable");
  assert.notEqual(readCache("/api/stable"), first);
  assert.deepEqual(readCache("/api/stable"), { n: 2 });
});

test("client: optimistic mutate applies now, rolls back on failure and offers Retry", async () => {
  handler = (url, init) => (url === "/api/opt" ? json([{ id: 1, title: "A" }, { id: 2, title: "B" }]) : init.method === "DELETE" ? json({ error: "Database is locked" }, 500) : json({}));
  await preload("/api/opt");
  const before = readCache<Item[]>("/api/opt");
  const toasts: { message: string; detail?: string; actions?: { label: string }[] }[] = [];
  const stop = onToast((t) => toasts.push(t));
  let rolledBack = false;

  const pending = mutate("/api/data/tasks/2", "DELETE", undefined, {
    optimistic: (cache) => cache.update<Item[]>("/api/opt", (list) => list.filter((t) => t.id !== 2)),
    rollback: () => (rolledBack = true),
    toast: "Couldn't delete “B”.",
  });
  assert.deepEqual(readCache<Item[]>("/api/opt")?.map((t) => t.id), [1], "applied before the server answers");
  await assert.rejects(pending, (e: ApiError) => e.raw === "Database is locked" && e.message === ERROR_SENTENCE.server);
  assert.equal(readCache("/api/opt"), before, "restored");
  assert.ok(rolledBack);
  assert.equal(toasts.length, 1);
  assert.deepEqual([toasts[0].message, toasts[0].detail, toasts[0].actions?.map((a) => a.label)], ["Couldn't delete “B”.", ERROR_SENTENCE.server, ["Retry"]]);
  stop();
});

test("client: mutate without options keeps the old contract", async () => {
  handler = () => json({ error: "nope" }, 400);
  const toasts: unknown[] = [];
  const stop = onToast((t) => toasts.push(t));
  await assert.rejects(mutate("/api/legacy", "POST", { a: 1 }), (e: ApiError) => e.status === 400 && e.raw === "nope");
  assert.equal(toasts.length, 0);
  stop();
  handler = () => json({ id: 9 });
  assert.deepEqual(await mutate("/api/legacy", "POST", { a: 1 }), { id: 9 });
  const sent = calls.findLast((c) => c.url === "/api/legacy")!;
  assert.equal(sent.init.body, JSON.stringify({ a: 1 }));
});

test("client: a read that started before an optimistic write can't undo it", async () => {
  let list: Item[] = [{ id: 1, title: "A" }, { id: 2, title: "B" }];
  handler = () => json(list);
  await preload("/api/race");

  const slowRead = gate();
  const slowWrite = gate();
  handler = async (url, init) => {
    if (init.method === "DELETE") {
      await slowWrite.opened;
      list = list.filter((t) => t.id !== 2);
      return json({ deleted: true });
    }
    const snapshot = JSON.stringify(list);
    await slowRead.opened;
    return new Response(snapshot);
  };
  const stale = preload("/api/race"); // requested while B still exists
  const write = mutate("/api/data/tasks/2", "DELETE", undefined, {
    optimistic: (cache) => cache.update<Item[]>("/api/race", (l) => l.filter((t) => t.id !== 2)),
  });
  slowRead.open();
  await stale;
  assert.deepEqual(readCache<Item[]>("/api/race")?.map((t) => t.id), [1], "the stale response was dropped");

  const during = preload("/api/race"); // requested after the write, before the server applied it
  await during;
  assert.deepEqual(readCache<Item[]>("/api/race")?.map((t) => t.id), [1], "pending changes apply to fresh responses");
  slowWrite.open();
  await write;
});

test("client: once a change lands, the server's data replaces the optimistic copy", async () => {
  handler = () => json([{ id: 1, title: "A" }, { id: 2, title: "B" }]); // the server never drops B
  await preload("/api/settle");
  const slowWrite = gate();
  handler = async (url, init) => {
    if (init.method === "PATCH") await slowWrite.opened;
    return json(init.method === "PATCH" ? {} : [{ id: 1, title: "A" }, { id: 2, title: "B" }]);
  };
  const write = mutate("/api/data/tasks/2", "PATCH", { status: "done" }, {
    optimistic: (cache) => cache.update<Item[]>("/api/settle", (l) => l.filter((t) => t.id !== 2)),
  });
  await preload("/api/settle"); // lands while the change is pending
  assert.deepEqual(readCache<Item[]>("/api/settle")?.map((t) => t.id), [1]);
  slowWrite.open();
  await write;
  await preload("/api/settle"); // same bytes as before, but they must win now
  assert.deepEqual(readCache<Item[]>("/api/settle")?.map((t) => t.id), [1, 2]);
});

/** A stand-in Toaster with Toast.tsx's contract: a toast reports why it closed, then a clicked action runs. */
function fakeToaster() {
  const shown: ToastRequest[] = [];
  const stop = onToast((t) => shown.push(t));
  const click = (t: ToastRequest, label: string) => {
    t.onClose?.("action");
    t.actions?.find((a) => a.label === label)?.run();
  };
  return { shown, stop, click };
}
const listed = (url: string) => readCache<Item[]>(url)?.map((t) => t.id);
const hide = (url: string, id: number) => (cache: CacheDraft) => cache.update<Item[]>(url, (l) => l.filter((t) => t.id !== id));

test("client: a deferred commit waits for its Undo toast, however long the toast is held", async () => {
  handler = (url) => (url === "/api/defer" ? json([{ id: 1, title: "A" }, { id: 2, title: "B" }]) : json({ deleted: true }));
  await preload("/api/defer");
  const toaster = fakeToaster();
  const d = deferCommit("/api/data/tasks/22", "DELETE", undefined, { optimistic: hide("/api/defer", 2), toast: "Deleted “B”", delayMs: 20 });
  assert.deepEqual(listed("/api/defer"), [1], "hidden at once");
  const [t] = toaster.shown;
  assert.deepEqual([t.message, t.actions?.map((a) => a.label), t.duration], ["Deleted “B”", ["Undo"], 20]);

  await tick(40); // past its duration, but hover or a hidden tab kept the toast on screen
  assert.equal(callsTo("/api/data/tasks/22", "DELETE"), 0, "nothing is sent while Undo is on screen");
  toaster.click(t, "Undo");
  assert.deepEqual(listed("/api/defer"), [1, 2], "restored at once");
  assert.equal(d.undo(), false, "already undone");
  await tick();
  assert.equal(callsTo("/api/data/tasks/22", "DELETE"), 0, "never sent");
  toaster.stop();
});

test("client: the Undo toast closing any other way sends the request once", async () => {
  handler = (url) => (url === "/api/defer-close" ? json([{ id: 1, title: "A" }, { id: 2, title: "B" }]) : json({ deleted: true }));
  await preload("/api/defer-close");
  const toaster = fakeToaster();
  for (const [id, reason] of [[31, "timeout"], [32, "dismiss"]] as const) {
    const d = deferCommit(`/api/data/tasks/${id}`, "DELETE", undefined, { optimistic: hide("/api/defer-close", 2), toast: "Deleted “B”" });
    toaster.shown.at(-1)!.onClose?.(reason);
    assert.equal(callsTo(`/api/data/tasks/${id}`, "DELETE"), 1, `sent on ${reason}`);
    assert.equal(d.undo(), false, "too late to undo");
    d.commit();
    assert.equal(callsTo(`/api/data/tasks/${id}`, "DELETE"), 1, "sent once");
  }
  await tick(); // let the responses land before the next test reads
  toaster.stop();
});

test("client: a deferred request that fails restores the item and offers Retry", async () => {
  handler = (url, init) =>
    url === "/api/defer-fail" ? json([{ id: 1, title: "A" }, { id: 2, title: "B" }]) : init.method === "DELETE" ? json({ error: "Database is locked" }, 500) : json({});
  await preload("/api/defer-fail");
  const toaster = fakeToaster();
  let rolledBack = false;
  deferCommit("/api/data/tasks/41", "DELETE", undefined, {
    optimistic: hide("/api/defer-fail", 2),
    rollback: () => (rolledBack = true),
    toast: "Deleted “B”",
    error: "Couldn't delete “B”.",
  });
  toaster.shown[0].onClose?.("timeout");
  await tick();
  assert.deepEqual(listed("/api/defer-fail"), [1, 2]);
  assert.ok(rolledBack);
  const failure = toaster.shown[1];
  assert.deepEqual([failure.tone, failure.message, failure.detail, failure.actions?.map((a) => a.label)], ["error", "Couldn't delete “B”.", ERROR_SENTENCE.server, ["Retry"]]);
  toaster.stop();
});

test("client: with no Toaster mounted there is no Undo, so the request goes now", () => {
  handler = () => json({ deleted: true });
  deferCommit("/api/data/tasks/51", "DELETE", undefined, { toast: "Deleted “C”" });
  assert.equal(callsTo("/api/data/tasks/51", "DELETE"), 1);
});

test("client: without a toast, the caller's own toast decides with commit or undo", async () => {
  handler = () => json({ deleted: true });
  const d = deferCommit("/api/data/tasks/61", "DELETE");
  await tick(20);
  assert.equal(callsTo("/api/data/tasks/61", "DELETE"), 0, "no clock of its own");
  d.commit();
  assert.equal(callsTo("/api/data/tasks/61", "DELETE"), 1);
  assert.equal(d.undo(), false);
});

test("client: deferred commits flush with keepalive when the page goes away", () => {
  handler = () => json({ ok: true });
  const commit = deferCommit("/api/notifications/clear", "POST", { action: "clear_all" });
  page.dispatchEvent(new Event("pagehide"));
  const sent = calls.filter((c) => c.url === "/api/notifications/clear");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.keepalive, true);
  assert.equal(sent[0].init.body, JSON.stringify({ action: "clear_all" }));
  assert.equal(commit.undo(), false, "too late to undo");
  page.dispatchEvent(new Event("pagehide"));
  assert.equal(calls.filter((c) => c.url === "/api/notifications/clear").length, 1, "sent once");
});
