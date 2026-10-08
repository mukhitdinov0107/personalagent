import { connection } from "next/server";
import { hasApiKey, MODEL } from "@/lib/ai/orchestrator";

export async function GET() {
  await connection();
  return Response.json({ hasApiKey: hasApiKey(), model: MODEL });
}
