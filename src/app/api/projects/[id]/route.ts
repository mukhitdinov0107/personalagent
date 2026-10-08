import { connection } from "next/server";
import { projectWorkspace } from "@/lib/workspace";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const ws = projectWorkspace(Number((await params).id));
  return ws ? Response.json(ws) : Response.json({ error: "not found" }, { status: 404 });
}
