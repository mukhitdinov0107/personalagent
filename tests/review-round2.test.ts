import "./setup";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { AssistantStore, runsFromHistory } from "../src/components/assistant/store";
import { tasksThatFit } from "../src/components/today/FitsPopover";
import { importSource } from "../src/lib/calendar";
import { db } from "../src/lib/db";
import { weekdayTime } from "../src/lib/format";
import { pendingNextAction } from "../src/lib/health";
import { isDueToday } from "../src/lib/snapshot";
import type { ChatMessage, Task } from "../src/lib/types";
import { workoutPlannedToday } from "../src/lib/workout";

// Round 2 of the route reviews: the shared changes behind it (docs/DESIGN.md preamble errata).
// Thursday Oct 8 2026, 18:15 local.
const now = new Date(2026, 9, 8, 18, 15);
const TODAY = "2026-10-08";

test("ask runs: the marker carries label, subject and ref; history shows the same header as the live run", async () => {
  const posted: string[] = [];
  const store = new AssistantStore({
    transport: async (message, _mode, onEvent) => {
      posted.push(message);
      onEvent({ type: "done", text: "Done." } as never);
    },
    history: async () => [],
    afterRun: () => {},
    livePending: false,
  });
  store.send("Break “Write the pricing experiment” into 2 to 4 concrete next steps.", "chat", {
    label: "Break it down",
    origin: "ask",
    subject: "Write the pricing experiment",
    ref: "task t12",
    context: "Today",
  });
  await new Promise((r) => setTimeout(r, 0));
  const live = store.getState().runs[0];
  assert.equal(live.label, "Break it down: “Write the pricing experiment”");
  assert.equal(
    posted[0],
    "Break “Write the pricing experiment” into 2 to 4 concrete next steps.\n\n[Ask: Break it down|Write the pricing experiment|task t12]\n\n[Viewing: Today]",
  );
  assert.equal(live.sent, posted[0], "the stored turn and the live run's sent stay identical, so mergeRuns pairs them");

  const row = (id: number, role: "user" | "assistant", content: string): ChatMessage =>
    ({ id, role, content, actions: null, created_at: "2026-10-08 22:15:00" }) as ChatMessage;
  const [stored] = runsFromHistory([row(1, "user", posted[0]), row(2, "assistant", "Done.")]);
  assert.equal(stored.origin, "ask", "a label header, not a user bubble");
  assert.equal(stored.label, live.label);
  assert.equal(stored.message, "Break “Write the pricing experiment” into 2 to 4 concrete next steps.");
  assert.equal(stored.context, "Today");
  assert.deepEqual(stored.ask, { label: "Break it down", subject: "Write the pricing experiment", ref: "task t12" });

  // An ask with no subject keeps its plain label; a typed turn is untouched.
  const [plain, typed] = runsFromHistory([row(3, "user", "Plan my day.\n\n[Ask: Plan my day||]"), row(4, "user", "What now?")]);
  assert.deepEqual([plain.origin, plain.label, plain.message], ["ask", "Plan my day", "Plan my day."]);
  assert.deepEqual([typed.origin, typed.label], ["chat", "What now?"]);
  // Separators in a title never break the marker.
  store.send("Rename it.", "chat", { label: "Rename", origin: "ask", subject: "A | B ] C", ref: "task t3", context: null });
  await new Promise((r) => setTimeout(r, 0));
  const [odd] = runsFromHistory([row(5, "user", posted[1])]);
  assert.deepEqual(odd.ask, { label: "Rename", subject: "A B C", ref: "task t3" });
});

const task = (over: Partial<Task>): Task =>
  ({ id: 1, title: "x", status: "todo", deadline: null, scheduled_for: null, estimate_min: 30, project_id: null, goal_id: null, ...over }) as Task;

test("Not today on an overdue task: it waits for its Do on day everywhere, Fits included", () => {
  const overdue = task({ deadline: "2026-10-06" });
  const deferred = task({ deadline: "2026-10-06", scheduled_for: "2026-10-09" });
  assert.equal(isDueToday(overdue, TODAY), true);
  assert.equal(isDueToday(deferred, TODAY), false);
  assert.equal(isDueToday(task({ scheduled_for: "2026-10-08T14:00" }), TODAY), true, "a time on the date compares by day");
  assert.equal(isDueToday(task({ deadline: "2026-10-12" }), TODAY), false);
  const fits = tasksThatFit([{ ...deferred, id: 1 }, { ...overdue, id: 2 }], 60, now);
  assert.deepEqual(fits.map((t) => t.id), [2]);
  assert.deepEqual(tasksThatFit([{ ...deferred, id: 1 }], 60).map((t) => t.id), [1], "without now, as before");
});

test("a workout already on today answers the workout gap", () => {
  // No "fitness" project kind exists: a project counts through its health goal (areas-11).
  const base = { plan: null, events: [], topTasks: [], projects: [{ id: 5, kind: "personal", goal_id: 4 }], goals: [{ id: 4, area: "health" }] };
  assert.equal(workoutPlannedToday(base, now), false);
  assert.equal(workoutPlannedToday({ ...base, plan: { blocks: [{ title: "Gym", kind: "gym" }] } }, now), true);
  assert.equal(workoutPlannedToday({ ...base, events: [{ title: "Yoga", kind: "event", start_at: `${TODAY}T07:00` }] }, now), true);
  assert.equal(workoutPlannedToday({ ...base, events: [{ title: "Yoga", kind: "event", start_at: "2026-10-09T07:00" }] }, now), false, "tomorrow's");
  const legs = task({ title: "Legs", project_id: 5, scheduled_for: TODAY });
  assert.equal(workoutPlannedToday({ ...base, topTasks: [legs] }, now), true, "a task in a project under a health goal");
  assert.equal(workoutPlannedToday({ ...base, topTasks: [{ ...legs, scheduled_for: "2026-10-09" }] }, now), false, "moved to tomorrow");
  assert.equal(workoutPlannedToday({ ...base, topTasks: [{ ...legs, status: "done" }] }, now), false, "done");
});

test("the Logbook's week groups read the weekday with the time", () => {
  assert.equal(weekdayTime(new Date(2026, 9, 2, 16, 20)), "Fri 16:20");
  assert.equal(weekdayTime("2026-10-02T16:20"), "Fri 16:20");
  assert.equal(weekdayTime(""), "");
});

test("importSource: one fetch, then the source and its events in one transaction; a failure stores nothing", async () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "X-WR-CALNAME:Lectures",
    "BEGIN:VEVENT",
    "UID:a1",
    "SUMMARY:CSC 263 lecture",
    `DTSTART:${TODAY.replace(/-/g, "")}T100000`,
    `DTEND:${TODAY.replace(/-/g, "")}T113000`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  // Feeds go through lib/net, not global fetch: a local server, with private addresses allowed.
  let calls = 0;
  const server = http.createServer((req, res) => {
    calls++;
    res.writeHead(req.url?.includes("missing") ? 404 : 200).end(req.url?.includes("missing") ? "" : ics);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.PERSONAL_OS_ALLOW_PRIVATE_FEEDS = "1";
  try {
    const sources = () => (db().prepare(`SELECT COUNT(*) n FROM calendar_sources`).get() as { n: number }).n;
    const before = sources();
    const added = await importSource("", `${base}/feed.ics`);
    assert.equal(calls, 1, "the feed is fetched once");
    assert.ok(added.ok);
    if (added.ok) {
      assert.equal(added.name, "Lectures", "the feed's own name when none is typed");
      assert.equal(added.events, 1);
      const rows = db().prepare(`SELECT title, kind FROM events WHERE source_id = ?`).all(added.id) as { title: string; kind: string }[];
      assert.deepEqual(rows, [{ title: "CSC 263 lecture", kind: "class" }]);
      const src = db().prepare(`SELECT last_synced, last_error FROM calendar_sources WHERE id = ?`).get(added.id) as { last_synced: string | null; last_error: string | null };
      assert.ok(src.last_synced);
      assert.equal(src.last_error, null);
    }
    const failed = await importSource("Old link", `${base}/missing.ics`);
    assert.deepEqual(failed, { ok: false, error: "The calendar address wasn't found. Copy the current secret link from your calendar app." });
    assert.equal(sources(), before + 1, "the failed address left no row");
  } finally {
    delete process.env.PERSONAL_OS_ALLOW_PRIVATE_FEEDS;
    server.close();
  }
});

test("a project's next action shows only while it says something the task list doesn't", () => {
  const p = { next_action: "Interview 3 churned users" };
  assert.equal(pendingNextAction(p, []), "Interview 3 churned users");
  assert.equal(pendingNextAction(p, [task({ title: "Interview 3 churned ZamonPrep users" })]), null, "an open task is the next action");
  assert.equal(pendingNextAction(p, [task({ title: "interview 3 churned users ", status: "done" })]), null, "already done");
  assert.equal(pendingNextAction({ next_action: "  " }, []), null);
});
