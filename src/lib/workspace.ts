import { list, get } from "./repo";
import type { Experiment, Memory, Metric, Project, Task } from "./types";

/** Everything for one project workspace: product backlog, business metrics, experiments, strategy. */
export function projectWorkspace(id: number) {
  const project = get<Project>("projects", id);
  if (!project) return null;
  const tasks = list<Task>("tasks", "project_id = ?", [id], "CASE status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 ELSE 2 END, priority ASC, id DESC");
  const metrics = list<Metric>("metrics", "project_id = ?", [id], "date ASC, id ASC");
  const series = new Map<string, { date: string; value: number }[]>();
  for (const m of metrics) series.set(m.name, [...(series.get(m.name) ?? []), { date: m.date, value: m.value }]);
  const metricSummary = [...series.entries()].map(([name, pts]) => {
    const latest = pts[pts.length - 1];
    const prev = pts.length > 1 ? pts[pts.length - 2] : null;
    return { name, latest: latest.value, date: latest.date, change: prev ? latest.value - prev.value : null, points: pts };
  });
  return {
    project,
    tasks,
    metrics: metricSummary,
    experiments: list<Experiment>("experiments", "project_id = ?", [id], "CASE status WHEN 'running' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, id DESC"),
    memories: list<Memory>("memories", "project_id = ?", [id], "created_at DESC"),
  };
}
