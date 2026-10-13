import { connection } from "next/server";
import { badRequest, readJson } from "@/lib/http";
import { fitsRange, FOCUS_GOAL_RANGE, momentum, saveMomentumGoals, TASK_GOAL_RANGE, type MomentumGoals } from "@/lib/momentum";

/** The Mac app's streak and daily rings (lib/momentum). */
export async function GET() {
  await connection();
  return Response.json(momentum());
}

/** The daily targets, {focus_min?, tasks?}: whole numbers, each kept unless given. Answers with the new momentum. */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (body instanceof Response) return body;
  const { focus_min, tasks } = body;
  if (focus_min === undefined && tasks === undefined) return badRequest("Nothing to change. Send a daily focus goal, a task goal or both.");
  if (focus_min !== undefined && !fitsRange(focus_min, FOCUS_GOAL_RANGE))
    return badRequest(`The daily focus goal must be a whole number of minutes from ${FOCUS_GOAL_RANGE[0]} to ${FOCUS_GOAL_RANGE[1]}.`);
  if (tasks !== undefined && !fitsRange(tasks, TASK_GOAL_RANGE))
    return badRequest(`The daily task goal must be a whole number from ${TASK_GOAL_RANGE[0]} to ${TASK_GOAL_RANGE[1]}.`);
  const patch: Partial<MomentumGoals> = {};
  if (fitsRange(focus_min, FOCUS_GOAL_RANGE)) patch.focusMin = focus_min;
  if (fitsRange(tasks, TASK_GOAL_RANGE)) patch.tasks = tasks;
  saveMomentumGoals(patch);
  return Response.json(momentum());
}
