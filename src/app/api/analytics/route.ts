import { connection } from "next/server";
import { analytics } from "@/lib/analytics";

export async function GET(req: Request) {
  await connection();
  // ?days= is 7 to 365; anything missing or not a number reads as 30 (NaN would throw in analytics).
  const asked = Number(new URL(req.url).searchParams.get("days") || NaN);
  const days = Number.isFinite(asked) ? Math.min(365, Math.max(7, Math.round(asked))) : 30;
  return Response.json(analytics(days));
}
