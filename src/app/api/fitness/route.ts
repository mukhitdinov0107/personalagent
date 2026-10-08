import { connection } from "next/server";
import { fitnessSummary } from "@/lib/fitness";

export async function GET() {
  await connection();
  return Response.json(fitnessSummary());
}
