"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ChartLine, Ellipsis, FlaskConical, FolderKanban, MessageSquare, PenLine, SquarePen } from "lucide-react";
import { ContentBoard } from "@/app/content/_components/ContentBoard";
import { askAssistant, useAssistantContext } from "@/components/assistant/store";
import { EntityForm } from "@/components/EntityForm";
import { openPalette, usePageCommands, type PaletteCommand } from "@/components/shell/CommandPalette";
import { usePanel } from "@/components/shell/Inspector";
import { NewParam } from "@/components/shell/NewParam";
import { Button, buttonClass, DemotePrimary, IconButton } from "@/components/ui/Button";
import { Menu } from "@/components/ui/Menu";
import { HeaderBar, SubBar } from "@/components/ui/PageHeader";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { Tabs } from "@/components/ui/Tabs";
import { useData } from "@/lib/client";
import { useShortcut } from "@/lib/keys";
import type { ContentItem, Experiment, Goal, Metric, Project, ScoredTask, Task } from "@/lib/types";
import { setProjectStatus } from "../_components/actions";
import { AskMenu } from "@/components/assistant/AskMenu";
import { DecisionsTab } from "../_components/DecisionsTab";
import { ExperimentsTab } from "../_components/ExperimentsTab";
import { CoursesTab, SkillsTab } from "../_components/KindTabs";
import { CANVAS_BODY, LIST_BODY } from "../_components/layout";
import { MetricsTab, RANGES, type Range } from "../_components/MetricsTab";
import { OverviewTab } from "../_components/OverviewTab";
import {
  DECISION_TYPES,
  DECISION_WEIGHT,
  decisionFields,
  experimentAsk,
  experimentFields,
  inProject,
  isOpenTask,
  projectFields,
  seriesOf,
  whatMattersAsk,
} from "../_components/project";
import { ProjectMenuItems } from "../_components/ProjectMenu";
import { TasksTab } from "../_components/TasksTab";
import { usePhone } from "@/lib/usePhone";
import { useQueryParam, useQueryString } from "@/lib/queryParam";
import { readingsUrl, workspaceUrl, type WorkspaceData } from "../_components/workspace";

/*
 * /projects/[id] (§5.6): run one project. Know its state, start the next step, log evidence and
 * keep decisions; the assistant reads the same workspace. List width with tabs; the Content tab
 * breaks out to the full canvas.
 */

const TAB_IDS = ["overview", "tasks", "metrics", "experiments", "decisions", "content", "courses", "skills"] as const;
type TabId = (typeof TAB_IDS)[number];
const KIND_TAB: Record<string, { id: TabId; label: string }> = {
  content: { id: "content", label: "Content" },
  university: { id: "courses", label: "Courses" },
  learning: { id: "skills", label: "Skills" },
};

type Form = { kind: "project" } | { kind: "experiment"; initial: Partial<Experiment> } | { kind: "decision" } | null;

const PANEL_ID = "project-tab";

export function Workspace({ id, initialName = null }: { id: number; initialName?: string | null }) {
  const router = useRouter();
  const phone = usePhone();
  const ws = useData<WorkspaceData>(workspaceUrl(id));
  const ranked = useData<ScoredTask[]>("/api/tasks/ranked");
  const readings = useData<Metric[]>(readingsUrl(id));
  const goals = useData<Goal[]>("/api/data/goals").data;
  const content = useData<ContentItem[]>("/api/data/content_items").data;
  // The name from the shared project list (the sidebar's), else the one the server resolved, so the
  // header never waits for the workspace or flashes a placeholder word.
  const cachedName = useData<Project[]>("/api/data/projects").data?.find((x) => x.id === id)?.name ?? initialName;
  const [tab, setTab] = useQueryParam<TabId>("tab", TAB_IDS, "overview");
  const [metric, setMetric] = useQueryString("metric");
  const [range, setRange] = useQueryParam<Range>("range", RANGES, "4w");
  const [form, setForm] = useState<Form>(null);
  // Log reading from the palette or the phone ⋯ opens the Metrics tab's popover, not just the tab.
  const [logging, setLogging] = useState(false);
  // Law 3 (§1): an open Inspector carries its own primary, so the tab's (Up next's Start, Log
  // reading, New experiment, Add) steps down to secondary while it is open, as the header's does.
  const panelOpen = usePanel().kind != null;
  const p = ws.data?.project ?? null;
  useAssistantContext(p?.name);

  // Ranked open tasks, as rows inside this project show them (scored, without the goal reason).
  // Until the ranked list arrives, the workspace's own open tasks stand in (unranked, no reasons).
  const openTasks = useMemo<ScoredTask[]>(() => {
    if (!ws.data) return [];
    const source: Task[] = ranked.data ? ranked.data.filter((t) => t.project_id === id) : ws.data.tasks;
    return source.filter(isOpenTask).map(inProject);
  }, [ws.data, ranked.data, id]);

  const closeForm = () => setForm(null);

  const kindTab = p ? KIND_TAB[p.kind] : undefined;
  const active: TabId =
    tab === "content" || tab === "courses" || tab === "skills" ? (kindTab?.id === tab ? tab : "overview") : tab;

  const newTask = () => p && openPalette({ mode: "new-task", defaults: { project_id: p.id, goal_id: p.goal_id } });
  const newExperiment = () =>
    p && setForm({ kind: "experiment", initial: { project_id: p.id, kind: "validation", status: "planned" } });
  const openTab = (next: "tasks" | "metrics" | "experiments" | "decisions", name?: string) => {
    if (name) setMetric(name);
    setTab(next);
    document.getElementById("content")?.scrollTo({ top: 0 });
  };

  useShortcut("page", "c", () => void newTask(), { label: "New task in this project", enabled: Boolean(p) });

  const commands = useMemo<PaletteCommand[]>(() => {
    if (!p) return [];
    const group = "This project" as const;
    const ask = "Ask the assistant" as const;
    return [
      {
        id: "project-task",
        group,
        label: "New task",
        icon: SquarePen,
        kbd: "c",
        run: () => openPalette({ mode: "new-task", defaults: { project_id: p.id, goal_id: p.goal_id } }),
      },
      {
        id: "project-reading",
        group,
        label: "Log reading",
        icon: ChartLine,
        run: () => {
          setTab("metrics");
          setLogging(true);
        },
      },
      { id: "project-edit", group, label: "Edit details", icon: PenLine, run: () => setForm({ kind: "project" }) },
      {
        id: "project-archive",
        group,
        label: p.status === "archived" ? "Restore project" : "Archive project",
        icon: Archive,
        run: () => setProjectStatus(p, p.status === "archived" ? "active" : "archived"),
      },
      {
        id: "create:experiment",
        group: "Create",
        label: "New experiment",
        icon: FlaskConical,
        run: () => setForm({ kind: "experiment", initial: { project_id: p.id, kind: "validation", status: "planned" } }),
      },
      {
        id: "create:decision",
        group: "Create",
        label: "Record decision",
        icon: PenLine,
        keywords: ["lesson"],
        run: () => setForm({ kind: "decision" }),
      },
      {
        id: "project-ask-week",
        group: ask,
        label: "What matters this week",
        icon: MessageSquare,
        ask: true,
        run: () => askAssistant(whatMattersAsk(p)),
      },
      {
        id: "project-ask-experiment",
        group: ask,
        label: "Suggest an experiment",
        icon: FlaskConical,
        ask: true,
        run: () => askAssistant(experimentAsk(p)),
      },
    ];
  }, [p, setTab]);
  usePageCommands(commands, { context: p ? `Project: ${p.name}` : undefined });

  // A 404 (deleted, or a stale link) is a state, not a failure: Retry could never bring it back.
  if (ws.errorStatus === 404) return <NotFound />;

  if (!p) {
    return ws.error ? (
      <>
        <HeaderBar breadcrumb={[{ label: "Projects", href: "/projects" }]} title={cachedName ?? "Project"} />
        <div className={LIST_BODY}>
          <ErrorRow message="Couldn't load this project." detail={ws.error} onRetry={() => void ws.reload()} />
        </div>
      </>
    ) : (
      <WorkspaceSkeleton name={cachedName} />
    );
  }

  const data = ws.data!;
  const top = openTasks.find((t) => !t.blocked) ?? openTasks[0] ?? null;
  const decisions = data.memories.filter((m) => m.type in DECISION_TYPES);
  const series = readings.data ? seriesOf(readings.data) : [];

  const tabs = [
    { value: "overview" as const, label: "Overview" },
    // Counts only when there is something to count: a new project's tabs carry no zeros, and
    // readings still loading (or failed) never read as "Metrics 0".
    { value: "tasks" as const, label: "Tasks", count: openTasks.length || undefined },
    { value: "metrics" as const, label: "Metrics", count: series.length || undefined },
    { value: "experiments" as const, label: "Experiments", count: data.experiments.length || undefined },
    { value: "decisions" as const, label: "Decisions", count: decisions.length || undefined },
    ...(kindTab
      ? [
          {
            value: kindTab.id,
            label: kindTab.label,
            count:
              kindTab.id === "content" ? (content ?? []).filter((c) => c.project_id === p.id).length || undefined : undefined,
          },
        ]
      : []),
  ];

  const actions = phone ? undefined : (
    <>
      <AskMenu prompts={[whatMattersAsk(p), experimentAsk(p)]} />
      <Menu label="Project actions" placement="bottom-end" trigger={<IconButton icon={Ellipsis} label="Project actions" />}>
        <ProjectMenuItems
          project={p}
          editLabel="Edit details…"
          ask={false}
          statuses={false}
          onEdit={() => setForm({ kind: "project" })}
          onDeleted={() => router.push("/projects")}
        />
      </Menu>
      <Button kbd="c" onClick={() => void newTask()}>
        New task
      </Button>
    </>
  );

  return (
    <>
      <HeaderBar breadcrumb={[{ label: "Projects", href: "/projects" }]} title={p.name} actions={actions} />
      <SubBar>
        <Tabs
          label="Project sections"
          value={active}
          items={tabs}
          onChange={setTab}
          panelId={PANEL_ID}
        />
      </SubBar>
      <div
        id={PANEL_ID}
        role="tabpanel"
        aria-label={tabs.find((t) => t.value === active)?.label}
        className={active === "content" ? CANVAS_BODY : LIST_BODY}
      >
        <DemotePrimary when={panelOpen}>
          {active === "overview" && (
            <OverviewTab
              project={p}
              open={openTasks}
              top={top}
              tasks={data.tasks}
              readings={readings.data}
              experiments={data.experiments}
              memories={decisions}
              onTab={openTab}
              onNewExperiment={newExperiment}
              onEditExperiment={(e) => setForm({ kind: "experiment", initial: e })}
            />
          )}
          {active === "tasks" && <TasksTab project={p} open={openTasks} tasks={data.tasks} />}
          {active === "metrics" && (
            <MetricsTab
              project={p}
              readings={readings.data}
              error={readings.error}
              onRetry={() => void readings.reload()}
              metric={metric}
              onMetric={setMetric}
              range={range}
              onRange={setRange}
              logging={logging}
              onLogging={setLogging}
            />
          )}
          {active === "experiments" && (
            <ExperimentsTab
              project={p}
              experiments={data.experiments}
              onNew={newExperiment}
              onEdit={(e) => setForm({ kind: "experiment", initial: e })}
            />
          )}
          {active === "decisions" && <DecisionsTab project={p} memories={decisions} />}
          {active === "content" && (
            <ContentBoard projectId={p.id} onAllPublished={() => router.push(`/content?view=published&project=${p.id}`)} />
          )}
          {active === "courses" && <CoursesTab projectId={p.id} />}
          {active === "skills" && <SkillsTab projectId={p.id} />}
        </DemotePrimary>
      </div>

      {form?.kind === "project" && (
        <EntityForm table="projects" title="Edit project" fields={projectFields(goals ?? [])} initial={p} onClose={closeForm} />
      )}
      {form?.kind === "experiment" && (
        <EntityForm
          table="experiments"
          title={form.initial.id ? "Edit experiment" : "New experiment"}
          fields={experimentFields()}
          initial={form.initial}
          onClose={closeForm}
        />
      )}
      {form?.kind === "decision" && (
        <EntityForm
          table="memories"
          title="Record decision"
          fields={decisionFields()}
          initial={{ type: "decision", importance: DECISION_WEIGHT, source: "user", project_id: p.id }}
          submitLabel="Record decision"
          onClose={closeForm}
        />
      )}
      {/* The palette's Create items for experiments and decisions land here as ?new=…, read once the
          project is loaded, since a new experiment is created in it. */}
      <NewParam
        onNew={(kind) => {
          if (kind === "experiment") setForm({ kind: "experiment", initial: { project_id: p.id, kind: "validation", status: "planned" } });
          else if (kind === "decision") setForm({ kind: "decision" });
        }}
      />
    </>
  );
}

function NotFound() {
  return (
    <div className={LIST_BODY}>
      <EmptyState
        as="h1"
        icon={FolderKanban}
        title="Project not found."
        body="It may have been deleted."
        action={
          <Link href="/projects" data-touch="" className={buttonClass()}>
            Back to Projects
          </Link>
        }
        className="pt-10"
      />
    </div>
  );
}

/**
 * The header, tabs and overview at their final size while the workspace loads. Without a name yet
 * (the route's static shell) the title stays empty rather than flashing a placeholder word.
 */
export function WorkspaceSkeleton({ name }: { name?: string | null }) {
  return (
    <>
      <HeaderBar breadcrumb={[{ label: "Projects", href: "/projects" }]} title={name ?? ""} />
      <SubBar>
        <div aria-hidden className="flex gap-5">
          {[64, 44, 56, 76, 64].map((w, i) => (
            <Skeleton key={i} className="h-4" style={{ width: w }} />
          ))}
        </div>
      </SubBar>
      <div className={LIST_BODY} aria-hidden>
        <Skeleton className="h-5 w-80 max-w-full" />
        <Skeleton className="mt-4 h-5 w-[min(560px,100%)]" />
        <div className="mt-8 grid gap-12 lg:grid-cols-[7fr_5fr]">
          <div>
            <Skeleton className="mb-3 h-5 w-16" />
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="mt-10 mb-3 h-5 w-24" />
            <Skeleton className="h-13 w-full" />
          </div>
          <div>
            <Skeleton className="mb-3 h-5 w-40" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="mt-1 h-10 w-full" />
          </div>
        </div>
      </div>
    </>
  );
}

