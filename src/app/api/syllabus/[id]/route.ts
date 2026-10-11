import { readJson, toId } from "@/lib/http";
import { undoImport } from "@/lib/syllabus";

/** { action: "undo" } — remove what the import created and restore what it filled in. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = toId((await params).id);
  if (id === null) return Response.json({ error: "not found" }, { status: 404 });
  const body = await readJson(req);
  if (body instanceof Response) return body;
  const { action } = body;
  if (action !== "undo") return Response.json({ error: "unknown action" }, { status: 400 });
  const doc = undoImport(id);
  return doc ? Response.json(doc) : Response.json({ error: "not found" }, { status: 404 });
}

