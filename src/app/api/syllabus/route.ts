import { connection } from "next/server";
import { hasApiKey } from "@/lib/ai/orchestrator";
import { badRequest, MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES, toId } from "@/lib/http";
import { importSyllabus, listDocuments, MAX_BYTES } from "@/lib/syllabus";

export async function GET(req: Request) {
  await connection();
  const courseId = new URL(req.url).searchParams.get("course_id");
  if (courseId && toId(courseId) === null) return badRequest("That course id isn't a number.");
  return Response.json(listDocuments(courseId ? Number(courseId) : undefined));
}

/**
 * multipart/form-data: one or more `file` fields, optional `course_id`, and `force=1` to read a file
 * again that is already imported (otherwise that earlier import comes back with `already_imported`
 * and nothing is read). Files are processed one by one.
 */
export async function POST(req: Request) {
  // Worded as /api/chat's: Settings › Assistant is the one place with the setup steps (§3.12, §6.8).
  if (!hasApiKey()) return Response.json({ error: "Syllabus import needs the assistant. Add your API key in Settings." }, { status: 503 });
  // The whole request is capped before it is parsed (formData() holds it all in memory), and so is
  // the number of files: each one is a paid extraction. The app sends one file per request.
  if (Number(req.headers.get("content-length")) > MAX_UPLOAD_BYTES)
    return Response.json({ error: "The upload is larger than 25 MB. Import one file at a time." }, { status: 413 });
  const form = await req.formData().catch(() => null);
  if (!form) return badRequest("The upload couldn't be read. Choose the file again.");
  const files = form.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return Response.json({ error: "No file uploaded." }, { status: 400 });
  if (files.length > MAX_UPLOAD_FILES) return badRequest(`Import at most ${MAX_UPLOAD_FILES} files at a time.`);
  const tooBig = files.find((f) => f.size > MAX_BYTES);
  if (tooBig) return Response.json({ error: `${tooBig.name} is larger than 25 MB.` }, { status: 413 });
  const rawCourse = form.get("course_id");
  if (rawCourse && (typeof rawCourse !== "string" || toId(rawCourse) === null)) return badRequest("That course id isn't a number.");
  const courseId = rawCourse ? Number(rawCourse) : null;
  const force = form.get("force") === "1";
  const results = [];
  for (const f of files) {
    results.push(
      await importSyllabus({ buf: Buffer.from(await f.arrayBuffer()), mime: f.type, filename: f.name }, files.length === 1 ? courseId : null, { force }),
    );
  }
  return Response.json(results);
}
