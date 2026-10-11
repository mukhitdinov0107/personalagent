"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Trash } from "lucide-react";
import { AskButton } from "@/components/assistant/AskButton";
import { useAssistantContext } from "@/components/assistant/store";
import { EntityForm } from "@/components/EntityForm";
import { InspectorBody, InspectorFooter, InspectorHeader, usePanel } from "@/components/shell/Inspector";
import { AddTaskRow } from "@/components/task/AddTaskRow";
import { DatePopover } from "@/components/task/DatePicker";
import { PRIORITY_OPTIONS } from "@/components/task/options";
import { TaskList, TaskRow } from "@/components/task/TaskRow";
import { Button, IconButton, buttonClass } from "@/components/ui/Button";
import { Combobox, type ComboboxOption } from "@/components/ui/Combobox";
import { AreaDot, HealthDot } from "@/components/ui/glyphs";
import { InlineText } from "@/components/ui/InlineText";
import { ProgressPie } from "@/components/ui/Progress";
import { PropertyRow } from "@/components/ui/PropertyRow";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx, hoverFill, quoted } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { areaOf } from "@/lib/area";
import { formatDay } from "@/lib/format";
import { goalWorkUrl } from "@/lib/task-cache";
import type { Course, Goal, HabitStatus, Project, Task, Workout } from "@/lib/types";
import { deleteGoal, habitToday, saveGoal, setHabitDay } from "./actions";
import {
  AREA_LABEL,
  GOAL_AREAS,
  GOAL_STATUS_LABEL,
  areaLabel,
  breakDownPrompt,
  descendantsOf,
  goalFields,
  goalStats,
  healthSentence,
  openCount,
  targetDistance,
  type GoalStats,
} from "./goals";
import { HabitToggle } from "./Habits";
import { ProgressSlider } from "./ProgressSlider";

/*
 * The goal Inspector (`?panel=goal:3`, §5.7): title and why it matters edit in place; area,
 * priority, target, status and parent save on change; a progress slider; how healthy it is and
 * why; then its sub-goals, projects, habits and open tasks. Delete defers with Undo.
 */

const AREA_OPTIONS: ComboboxOption<string>[] = GOAL_AREAS.map((a) => ({
  value: a,
  label: AREA_LABEL[a],
  leading: <AreaDot area={areaOf(a)} />,
}));

/*
 * Sub-goals, projects and habits take TaskRow's comfortable geometry (a 20px leading slot, then a
 * 12px gap), so every title in the Inspector starts on the open tasks' edge. Each glyph sits in the
 * box the task circle fills (16px, 20px on touch), so the pies, dots and circles share one center.
 */
const RELATED_ITEM = "-mx-2 max-md:-mx-3";
const RELATED_ROW = "grid h-8 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-2 text-left max-md:h-11 max-md:px-3";

function Lead({ children }: { children: ReactNode }) {
  return <span className="grid size-4 place-items-center max-md:size-5">{children}</span>;
}

const STATUS_OPTIONS: ComboboxOption<string>[] = Object.entries(GOAL_STATUS_LABEL).map(([value, label]) => ({ value, label }));

export default function GoalPanel({ id }: { id: number | null }) {
  const goals = useData<Goal[]>("/api/data/goals");
  const projects = useData<Project[]>("/api/data/projects");
  const now = useNow(60_000);
  // The Goals page's list (lib/task-cache goalWorkUrl): open tasks and recent work, shared in the cache.
  const tasks = useData<Task[]>(now ? goalWorkUrl(now) : null);
  // A health goal counts a logged workout as progress (§5.7).
  const workouts = useData<Workout[]>("/api/data/workouts");
  // Course work moves its course's project's goal, or the one education goal (goalOfTask).
  const courses = useData<Course[]>("/api/data/courses");
  const goal = id === null ? null : (goals.data?.find((g) => g.id === id) ?? null);

  if (goal && goals.data && projects.data && tasks.data && workouts.data && courses.data && now)
    return (
      <GoalView
        goal={goal}
        goals={goals.data}
        projects={projects.data}
        tasks={tasks.data}
        workouts={workouts.data}
        courses={courses.data}
        now={now}
      />
    );

  const error = goals.error ?? projects.error ?? tasks.error ?? workouts.error ?? courses.error;
  const loaded = goals.data && projects.data && tasks.data && workouts.data && courses.data;
  return (
    <>
      <InspectorHeader breadcrumb="Goal" />
      <InspectorBody>
        {error && !loaded ? (
          <ErrorRow
            message="Couldn't load this goal."
            detail={error}
            onRetry={() => void Promise.all([goals.reload(), projects.reload(), tasks.reload(), workouts.reload(), courses.reload()])}
          />
        ) : !loaded || !now ? (
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-6.5 w-3/4" />
            <Skeleton className="h-5 w-1/2" />
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : (
          <EmptyState size="section" title="This goal was deleted." />
        )}
      </InspectorBody>
    </>
  );
}

type Saved = Partial<Record<keyof Goal, number>>;

function GoalView({
  goal: g,
  goals,
  projects,
  tasks,
  workouts,
  courses,
  now,
}: {
  goal: Goal;
  goals: Goal[];
  projects: Project[];
  tasks: Task[];
  workouts: Workout[];
  courses: Course[];
  now: Date;
}) {
  const panel = usePanel();
  const habits = useData<HabitStatus[]>("/api/habits").data;
  // A ticked training habit's toast offers Log workout (/fitness).
  const router = useRouter();
  const [saved, setSaved] = useState<Saved>({});
  const [picking, setPicking] = useState(false);
  const [subGoal, setSubGoal] = useState(false);
  useAssistantContext(g.title);

  const stats = useMemo(() => goalStats(goals, projects, tasks, workouts, now, courses), [goals, projects, tasks, workouts, now, courses]);
  const s = stats.get(g.id) as GoalStats;
  const children = goals.filter((c) => c.parent_id === g.id && c.id !== g.id);
  const supporting = habits?.filter((h) => h.goal_id === g.id) ?? [];
  const parentOptions = useMemo<ComboboxOption<number | null>[]>(() => {
    const excluded = new Set([g.id, ...descendantsOf(goals, g.id)]);
    const options = goals.filter((x) => !excluded.has(x.id)).map((x) => ({ value: x.id as number | null, label: x.title }));
    return g.parent_id ? [{ value: null, label: "None" }, ...options] : options;
  }, [goals, g.id, g.parent_id]);

  const save = (field: keyof Goal, patch: Partial<Goal>) =>
    void saveGoal(g, patch).then((ok) => {
      if (ok) setSaved((all) => ({ ...all, [field]: Date.now() }));
    });
  const remove = () => {
    deleteGoal(g);
    panel.close();
  };

  return (
    <>
      <InspectorHeader
        breadcrumb={
          <span className="flex min-w-0 items-center gap-1.5">
            <AreaDot area={areaOf(g.area)} />
            <span className="truncate">{areaLabel(g.area)}</span>
            <span aria-hidden className="text-fg-4">
              /
            </span>
            <span>Goal</span>
          </span>
        }
      />
      <InspectorBody>
        <InlineText
          key={`title-${g.id}`}
          value={g.title}
          label="Title"
          singleLine
          onSave={(title) => title.trim() && save("title", { title: title.trim() })}
          className="text-title text-fg"
        />
        <InlineText
          key={`description-${g.id}`}
          value={g.description ?? ""}
          label="Why it matters"
          placeholder="Why it matters…"
          onSave={(text) => save("description", { description: text.trim() || null })}
          className="mt-2 text-reading text-fg max-md:text-input-touch"
        />

        <div className="mt-4 flex flex-col">
          <PropertyRow label="Area" savedAt={saved.area}>
            <Combobox label="Area" value={g.area} options={AREA_OPTIONS} onChange={(area) => save("area", { area })} />
          </PropertyRow>
          <PropertyRow label="Priority" savedAt={saved.priority}>
            <Combobox label="Priority" value={g.priority} options={PRIORITY_OPTIONS} onChange={(priority) => save("priority", { priority })} />
          </PropertyRow>
          <PropertyRow label="Target" savedAt={saved.target_date}>
            <DatePopover
              label="Target"
              open={picking}
              onOpenChange={setPicking}
              value={g.target_date}
              onChange={(day) => save("target_date", { target_date: day })}
              trigger={
                <button
                  type="button"
                  data-touch=""
                  aria-label={`Target: ${g.target_date ? formatDay(g.target_date, now) : "None"}`}
                  className={buttonClass({ variant: "value", size: "sm", className: "min-w-0 justify-start" })}
                >
                  {g.target_date ? (
                    <span className="truncate tabular">
                      {formatDay(g.target_date, now)}
                      <span className="text-fg-3">, {targetDistance(g.target_date, now)}</span>
                    </span>
                  ) : (
                    <span className="text-fg-3">None</span>
                  )}
                </button>
              }
            />
          </PropertyRow>
          <PropertyRow label="Status" savedAt={saved.status}>
            <Combobox label="Status" value={g.status} options={STATUS_OPTIONS} onChange={(status) => save("status", { status })} />
          </PropertyRow>
          <PropertyRow label="Part of" savedAt={saved.parent_id}>
            <Combobox
              label="Part of"
              value={g.parent_id}
              options={parentOptions}
              searchPlaceholder="Find a goal"
              onChange={(parent_id) => save("parent_id", { parent_id })}
            />
          </PropertyRow>
          <PropertyRow label="Progress" savedAt={saved.progress}>
            <div className="flex min-w-0 flex-1 items-center gap-3 pl-2.5 max-md:pl-0">
              <ProgressSlider
                value={g.progress}
                label={`${g.title} progress`}
                onChange={(progress) => save("progress", { progress })}
                className="flex-1"
              />
              <span className="w-9 shrink-0 text-right text-ui text-fg tabular">{g.progress}%</span>
            </div>
          </PropertyRow>
        </div>

        <Section title="Health">
          <p className="text-ui text-fg">
            <HealthDot health={s.health.tone} label={s.health.label} />
          </p>
          <p className="mt-1 text-ui text-fg-3">{healthSentence(s, now)}</p>
        </Section>

        <Section
          title="Sub-goals"
          count={children.length}
          action={
            <Button variant="ghost" size="sm" icon={Plus} onClick={() => setSubGoal(true)} flush="end">
              Add sub-goal
            </Button>
          }
        >
          {children.length ? (
            <ul>
              {children.map((c) => (
                <li key={c.id} className={RELATED_ITEM}>
                  <button type="button" onClick={() => panel.open("goal", c.id)} className={cx(RELATED_ROW, "w-full focus-ring", hoverFill)}>
                    <Lead>
                      <ProgressPie value={c.progress} />
                    </Lead>
                    <span className="truncate text-body text-fg max-md:text-touch">{c.title}</span>
                    <span className="text-ui text-fg-3 tabular">{c.progress}%</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ui text-fg-3">None yet.</p>
          )}
        </Section>

        {s.projects.length > 0 && (
          <Section title="Projects" count={s.projects.length}>
            <ul>
              {s.projects.map((p) => (
                <li key={p.id} className={RELATED_ITEM}>
                  <Link href={`/projects/${p.id}`} className={cx(RELATED_ROW, "focus-ring", hoverFill)}>
                    <Lead>
                      <AreaDot area={areaOf(p.kind)} size={8} />
                    </Lead>
                    <span className="truncate text-body text-fg max-md:text-touch">{p.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {supporting.length > 0 && (
          <Section title="Habits" count={supporting.length}>
            <ul>
              {/* The slot holds the habit's own toggle, so today's check-in is one action here too. */}
              {supporting.map((h) => (
                <li key={h.id} className={cx(RELATED_ITEM, RELATED_ROW)}>
                  <HabitToggle
                    habit={h}
                    size="row"
                    onToggle={() => void setHabitDay(h, habitToday(h, now), !h.doneToday, now, false, (href) => router.push(href))}
                  />
                  <Link href="/goals#habits" className="justify-self-start truncate rounded-sm text-body text-fg hover:underline focus-ring max-md:text-touch">
                    {h.name}
                  </Link>
                  <span className="text-ui text-fg-3 tabular">
                    {h.cadence === "weekly" ? `${h.thisWeek} of ${h.target_per_week} this week` : h.streak ? `${h.streak}-day streak` : null}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section title="Open tasks" count={openCount(s)}>
          <div>
            {s.open.length > 0 && (
              <TaskList label={`Open tasks for ${g.title}`} keys={false}>
                {s.open.map((t) => (
                  <TaskRow key={t.id} task={t} density="comfortable" />
                ))}
              </TaskList>
            )}
            <AddTaskRow density="comfortable" defaults={{ goal_id: g.id }} placeholder="Add task" />
            {/* The sub-goals' open tasks are this goal's next steps too (§5.7 roll-up), under their goal's name. */}
            {s.sub.map(({ goal: sub, open }) => (
              <div key={sub.id} className="mt-3">
                <button
                  type="button"
                  onClick={() => panel.open("goal", sub.id)}
                  className="max-w-full truncate rounded-sm text-left text-meta text-fg-3 hover:text-fg-2 hover:underline focus-ring"
                >
                  In {quoted(sub.title)}
                </button>
                <TaskList label={`Open tasks for ${sub.title}`} keys={false}>
                  {open.map((t) => (
                    <TaskRow key={t.id} task={t} density="comfortable" />
                  ))}
                </TaskList>
              </div>
            ))}
          </div>
        </Section>

        {subGoal && (
          <EntityForm
            table="goals"
            title="New sub-goal"
            fields={goalFields(goals)}
            initial={{ area: g.area, priority: g.priority, parent_id: g.id, progress: 0, status: "active" }}
            onClose={() => setSubGoal(false)}
          />
        )}
      </InspectorBody>
      <InspectorFooter>
        {/* The paid ask leads only when nothing is open in the goal or under it; a sub-goal's next step comes first. */}
        {g.status === "active" && (
          <AskButton ask={breakDownPrompt(g)} variant={openCount(s) ? "secondary" : "primary"}>
            Break into next actions
          </AskButton>
        )}
        <Button variant="danger" icon={Trash} onClick={remove} className="ml-auto max-md:hidden">
          Delete
        </Button>
        <IconButton icon={Trash} label="Delete goal" onClick={remove} className="ml-auto md:hidden" />
      </InspectorFooter>
    </>
  );
}

function Section({ title, count, action, children }: { title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-6">
      <div className="mb-1 flex min-h-7 items-center justify-between gap-3">
        <h3 className="text-ui font-semibold text-fg">
          {title}
          {count !== undefined && count > 0 && <span className="ml-1.5 font-normal text-fg-3 tabular">{count}</span>}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}



