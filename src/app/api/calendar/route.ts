import { connection } from "next/server";
import { ensureClasses } from "@/lib/classes";
import { db } from "@/lib/db";
import { list } from "@/lib/repo";
import type { Assessment, CalendarEvent, CalendarSource, Course, PlanBlock, Task } from "@/lib/types";

/** Everything time-bound in [from, to): events, saved plan blocks, task deadlines, assessments. */
export async function GET(req: Request) {
  await connection();
  const url = new URL(req.url);
  const from = url.searchParams.get("from")!;
  const to = url.searchParams.get("to")!;
  if (!from || !to) return Response.json({ error: "from and to required" }, { status: 400 });
  ensureClasses(); // classes made from course schedules, up to date with them (lib/classes)
  const plans = (db().prepare(`SELECT date, blocks FROM plans WHERE date >= ? AND date < ?`).all(from, to) as { date: string; blocks: string }[]).map(
    (p) => ({ date: p.date, blocks: JSON.parse(p.blocks) as PlanBlock[] }),
  );
  const courses = new Map(list<Course>("courses").map((c) => [c.id, c]));
  return Response.json({
    events: list<CalendarEvent>("events", "start_at >= ? AND start_at < ?", [from, to], "start_at ASC"),
    plans,
    tasks: list<Task>("tasks", "status IN ('todo','in_progress') AND deadline >= ? AND deadline < ?", [from, to], "deadline ASC"),
    assessments: list<Assessment>("assessments", "due_at >= ? AND due_at < ?", [from, to], "due_at ASC").map((a) => ({
      ...a,
      course: courses.get(a.course_id)?.code ?? courses.get(a.course_id)?.name ?? null,
    })),
    sources: list<CalendarSource>("calendar_sources", "1=1", [], "id ASC"),
  });
}
