import { capture } from "@/lib/capture";
import { badRequest, readJson } from "@/lib/http";

/**
 * Quick add from the Mac app, {text, dry_run?}: "Email TA tomorrow 15m #CSC263 p1" parsed and added
 * as the palette adds it (lib/capture). A dry run only says what it would add. Undo is
 * DELETE /api/data/tasks/<id>.
 */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (body instanceof Response) return body;
  if (typeof body.text !== "string") return badRequest("Send the task as text, like “Email TA tomorrow 15m”.");
  if (body.dry_run != null && typeof body.dry_run !== "boolean") return badRequest("Dry run must be true or false.");
  const dryRun = body.dry_run === true;
  try {
    const result = capture(body.text, { dryRun });
    if ("error" in result) return badRequest(result.error);
    return Response.json(result, { status: dryRun ? 200 : 201 });
  } catch (e) {
    return badRequest((e as Error).message);
  }
}
