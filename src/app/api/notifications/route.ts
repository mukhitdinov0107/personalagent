import { connection } from "next/server";
import { db } from "@/lib/db";
import { readJson } from "@/lib/http";
import { listNotifications, runNotificationRules } from "@/lib/notify";
import { pendingActions } from "@/lib/repo";
import { noteAppSeen } from "@/lib/scheduler";

/**
 * GET: the inbox's nudges (newest first, not dismissed). Also runs the nudge rules, which are
 * cheap and keep nudges fresh between scheduler ticks; they first dismiss nudges that no longer
 * hold (a done task, an ended free window, a workout logged since), so no row offers a stale action.
 * GET ?approvals=1: the assistant's changes waiting for approval (PendingAction[]), for the Inbox's
 * "Needs approval" section. It never runs the rules.
 */
export async function GET(req: Request) {
  await connection();
  if (new URL(req.url).searchParams.get("approvals") === "1") return Response.json(pendingActions());
  runNotificationRules();
  return Response.json(listNotifications(30));
}

/**
 * read {id} | unread {id} | read_all | dismiss {id} | dismiss_all. Opening the inbox never marks
 * anything read: an item is read when it is opened, acted on, toggled or marked with the rest.
 * seen: the app is open and visible (InboxSync's ping), so the scheduler's paid runs know someone
 * is using it (lib/scheduler noteAppSeen); answered with {ok: true}.
 */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (body instanceof Response) return body;
  const { action, id } = body;
  if (action === "seen") {
    noteAppSeen();
    return Response.json({ ok: true });
  }
  const one = typeof id === "number" && id > 0;
  if (action === "read" && one) db().prepare(`UPDATE notifications SET read_at = COALESCE(read_at, datetime('now')) WHERE id = ?`).run(id);
  else if (action === "unread" && one) db().prepare(`UPDATE notifications SET read_at = NULL WHERE id = ?`).run(id);
  else if (action === "read_all") db().prepare(`UPDATE notifications SET read_at = datetime('now') WHERE read_at IS NULL`).run();
  else if (action === "dismiss" && one) db().prepare(`UPDATE notifications SET dismissed = 1, read_at = COALESCE(read_at, datetime('now')) WHERE id = ?`).run(id);
  else if (action === "dismiss_all") db().prepare(`UPDATE notifications SET dismissed = 1, read_at = COALESCE(read_at, datetime('now'))`).run();
  else return Response.json({ error: "unknown action" }, { status: 400 });
  return Response.json(listNotifications(30));
}

