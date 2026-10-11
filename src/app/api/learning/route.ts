import { connection } from "next/server";
import { learningBalance } from "@/lib/patterns";
import { list } from "@/lib/repo";
import type { Project, Resource, Skill, Task } from "@/lib/types";

export async function GET() {
  await connection();
  const projects = list<Project>("projects", "kind = 'learning'", [], "CASE status WHEN 'active' THEN 0 ELSE 1 END, priority ASC");
  const ids = projects.map((p) => p.id);
  const tasks = ids.length ? list<Task>("tasks", `project_id IN (${ids.map(() => "?").join(",")})`, ids, "status, priority, id") : [];
  // Building (time on build tasks) against consuming (time without a task, finished resources) over 14 days
  const balance = learningBalance(14);
  return Response.json({
    projects,
    tasks,
    skills: list<Skill>("skills", "1=1", [], "area, name"),
    resources: list<Resource>("resources", "1=1", [], "CASE status WHEN 'active' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END, id DESC"),
    balance,
  });
}
