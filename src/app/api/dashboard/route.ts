import { connection } from "next/server";
import { buildSnapshot } from "@/lib/snapshot";

export async function GET() {
  await connection();
  return Response.json(buildSnapshot());
}
