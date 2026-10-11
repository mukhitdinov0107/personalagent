import { connection } from "next/server";
import { activeSession, startSession, stopSession, undoSwitch } from "@/lib/focus";
import { badRequest, optional, readJson } from "@/lib/http";

export async function GET() {
  await connection();
  return Response.json(activeSession());
}

/**
 * start {task_id?, minutes?, label?} | stop | complete | undo_switch {id, resume}: the Undo of a
 * start that ended another session (lib/focus undoSwitch).
 */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (body instanceof Response) return body;
  if (!optional(body.task_id, "number") || !optional(body.minutes, "number") || !optional(body.label, "string"))
    return badRequest("The task, length or label isn't in the right form.");
  const { action, task_id, minutes, label } = body as { action: unknown; task_id?: number; minutes?: number; label?: string };
  if (action === "start") return Response.json(startSession({ task_id, planned_min: minutes, label }));
  if (action === "stop" || action === "complete") return Response.json(stopSession({ complete: action === "complete" }));
  if (action === "undo_switch") {
    if (typeof body.id !== "number" || typeof body.resume !== "number") return badRequest("Name the session to take back and the one to resume.");
    const result = undoSwitch(body.id, body.resume);
    if ("error" in result) return Response.json({ error: result.error }, { status: 409 });
    return Response.json(result.session);
  }
  return Response.json({ error: "unknown action" }, { status: 400 });
}
