import { connection } from "next/server";
import { readJson } from "@/lib/http";
import { feedPath, newFeedPath, restoreFeedPath } from "@/lib/feed-token";

/**
 * The export feed's private address (lib/feed-token), for Calendar's Subscribe dialog. GET gives
 * { path }, made the first time. POST {} makes a new one, so the old address stops working;
 * POST { undo: true } brings back the one it replaced (409 when there is none).
 */
export async function GET() {
  await connection();
  return Response.json({ path: feedPath() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const body = await readJson(req, { optional: true });
  if (body instanceof Response) return body;
  if (body.undo === true) {
    const path = restoreFeedPath();
    return path ? Response.json({ path }) : Response.json({ error: "The earlier address can't be brought back." }, { status: 409 });
  }
  return Response.json({ path: newFeedPath() });
}
