import { connection } from "next/server";
import { chooseSection, courseClasses } from "@/lib/classes";
import { badRequest, isId, readJson } from "@/lib/http";

/** Every course's classes on the calendar, made from its schedule (lib/classes): how many, when, and the sections to choose. */
export async function GET() {
  await connection();
  return Response.json(courseClasses());
}

/** { course_id, section }: the student is in this section ("PRA0102"), and the course's classes follow it. */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (body instanceof Response) return body;
  if (!isId(body.course_id)) return badRequest("That course id isn't a number.");
  if (typeof body.section !== "string" || !body.section.trim()) return badRequest("Name the section, like PRA0102.");
  const result = chooseSection(body.course_id, body.section);
  if (!result) return Response.json({ error: "That course no longer exists." }, { status: 404 });
  if ("error" in result) return badRequest(result.error);
  return Response.json(result);
}
