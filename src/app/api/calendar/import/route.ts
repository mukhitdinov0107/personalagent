import { importFile, MAX_FILE_BYTES } from "@/lib/calendar";
import { badRequest, isId, readJson } from "@/lib/http";

const TOO_BIG = "That calendar file is over 5 MB. Export a smaller calendar.";

/**
 * Add calendar's .ics file (docs/DESIGN.md §5.3): JSON { file_name, text, name?, source_id? }. A new
 * calendar, or a newer file for the file calendar `source_id`; lib/calendar importFile keeps the
 * text so every sync reads it again. 200 with { ok, id, name, events }, else 400 with the sentence
 * that says what is wrong.
 */
export async function POST(req: Request) {
  // JSON escaping can double a file's size on the way in; the file itself is checked after.
  if (Number(req.headers.get("content-length")) > MAX_FILE_BYTES * 2 + 4096) return Response.json({ error: TOO_BIG }, { status: 413 });
  const body = await readJson(req);
  if (body instanceof Response) return body;
  if (typeof body.text !== "string" || !body.text.trim()) return badRequest("Choose an .ics file to import.");
  if (typeof body.file_name !== "string") return badRequest("The file needs a name.");
  if (body.name != null && typeof body.name !== "string") return badRequest("The calendar's name must be text.");
  if (body.source_id != null && !isId(body.source_id)) return badRequest("That calendar id isn't a number.");
  const result = importFile({
    name: (body.name as string | null | undefined) ?? null,
    fileName: body.file_name,
    text: body.text,
    sourceId: (body.source_id as number | null | undefined) ?? null,
  });
  return result.ok ? Response.json(result) : Response.json(result, { status: result.error === TOO_BIG ? 413 : 400 });
}
