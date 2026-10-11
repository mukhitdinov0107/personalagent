import { connection } from "next/server";
import { feedResponse } from "@/lib/feed-token";

/**
 * Subscribe to this URL from a calendar app on this computer to see the OS's plan blocks. In LAN
 * mode it needs the unlock cookie like every page; another device subscribes at the private
 * address, /api/calendar/feed/<token> (Calendar's Subscribe dialog shows it).
 */
export async function GET() {
  await connection();
  return feedResponse();
}
