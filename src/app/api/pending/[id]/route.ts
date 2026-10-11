import { runApproved, undoApproved } from "@/lib/ai/tools";
import { badRequest, readJson, toId } from "@/lib/http";
import * as repo from "@/lib/repo";

/**
 * Approve or reject a high-impact action the AI queued ({approve}), or take an approved delete back
 * ({undo: true}): the approval's response says `undoable` when it kept what the delete took.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = toId((await params).id);
  if (id === null) return Response.json({ error: "not pending" }, { status: 404 });
  const body = await readJson(req);
  if (body instanceof Response) return body;
  if (body.undo === true) {
    const done = repo.getPendingAction(id);
    if (!done) return Response.json({ error: "not found" }, { status: 404 });
    const undone = undoApproved(done);
    return undone.ok ? Response.json({ ok: true, undone: true }) : Response.json({ error: undone.error }, { status: 409 });
  }
  // Only a real boolean decides: "false" or 1 must never approve a delete.
  if (typeof body.approve !== "boolean") return badRequest("Say whether to approve the change.");
  const { approve } = body as { approve: boolean };
  const pa = repo.getPendingAction(id);
  if (!pa || pa.status !== "pending") return Response.json({ error: "not pending" }, { status: 404 });
  repo.setPendingStatus(id, approve ? "approved" : "rejected");
  if (!approve) {
    repo.logActivity({ kind: "action_rejected", summary: pa.description });
    return Response.json({ ok: true, rejected: true });
  }
  const outcome = await runApproved(pa);
  // One that failed as it ran is logged apart, so the assistant never says it happened, and its
  // status says so too, so the thread's receipt reads "Failed" after a reload, not "Approved".
  const error = (outcome.result as { error?: unknown } | null)?.error;
  if (outcome.ok && !error) repo.logActivity({ kind: "action_approved", summary: pa.description });
  else {
    repo.setPendingStatus(id, "failed");
    repo.logActivity({ kind: "action_failed", summary: typeof error === "string" && error.trim() ? `${pa.description} (${error.trim().slice(0, 160)})` : pa.description });
  }
  return Response.json(outcome);
}

