import { syncAllCalendars, syncSource } from "@/lib/calendar";
import { badRequest, isId, readJson } from "@/lib/http";

export async function POST(req: Request) {
  const body = await readJson(req, { optional: true });
  if (body instanceof Response) return body;
  if (body.source_id != null && !isId(body.source_id)) return badRequest("That calendar id isn't a number.");
  const { source_id } = body as { source_id?: number };
  return Response.json(source_id ? [{ id: source_id, ...(await syncSource(source_id)) }] : await syncAllCalendars());
}
