import { connection } from "next/server";
import { hasApiKey, MODEL } from "@/lib/ai/orchestrator";
import { shellCounts } from "@/lib/counts";
import { activeSession, resumeSession, undoComplete } from "@/lib/focus";
import { readJson } from "@/lib/http";
import { expireNotifications } from "@/lib/notify";
import { getIntake, INTAKE_TOPICS } from "@/lib/onboarding";
import { currentFreeWindow } from "@/lib/profile";
import type { ShellData } from "@/lib/types";

/**
 * What the shell polls every 30s: sidebar counts, inbox badge, the running focus session, the
 * current free window and assistant status. One statement of plain counts (lib/counts) plus the
 * free window the ranking uses; it never ranks tasks or runs the nudge rules. Stale nudges are
 * dismissed first, so the badge never counts a nudge the Inbox would no longer show.
 */
function shellData(now = new Date()): ShellData {
  expireNotifications(now);
  const c = shellCounts(now);
  return {
    // The Today readout and the Tasks › Today tab count the same: open tasks due or planned by
    // today, unless moved to a later day (Not today on an overdue task waits for its Do on day).
    counts: { today: c.dueTasks, tasks: c.tasks },
    inbox: { unread: c.unread, pending: c.pending },
    focus: activeSession(),
    doneToday: c.doneToday,
    freeWindow: freeNow(now),
    hasApiKey: hasApiKey(),
    model: MODEL,
    setup: setupNow(),
  };
}

/** The setup interview's state, so the palette can offer Continue setup while one is unfinished. */
function setupNow(): ShellData["setup"] {
  const intake = getIntake();
  return { status: intake.status, covered: intake.covered.length, topics: INTAKE_TOPICS.length };
}

/** The free window the ranking assumes right now (calendar plus plan commitments), for ranking lines off Today. */
function freeNow(now: Date): ShellData["freeWindow"] {
  const w = currentFreeWindow(now);
  return w ? { start: w.start, end: w.end, minutes: w.minutes } : null;
}

export async function GET() {
  await connection();
  return Response.json(shellData());
}

/**
 * Shell actions, each answered with the shell's new state:
 * - `resume_focus {id}`: the focus player's Undo of "Logged 25 min on “X”" puts the stopped
 *   session back (lib/focus resumeSession).
 * - `undo_focus_complete {id}`: Undo of "Completed “X”" after a focus Done puts the completed
 *   session back and its task in progress (lib/focus undoComplete).
 */
export async function POST(req: Request) {
  const body = await readJson(req, { optional: true });
  if (body instanceof Response) return body;
  if ((body.action === "resume_focus" || body.action === "undo_focus_complete") && typeof body.id === "number") {
    const result = body.action === "resume_focus" ? resumeSession(body.id) : undoComplete(body.id);
    if ("error" in result) return Response.json({ error: result.error }, { status: 409 });
    return Response.json(shellData());
  }
  return Response.json({ error: "Unknown shell action." }, { status: 400 });
}
