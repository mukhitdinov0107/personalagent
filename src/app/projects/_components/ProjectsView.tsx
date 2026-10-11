"use client";

import { useMemo, useState } from "react";
import { FolderKanban } from "lucide-react";
import { EntityForm } from "@/components/EntityForm";
import { usePageCommands, type PaletteCommand } from "@/components/shell/CommandPalette";
import { NewParam } from "@/components/shell/NewParam";
import { Button } from "@/components/ui/Button";
import { HeaderBar, SubBar } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { fmtDuration, parseUtc } from "@/lib/format";
import { projectHealth } from "@/lib/health";
import { useShortcut } from "@/lib/keys";
import { projectDoneUrl } from "@/lib/task-cache";
import type { ContentItem, Goal, Metric, Project, ScoredTask, Task } from "@/lib/types";
import {
  NEW_PROJECT,
  DECISION_WEIGHT,
  decisionFields,
  experimentFields,
  fmtMetric,
  fmtMetricDelta,
  inProject,
  isClosedProject,
  isOpenTask,
  keyMetric,
  metricLabel,
  nextPublishLine,
  projectFields,
  seriesOf,
  upNextReasons,
} from "./project";
import { PROJECT_GRID, ProjectRow, type ProjectRowModel } from "./ProjectRow";
import { LIST_BODY } from "./layout";
import { usePhone } from "@/lib/usePhone";
import { useQueryParam } from "@/lib/queryParam";

/*
 * /projects (§5.5): portfolio triage. Which project needs me, what is its next step, and is it
 * moving. List template; rows open the workspace, Space or the hover chevron peeks the next steps.
 */

const TABS = ["active", "paused", "done"] as const;
type Tab = (typeof TABS)[number];
const inTab = (p: Project, tab: Tab) => (tab === "done" ? isClosedProject(p) : p.status === tab);

const DAY_MS = 86_400_000;

type Form = { kind: "project"; initial: Project | null } | { kind: "experiment" } | { kind: "decision" } | null;

export function ProjectsView() {
  const projects = useData<Project[]>("/api/data/projects");
  const goals = useData<Goal[]>("/api/data/goals");
  const ranked = useData<ScoredTask[]>("/api/tasks/ranked");
  const now = useNow(60_000);
  // Done tasks for "Last 7 days" and health: recent ones and each project's last (lib/task-cache).
  const tasks = useData<Task[]>(now ? projectDoneUrl(now) : null);
  const metrics = useData<Metric[]>("/api/data/metrics").data;
  const content = useData<ContentItem[]>("/api/data/content_items").data;
  const phone = usePhone();
  const [tab, setTab] = useQueryParam<Tab>("status", TABS, "active");
  const [form, setForm] = useState<Form>(null);
  const [expanded, setExpanded] = useState<number | null>(null);

  const closeForm = () => setForm(null);
  const newProject = () => setForm({ kind: "project", initial: null });

  useShortcut("page", "n", newProject, { label: "New project" });
  const commands = useMemo<PaletteCommand[]>(
    () => [
      {
        id: "create:project",
        group: "Create",
        label: "New project",
        icon: FolderKanban,
        kbd: "n",
        run: () => setForm({ kind: "project", initial: null }),
      },
    ],
    [],
  );
  usePageCommands(commands);

  const rows = useMemo<ProjectRowModel[] | null>(() => {
    if (!projects.data || !ranked.data || !tasks.data) return null;
    const goalById = new Map((goals.data ?? []).map((g) => [g.id, g]));
    const clock = now ?? new Date();
    return projects.data.map((p) => {
      const open = ranked.data!.filter((t) => t.project_id === p.id && isOpenTask(t)).map(inProject);
      const top = open.find((t) => !t.blocked) ?? open[0] ?? null;
      const done = tasks.data!.filter((t) => t.project_id === p.id && t.status === "done" && t.completed_at);
      const lastDoneAt =
        done.map((t) => t.completed_at!).sort((a, b) => parseUtc(b).getTime() - parseUtc(a).getTime())[0] ?? null;
      const done7 = done.filter((t) => clock.getTime() - parseUtc(t.completed_at!).getTime() < 7 * DAY_MS).length;

      let note = `${open.length} open`;
      if (p.kind === "startup") {
        const key = keyMetric(seriesOf((metrics ?? []).filter((m) => m.project_id === p.id)));
        if (key) {
          const [prev, latest] = key.readings.slice(-2).length === 2 ? key.readings.slice(-2) : [null, key.readings.at(-1)!];
          note = `${metricLabel(key.name)} ${fmtMetric(key.name, latest.value)}${prev ? `, ${fmtMetricDelta(key.name, latest.value - prev.value)}` : ""}`;
        }
      }

      // Reasons first (with the estimate when there is only one), then a content project's next
      // publish, then the estimate alone.
      const estimate = top?.estimate_min ? fmtDuration(top.estimate_min) : null;
      let reason = top && upNextReasons(top, null) ? upNextReasons(top, estimate) : "";
      if (top && !reason && p.kind === "content") reason = nextPublishLine(p.id, content, now) ?? "";
      if (top && !reason && estimate) reason = estimate;

      return {
        project: p,
        goal: p.goal_id ? (goalById.get(p.goal_id) ?? null) : null,
        open,
        top,
        reason,
        // A done or archived project has a status, not a health: no "On track" for stopped work.
        health: isClosedProject(p) ? null : projectHealth({ open, lastDoneAt, createdAt: p.created_at }, clock),
        done7,
        note,
      };
    });
  }, [projects.data, ranked.data, tasks.data, goals.data, metrics, content, now]);

  const counts = Object.fromEntries(TABS.map((t) => [t, (projects.data ?? []).filter((p) => inTab(p, t)).length])) as Record<
    Tab,
    number
  >;
  const visible = (rows ?? []).filter((r) => inTab(r.project, tab));
  const error = projects.error ?? ranked.error ?? tasks.error;
  const retry = () => void Promise.all([projects.reload(), ranked.reload(), tasks.reload()]);

  return (
    <>
      <HeaderBar
        title="Projects"
        actions={
          phone ? undefined : (
            <Button variant="primary" kbd="n" onClick={newProject}>
              New project
            </Button>
          )
        }
      />
      {projects.data?.length !== 0 && (
        <SubBar>
          <Segmented
            label="Project status"
            value={tab}
            onChange={setTab}
            options={TABS.map((t) => ({
              value: t,
              label: t === "active" ? "Active" : t === "paused" ? "Paused" : "Done",
              // The status counts live here, not again as a header readout. Counts only when there is
              // something to count (never a zero, nor one before the list has loaded or when it failed).
              count: counts[t] || undefined,
            }))}
          />
        </SubBar>
      )}
      <div className={LIST_BODY}>
        {error && !rows ? (
          <ErrorRow message="Couldn't load projects." detail={error} onRetry={retry} />
        ) : !rows ? (
          <ProjectsSkeleton />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={FolderKanban}
            title="No projects yet."
            body="A project groups tasks, metrics and decisions around one outcome."
            action={
              <Button kbd="n" onClick={newProject}>
                New project
              </Button>
            }
            className="pt-10"
          />
        ) : visible.length === 0 ? (
          <EmptyState size="section" title={tab === "paused" ? "No paused projects." : "No finished or archived projects."} />
        ) : (
          <div className="@container">
            <div
              aria-hidden
              className={cx(PROJECT_GRID, "-mx-3 h-8 items-center px-3 text-meta font-medium text-fg-3 max-md:hidden")}
            >
              <span className="pl-6">Project</span>
              {/* Finished and archived projects: what was left open in them, and their status. */}
              <span>{tab === "done" ? "Left open" : "Up next"}</span>
              <span>{tab === "done" ? "Status" : "Health"}</span>
              <span className="@max-[920px]:hidden">Last 7 days</span>
              <span className="@max-[920px]:hidden">Priority</span>
              <span />
            </div>
            <ul
              aria-label={`${tab === "active" ? "Active" : tab === "paused" ? "Paused" : "Finished"} projects`}
              className="flex flex-col gap-0.5"
            >
              {visible.map((model) => (
                <ProjectRow
                  key={model.project.id}
                  model={model}
                  expanded={expanded === model.project.id}
                  onToggle={() => setExpanded((id) => (id === model.project.id ? null : model.project.id))}
                  onEdit={() => setForm({ kind: "project", initial: model.project })}
                />
              ))}
            </ul>
          </div>
        )}
      </div>

      {form?.kind === "project" && (
        <EntityForm
          table="projects"
          title={form.initial ? "Edit project" : "New project"}
          fields={projectFields(goals.data ?? [])}
          initial={form.initial ?? NEW_PROJECT}
          onClose={closeForm}
        />
      )}
      {form?.kind === "experiment" && (
        <EntityForm
          table="experiments"
          title="New experiment"
          fields={experimentFields((projects.data ?? []).filter((p) => p.status === "active"))}
          initial={{ kind: "validation", status: "planned" }}
          onClose={closeForm}
        />
      )}
      {form?.kind === "decision" && (
        <EntityForm
          table="memories"
          title="Record decision"
          fields={decisionFields((projects.data ?? []).filter((p) => p.status === "active"))}
          initial={{ type: "decision", importance: DECISION_WEIGHT, source: "user" }}
          submitLabel="Record decision"
          onClose={closeForm}
        />
      )}
      {/* The palette's Create items and the phone ⋯ land here as ?new=project|experiment|decision. */}
      <NewParam
        onNew={(kind) => {
          if (kind === "project") setForm({ kind: "project", initial: null });
          else if (kind === "experiment") setForm({ kind: "experiment" });
          else if (kind === "decision") setForm({ kind: "decision" });
        }}
      />
    </>
  );
}

/** Four rows at their final height and column widths. */
export function ProjectsSkeleton() {
  return (
    <div className="@container" aria-hidden>
      <div className="h-8" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className={cx(PROJECT_GRID, "min-h-16 items-center max-md:hidden")}>
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="ml-6 h-3 w-36" />
          </div>
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-3/5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-14 @max-[920px]:hidden" />
          <Skeleton className="h-4 w-12 @max-[920px]:hidden" />
          <span />
        </div>
      ))}
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex min-h-13 flex-col justify-center gap-2 py-2 md:hidden">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-48" />
          <Skeleton className="h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

