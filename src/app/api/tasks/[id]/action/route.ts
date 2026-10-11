import { badRequest, optional, readJson, toId } from "@/lib/http";
import * as repo from "@/lib/repo";

/** Task lifecycle shortcuts used by the dashboard: start | complete | defer | reopen | repeat_from_here. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = toId((await params).id);
  if (id === null) return Response.json({ error: "not found" }, { status: 404 });
  const body = await readJson(req);
  if (body instanceof Response) return body;
  if (!optional(body.days, "number") || !optional(body.minutes, "number")) return badRequest("Days and minutes must be numbers.");
  const { action, days, minutes } = body as { action: unknown; days?: number; minutes?: number };
  let task;
  switch (action) {
    case "start": task = repo.updateTask(id, { status: "in_progress" }); break;
    case "complete": task = repo.updateTask(id, { status: "done", minutes_spent: minutes }); break;
    case "defer": task = repo.deferTask(id, days ?? 1); break;
    case "reopen": task = repo.updateTask(id, { status: "todo", completed_at: null }); break;
    // A repeating task moved by hand: its new dates become the series' rhythm (lib/recurrence.ts).
    case "repeat_from_here": task = repo.restartSeries(id); break;
    default: return Response.json({ error: "unknown action" }, { status: 400 });
  }
  if (!task) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(task);
}
