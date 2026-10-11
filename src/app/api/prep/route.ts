import { connection } from "next/server";
import { hasApiKey } from "@/lib/ai/model";
import { badRequest, isId, readJson, toId } from "@/lib/http";
import { ensurePrepFresh, planAllPrep, planCoursePrep, prepErrorSentence, prepSummaries, unplannedAssessments } from "@/lib/prep";

/** Prep plans: what is planned (per assessment) and what upcoming work has no plan yet. */
export async function GET(req: Request) {
  await connection();
  const raw = new URL(req.url).searchParams.get("course_id");
  if (raw && toId(raw) === null) return badRequest("That course id isn't a number.");
  const courseId = raw ? Number(raw) : undefined;
  // Steps whose day came near become tasks here too, so prep keeps rolling without the scheduler.
  ensurePrepFresh();
  return Response.json({ unplanned: unplannedAssessments(courseId), plans: prepSummaries(courseId) });
}

/** { course_id? }: plan prep for one course, or for every course with unplanned work. */
export async function POST(req: Request) {
  if (!hasApiKey()) return Response.json({ error: "Assistant offline. Add your API key in Settings." }, { status: 503 });
  const parsed = await readJson(req, { optional: true });
  if (parsed instanceof Response) return parsed;
  if (parsed.course_id != null && !isId(parsed.course_id)) return badRequest("That course id isn't a number.");
  const body = parsed as { course_id?: number };
  if (body.course_id) {
    const courseId = Number(body.course_id);
    try {
      const r = await planCoursePrep(courseId);
      return Response.json([{ course_id: courseId, steps: r.steps.length, tasks: r.tasks.length, left: r.left }]);
    } catch (e) {
      console.error("[prep]", e);
      return Response.json({ error: prepErrorSentence(e) }, { status: 502 });
    }
  }
  const results = await planAllPrep();
  const failed = results.filter((r) => r.error);
  if (failed.length && failed.length === results.length) return Response.json({ error: failed[0].error }, { status: 502 });
  return Response.json(results);
}
