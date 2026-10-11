import { connection } from "next/server";
import { listOrder, listQuery } from "@/lib/data-query";
import { badRequest, readJson } from "@/lib/http";
import * as repo from "@/lib/repo";
import { tidyImports } from "@/lib/syllabus-rules";

function table(t: string): repo.Table | null {
  return (repo.TABLES as string[]).includes(t) ? (t as repo.Table) : null;
}

export async function GET(req: Request, { params }: { params: Promise<{ table: string }> }) {
  await connection();
  const t = table((await params).table);
  if (!t) return Response.json({ error: "unknown table" }, { status: 404 });
  // The one-time tidy of earlier syllabus imports runs before any page lists what it changes, so
  // Memory or University never shows a count that moves once Today is opened (lib/syllabus-rules).
  if (t === "memories" || t === "assessments" || t === "courses") tidyImports();
  // Filters from the query string (lib/data-query): known columns, ids, limit, and for tasks
  // done_since and latest_done, so a page loads the rows it shows rather than the whole table.
  const query = listQuery(t, new URL(req.url).searchParams);
  if ("error" in query) return badRequest(query.error);
  const order = listOrder(t);
  return Response.json(repo.list(t, query.where, query.values, query.limit ? `${order} LIMIT ${query.limit}` : order));
}

export async function POST(req: Request, { params }: { params: Promise<{ table: string }> }) {
  const t = table((await params).table);
  if (!t) return Response.json({ error: "unknown table" }, { status: 404 });
  const body = await readJson(req);
  if (body instanceof Response) return body;
  try {
    const row = repo.createEntity(t, body);
    return Response.json(row, { status: 201 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
