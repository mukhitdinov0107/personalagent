import { connection } from "next/server";
import { spendSummary } from "@/lib/ai/usage";

/** The assistant's estimated spend today and this month (Settings › Assistant). */
export async function GET() {
  await connection();
  return Response.json(spendSummary());
}
