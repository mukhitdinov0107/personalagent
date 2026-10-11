"use client";

import { ArrowDownRight, ArrowUpRight, Plus } from "lucide-react";
import { openTaskComposer } from "@/components/task/TaskComposer";
import { TaskList, TaskRow } from "@/components/task/TaskRow";
import { Sparkline } from "@/components/charts/Sparkline";
import { Button } from "@/components/ui/Button";
import { Icon, StatusCircle } from "@/components/ui/glyphs";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { StatLine } from "@/components/ui/Stats";
import { cx, focusRing } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { fmtDuration, monthDay, parseUtc, pluralize } from "@/lib/format";
import type { Experiment, Memory, Metric, Project, ScoredTask, Task } from "@/lib/types";
import { secondPerson } from "@/lib/voice";
import { InlineText } from "@/components/ui/InlineText";
import { LogReading } from "./LogReading";
import { DECISION_TYPES, fmtMetric, fmtPercentChange, isClosedProject, metricDirection, metricLabel, seriesOf, type Series } from "./project";
import { Properties } from "./Properties";
import { UpNext } from "./UpNext";
import { updateProject } from "./actions";

const DAY_MS = 86_400_000;
/** "Oct 1" for a stored day or SQLite timestamp (from @/lib/format). */
export { monthDay };

/** A text button that reads like a link ("All tasks", "All experiments"). */
export function TextLink({ children, onClick, className }: { children: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      data-touch=""
      onClick={onClick}
      className={cx(
        "shrink-0 rounded-sm text-ui text-fg-2 hover:text-fg hover:underline max-md:flex max-md:h-11 max-md:items-center",
        focusRing,
        className,
      )}
    >
      {children}
    </button>
  );
}

type Stats = { stats?: { byProject?: { project: string; completed: number; minutes: number }[] } };

export type OverviewProps = {
  project: Project;
  open: ScoredTask[];
  top: ScoredTask | null;
  tasks: Task[];
  readings: Metric[] | null;
  experiments: Experiment[];
  memories: Memory[];
  onTab: (tab: "tasks" | "metrics" | "experiments" | "decisions", metric?: string) => void;
  onNewExperiment: () => void;
  onEditExperiment: (e: Experiment) => void;
};

/**
 * Overview (§5.6): description and properties, then 7/12 for doing (Up next, open tasks, the last
 * 7 days) and 5/12 for evidence (metrics, experiments, the latest decision).
 */
export function OverviewTab({
  project: p,
  open,
  top,
  tasks,
  readings,
  experiments,
  memories,
  onTab,
  onNewExperiment,
  onEditExperiment,
}: OverviewProps) {
  const now = useNow(60_000);
  const week = useData<Stats>("/api/dashboard").data?.stats?.byProject?.find((r) => r.project === p.name);
  const rest = open.filter((t) => t.id !== top?.id);
  const closed = isClosedProject(p);
  const clock = now?.getTime() ?? 0;
  const done7 = tasks.filter(
    (t) => t.status === "done" && t.completed_at && clock - parseUtc(t.completed_at).getTime() < 7 * DAY_MS,
  ).length;
  const addTask = () => openTaskComposer({ defaults: { project_id: p.id, goal_id: p.goal_id } });
  const focused = week?.minutes ?? 0;
  // "All tasks" and the last 7 days' facts (rolling, like the Projects table's column, §6.3); they
  // drop out while there are none.
  const footer = (
    <div className="mt-2 flex items-center justify-between gap-4 max-md:flex-col max-md:items-start max-md:gap-0">
      <TextLink onClick={() => onTab("tasks")}>{rest.length > 5 ? `All ${pluralize(open.length, "task")}` : "All tasks"}</TextLink>
      {(done7 > 0 || focused > 0) && (
        <StatLine
          label="Last 7 days"
          items={[
            { value: done7, label: "done" },
            { value: fmtDuration(focused, "sentence"), label: "focused" },
          ]}
        />
      )}
    </div>
  );

  return (
    <>
      <InlineText
        key={`description-${p.id}`}
        value={p.description ?? ""}
        label="Description"
        placeholder="Add a description…"
        onSave={(text) => void updateProject(p, { description: text.trim() || null })}
        className="max-w-[68ch] text-reading text-fg-2 max-md:text-input-touch"
      />
      <Properties project={p} className="mt-2" />

      <div className="@container mt-8">
        <div className="grid gap-x-12 gap-y-10 @min-[880px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div className="min-w-0">
            <section aria-labelledby="up-next">
              {/* A done or archived project's open work is shelved, not up next (§5.5, §5.6). */}
              <SectionHeader id="up-next" title={closed ? "Left open" : "Up next"} />
              <UpNext project={p} top={top} />
              {top && rest.length === 0 && <div className="mt-1">{footer}</div>}
            </section>

            {/* The rest of the open tasks. No count: the Tasks tab carries it, and this list leaves out Up next. */}
            {rest.length > 0 && (
              <section aria-labelledby="open-tasks" className="mt-10">
                <SectionHeader
                  id="open-tasks"
                  title="Open tasks"
                  action={
                    <Button variant="ghost" size="sm" icon={Plus} flush="end" onClick={addTask}>
                      Add task
                    </Button>
                  }
                />
                <TaskList label="Open tasks" startable={!closed}>
                  {rest.slice(0, 5).map((t) => (
                    <TaskRow key={t.id} task={t} density="comfortable" showContext={false} />
                  ))}
                </TaskList>
                {footer}
              </section>
            )}
          </div>

          <aside aria-label="Evidence" className="flex min-w-0 flex-col gap-10">
            <MetricsSummary project={p} readings={readings} onOpen={(name) => onTab("metrics", name)} />
            <ExperimentsSummary
              experiments={experiments}
              onAll={() => onTab("experiments")}
              onNew={onNewExperiment}
              onEdit={onEditExperiment}
            />
            <LatestDecision memories={memories} onAll={() => onTab("decisions")} />
          </aside>
        </div>
      </div>
    </>
  );
}

// ---------- Metrics ----------

const WINDOW_DAYS = 28;

function MetricsSummary({
  project: p,
  readings,
  onOpen,
}: {
  project: Project;
  readings: Metric[] | null;
  onOpen: (name: string) => void;
}) {
  const series = readings ? seriesOf(readings) : [];
  const names = [...series].sort((a, b) => b.readings.length - a.readings.length).map((s) => s.name);
  const logButton = (
    <Button variant="ghost" size="sm" flush="end">
      Log reading
    </Button>
  );
  const latest = Object.fromEntries(series.map((s) => [s.name, s.readings.at(-1)!.value]));
  return (
    <section aria-labelledby="metrics-summary">
      <SectionHeader
        id="metrics-summary"
        title={series.length ? "Metrics, last 4 weeks" : "Metrics"}
        action={series.length ? <LogReading projectId={p.id} names={names} latest={latest} trigger={logButton} /> : undefined}
      />
      {readings === null ? (
        <div className="h-20" />
      ) : series.length === 0 ? (
        <div className="flex flex-col items-start gap-1">
          <p className="text-ui text-fg-3">No readings yet. Log the number this project is judged by, such as users or revenue.</p>
          <LogReading
            projectId={p.id}
            names={names}
            trigger={
              <Button variant="ghost" size="sm" icon={Plus} flush="start">
                Log reading
              </Button>
            }
          />
        </div>
      ) : (
        // One set of tracks for every row (a subgrid), so the sparklines share both ends and the
        // change column is as wide as its widest entry. The edge tracks hold the rows' 8px padding.
        <ul className="-mx-2 grid grid-cols-[minmax(0,96px)_minmax(0,72px)_minmax(48px,1fr)_auto] gap-x-3 gap-y-0.5">
          {series.map((s) => (
            <MetricRow key={s.name} series={s} onOpen={() => onOpen(s.name)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function MetricRow({ series, onOpen }: { series: Series; onOpen: () => void }) {
  const { name, readings } = series;
  const latest = readings.at(-1)!;
  const previous = readings.length > 1 ? readings.at(-2)! : null;
  const from = new Date(new Date(`${latest.date}T12:00`).getTime() - WINDOW_DAYS * DAY_MS);
  const recent = readings.filter((r) => new Date(`${r.date}T12:00`) >= from);
  const change = previous ? fmtPercentChange(latest.value, previous.value) : null;
  const diff = previous ? latest.value - previous.value : 0;
  const good = metricDirection(name) === "up" ? diff > 0 : diff < 0;
  return (
    <li className="col-span-4 grid grid-cols-subgrid">
      <button
        type="button"
        onClick={onOpen}
        className={cx(
          "col-span-4 grid h-10 grid-cols-subgrid items-center rounded-md px-2 text-left",
          "transition-colors duration-150 hover:bg-hover hover:duration-0 max-md:h-12",
          focusRing,
        )}
      >
        {/* The spaces between the cells are for the accessible name; grid and flex layout drop them. */}
        <span className="truncate text-ui text-fg-3">{metricLabel(name)}</span>{" "}
        <span className="text-right text-ui font-medium text-fg tabular">{fmtMetric(name, latest.value)}</span>{" "}
        <Sparkline data={(recent.length > 1 ? recent : readings).map((r) => ({ date: r.date, value: r.value }))} />
        <span className="flex items-center gap-1 text-meta whitespace-nowrap">
          {previous && change ? (
            <>
              <span
                className={cx(
                  "inline-flex items-center gap-0.5 tabular",
                  diff === 0 ? "text-fg-3" : good ? "text-good" : "text-bad",
                )}
              >
                {diff !== 0 && <Icon icon={diff > 0 ? ArrowUpRight : ArrowDownRight} size={12} />}
                {diff === 0 ? "No change" : change}
              </span>{" "}
              {/* Worded and rounded as the Metrics tab's KpiStrip reports the same pair. */}
              <span className="text-fg-3">vs last reading</span>
            </>
          ) : previous && previous.value === 0 && latest.value !== 0 ? (
            <span className="text-fg-3">New since {monthDay(previous.date)}</span>
          ) : (
            <span className="text-fg-3">{monthDay(latest.date)}</span>
          )}
        </span>
        {/* The name is the visible row (label, value, change) plus where it goes, so a screen reader
            hears the change too and the name starts with what is on screen (WCAG 2.5.3). */}
        <span className="sr-only">, open in Metrics</span>
      </button>
    </li>
  );
}

// ---------- Experiments ----------

function ExperimentsSummary({
  experiments,
  onAll,
  onNew,
  onEdit,
}: {
  experiments: Experiment[];
  onAll: () => void;
  onNew: () => void;
  onEdit: (e: Experiment) => void;
}) {
  const now = useNow(60_000);
  const live = experiments.filter((e) => e.status === "running" || e.status === "planned").slice(0, 3);
  return (
    <section aria-labelledby="experiments-summary">
      <SectionHeader
        id="experiments-summary"
        title="Experiments"
        action={experiments.length ? <TextLink onClick={onAll}>All experiments</TextLink> : undefined}
      />
      {live.length === 0 ? (
        <div className="flex flex-col items-start gap-1">
          <p className="text-ui text-fg-3">
            {experiments.length ? "Nothing running or planned." : "No experiments yet."}
          </p>
          <Button variant="ghost" size="sm" icon={Plus} flush="start" onClick={onNew}>
            New experiment
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {live.map((e) => {
            const day =
              e.started_at && now
                ? Math.max(1, Math.floor((now.getTime() - new Date(`${e.started_at.slice(0, 10)}T00:00`).getTime()) / DAY_MS) + 1)
                : null;
            return (
              <li key={e.id} className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-3">
                <span className="flex h-4.5 items-center">
                  <StatusCircle status={e.status === "running" ? "in_progress" : "todo"} title={e.hypothesis} />
                </span>
                <div className="min-w-0">
                  <p className="text-meta text-fg-3">
                    {e.status === "running" ? (day ? `Running, day ${day}` : "Running") : "Planned"}
                  </p>
                  <button
                    type="button"
                    onClick={() => onEdit(e)}
                    className={cx("mt-0.5 rounded-sm text-left text-body text-fg hover:underline", focusRing)}
                  >
                    {e.hypothesis}
                  </button>
                  {e.metric && <p className="mt-0.5 text-meta text-fg-3">Success if {e.metric}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------- Decisions ----------

function LatestDecision({ memories, onAll }: { memories: Memory[]; onAll: () => void }) {
  const latest = memories.find((m) => m.type === "decision") ?? memories[0];
  if (!latest)
    return (
      <section aria-labelledby="latest-decision">
        <SectionHeader id="latest-decision" title="Decisions" />
        <div className="flex flex-col items-start gap-1">
          <p className="text-ui text-fg-3">
            Record key decisions and lessons. The assistant reads them when advising on this project.
          </p>
          <Button variant="ghost" size="sm" icon={Plus} flush="start" onClick={onAll}>
            Record decision
          </Button>
        </div>
      </section>
    );
  const kind = latest.type === "decision" ? "decision" : (DECISION_TYPES[latest.type]?.label.toLowerCase() ?? "note");
  return (
    <section aria-labelledby="latest-decision">
      <SectionHeader
        id="latest-decision"
        title={`Latest ${kind}, ${monthDay(latest.created_at)}`}
        action={memories.length > 1 ? <TextLink onClick={onAll}>All decisions</TextLink> : undefined}
      />
      <p className="line-clamp-4 text-body text-fg-2">{secondPerson(latest.content)}</p>
    </section>
  );
}

