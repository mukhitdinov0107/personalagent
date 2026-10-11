import { connection } from "next/server";
import { readJson } from "@/lib/http";
import { finishIntake, getIntake, INTAKE_TOPICS, skipIntake, startIntake } from "@/lib/onboarding";
import { DEFAULT_PROFILE, getProfile } from "@/lib/profile";
import * as repo from "@/lib/repo";
import type { Course, Goal, Memory, Project } from "@/lib/types";

/** The setup interview and everything it has filed so far, for /welcome's "What it knows" column. */
export async function GET() {
  await connection();
  const intake = getIntake();
  // SQLite's datetime('now') format, so memories filed during this interview compare as text.
  const since = intake.started_at ? intake.started_at.slice(0, 19).replace("T", " ") : null;
  return Response.json({
    intake,
    topics: INTAKE_TOPICS,
    profile: getProfile(),
    // What it knows shows hours and focus as facts only once they differ from these or the interview asked.
    defaults: DEFAULT_PROFILE,
    goals: repo.list<Goal>("goals", "status = 'active'", [], "priority ASC, id ASC"),
    projects: repo.list<Project>("projects", "status = 'active'", [], "priority ASC, id ASC"),
    courses: repo.list<Course>("courses", "1=1", [], "name ASC"),
    memories: (since
      ? repo.list<Memory>("memories", "created_at >= ? AND course_id IS NULL", [since], "id DESC")
      : repo.list<Memory>("memories", "course_id IS NULL", [], "id DESC")
    ).slice(0, 40),
  });
}

/** { action: "start" | "skip" | "finish" }. Start on a finished or skipped interview runs it again. */
export async function POST(req: Request) {
  const body = await readJson(req, { optional: true });
  if (body instanceof Response) return body;
  const { action } = body;
  if (action === "start") return Response.json(startIntake());
  if (action === "skip") return Response.json(skipIntake());
  if (action === "finish") return Response.json(finishIntake());
  return Response.json({ error: "unknown action" }, { status: 400 });
}
