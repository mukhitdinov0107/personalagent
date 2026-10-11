import { readJson, toId } from "@/lib/http";
import * as repo from "@/lib/repo";

type Ctx = { params: Promise<{ table: string; id: string }> };

async function resolve(ctx: Ctx) {
  const { table, id } = await ctx.params;
  if (!(repo.TABLES as string[]).includes(table)) return null;
  return { table: table as repo.Table, id: toId(id) };
}

export async function PATCH(req: Request, ctx: Ctx) {
  const r = await resolve(ctx);
  if (!r) return Response.json({ error: "unknown table" }, { status: 404 });
  if (r.id === null) return Response.json({ error: "not found" }, { status: 404 });
  const body = await readJson(req);
  if (body instanceof Response) return body;
  try {
    const row = repo.updateEntity(r.table, r.id, body);
    if (!row) return Response.json({ error: "not found" }, { status: 404 });
    return Response.json(row);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const r = await resolve(ctx);
  if (!r) return Response.json({ error: "unknown table" }, { status: 404 });
  if (r.id === null) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json({ deleted: repo.remove(r.table, r.id) });
}
