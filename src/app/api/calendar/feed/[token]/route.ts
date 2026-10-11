import { connection } from "next/server";
import { feedResponse, isFeedToken } from "@/lib/feed-token";

/**
 * The export feed at its private address, for a calendar app on another device: in LAN mode
 * lib/guard lets this path through without the unlock cookie, so the token is the only key. A
 * wrong or replaced token gets a plain 404, never the feed.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  await connection();
  if (!isFeedToken((await params).token)) return Response.json({ error: "not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return feedResponse();
}
