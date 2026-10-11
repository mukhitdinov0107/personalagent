import fs from "fs";
import { connection } from "next/server";
import { toId, uploadHeaders } from "@/lib/http";
import { documentFilePath, getDocument } from "@/lib/syllabus";

/**
 * The original uploaded syllabus. The upload's own type is never echoed: a PDF or photo (judged by
 * its bytes) opens in the browser, anything else downloads (lib/http uploadHeaders), so an
 * uploaded .html or .svg can never run as a page of this app.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const id = toId((await params).id);
  const doc = id === null ? undefined : getDocument(id);
  const file = doc && documentFilePath(doc);
  if (!doc || !file) return Response.json({ error: "not found" }, { status: 404 });
  const buf = fs.readFileSync(file);
  return new Response(buf, { headers: uploadHeaders(buf, doc.filename) });
}
