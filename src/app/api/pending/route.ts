import { connection } from "next/server";
import { db } from "@/lib/db";

/** At most this many ids per read: a thread shows the last 100 turns. */
const MAX_IDS = 200;

/**
 * How queued changes stand, for the receipts in the assistant's thread (§4.19): GET
 * /api/pending?ids=3,4 gives [{id, status}] with status pending, approved, rejected, failed
 * (approved, but it failed as it ran), undone or withdrawn. An id that no longer exists is left out.
 */
export async function GET(req: Request) {
  await connection();
  const ids = [
    ...new Set(
      (new URL(req.url).searchParams.get("ids") ?? "")
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isSafeInteger(n) && n > 0),
    ),
  ].slice(0, MAX_IDS);
  if (!ids.length) return Response.json([]);
  const rows = db()
    .prepare(`SELECT id, status FROM pending_actions WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY id`)
    .all(...ids) as { id: number; status: string }[];
  return Response.json(rows);
}
