import { connection } from "next/server";
import { habitDay, habitStatuses, setHabitDone } from "@/lib/habits";
import { badRequest, isId, readJson } from "@/lib/http";

export async function GET() {
  await connection();
  return Response.json(habitStatuses());
}

export async function POST(req: Request) {
  const body = await readJson(req);
  if (body instanceof Response) return body;
  if (!isId(body.habit_id) || typeof body.done !== "boolean") return badRequest("Say which habit and whether it's done.");
  if (body.date != null && !(typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date))) return badRequest("Give the day as YYYY-MM-DD.");
  const { habit_id, date, done } = body as { habit_id: number; date?: string; done: boolean };
  // No day named: the day that holds now, so a check-in before the rollover counts for the evening before.
  setHabitDone(habit_id, date ?? habitDay(), done);
  return Response.json(habitStatuses());
}
