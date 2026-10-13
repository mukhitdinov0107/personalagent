import { connection } from "next/server";
import { glance } from "@/lib/glance";

/** What now, for the Mac app's menu bar and notch island (lib/glance). Reads only. */
export async function GET() {
  await connection();
  return Response.json(glance());
}
