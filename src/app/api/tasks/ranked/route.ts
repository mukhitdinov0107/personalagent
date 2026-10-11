import { connection } from "next/server";
import { ensurePrepFresh } from "@/lib/prep";
import { scoreTasks } from "@/lib/priority";
import { rankingInputs } from "@/lib/profile";

export async function GET() {
  await connection();
  ensurePrepFresh(); // rolling prep without the scheduler: at most once an hour
  const { availableMin, energy } = rankingInputs();
  return Response.json(scoreTasks({ availableMin, energy }));
}
