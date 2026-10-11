"use client";

import { useMemo, useState } from "react";
import { MessageSquare, Repeat, Target } from "lucide-react";
import { askAssistant, useAssistantOffline } from "@/components/assistant/store";
import { EntityForm } from "@/components/EntityForm";
import { usePageCommands } from "@/components/shell/CommandPalette";
import { Button, SplitButton } from "@/components/ui/Button";
import { MenuItem } from "@/components/ui/Menu";
import { HeaderBar, Readout, SubBar } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState, ErrorRow } from "@/components/ui/States";
import { useData, useNow } from "@/lib/client";
import { useShortcut } from "@/lib/keys";
import { goalWorkUrl } from "@/lib/task-cache";
import type { Course, Goal, Project, Task, Workout } from "@/lib/types";
import { GoalList, GoalListSkeleton, groupGoals } from "./GoalList";
import { ALIGNMENT_PROMPT, goalFields, goalStats, openCount } from "./goals";
import { Habits, type HabitForm } from "./Habits";
import { AskMenu } from "@/components/assistant/AskMenu";
import { NewParam } from "@/components/shell/NewParam";

/*
 * /goals, Goals & habits (docs/DESIGN.md §5.7). List template: the goal table, and a 320px Habits
 * rail once the content is at least 1100px wide (a section with id="habits" below that).
 */

type Tab = "active" | "paused" | "done" | "all";

export function GoalsPage() {
  const goals = useData<Goal[]>("/api/data/goals");
  const projects = useData<Project[]>("/api/data/projects");
  const now = useNow();
  // Open tasks and recent work, not every task ever (lib/task-cache goalWorkUrl).
  const tasks = useData<Task[]>(now ? goalWorkUrl(now) : null);
  // A health goal counts a logged workout as progress (§5.7).
  const workouts = useData<Workout[]>("/api/data/workouts");
  // Course work moves its course's project's goal, or the one education goal (goalOfTask).
  const courses = useData<Course[]>("/api/data/courses");
  const offline = useAssistantOffline();
  const [tab, setTab] = useState<Tab>("active");
  const [goalForm, setGoalForm] = useState(false);
  const [habitForm, setHabitForm] = useState<HabitForm>(undefined);

  const newGoal = () => setGoalForm(true);
  const newHabit = () => setHabitForm({ cadence: "daily", target_per_week: 7, active: 1 });

  useShortcut("page", "n", newGoal, { label: "New goal" });
  usePageCommands([
    { id: "create:goal", group: "Create", label: "New goal", icon: Target, kbd: "n", run: newGoal },
    { id: "create:habit", group: "Create", label: "New habit", icon: Repeat, run: newHabit },
    {
      id: "ask:alignment",
      group: "Ask the assistant",
      label: ALIGNMENT_PROMPT.label,
      icon: MessageSquare,
      disabled: offline,
      run: () => askAssistant(ALIGNMENT_PROMPT),
    },
  ]);

  const all = goals.data;
  const stats = useMemo(
    () =>
      all && projects.data && tasks.data && workouts.data && courses.data && now
        ? goalStats(all, projects.data, tasks.data, workouts.data, now, courses.data)
        : null,
    [all, projects.data, tasks.data, workouts.data, courses.data, now],
  );
  const active = all?.filter((g) => g.status === "active") ?? [];
  // Sub-goals' open tasks count for their parent (§5.7 roll-up).
  const needStep = stats ? active.filter((g) => stats.has(g.id) && openCount(stats.get(g.id)!) === 0).length : 0;
  const visible = useMemo(() => (all ? (tab === "all" ? all : all.filter((g) => g.status === tab)) : []), [all, tab]);
  const groups = useMemo(() => groupGoals(visible), [visible]);

  const error = goals.error ?? projects.error ?? tasks.error ?? workouts.error ?? courses.error;
  const loaded = Boolean(all && stats && now);

  let content;
  if (error && !loaded)
    content = (
      <ErrorRow
        message="Couldn't load goals."
        detail={error}
        onRetry={() => void Promise.all([goals.reload(), projects.reload(), tasks.reload(), workouts.reload(), courses.reload()])}
      />
    );
  else if (!loaded) content = <GoalListSkeleton />;
  else if (!all!.length)
    content = (
      <EmptyState
        icon={Target}
        title="No goals yet."
        body="Add the outcomes you're working toward. Tasks linked to them rank higher in Up next."
        action={
          <Button kbd="n" onClick={newGoal}>
            New goal
          </Button>
        }
        className="pt-10"
      />
    );
  else if (!visible.length)
    content = <EmptyState size="section" title={tab === "paused" ? "No paused goals." : tab === "done" ? "No finished goals yet." : "No active goals."} />;
  else content = <GoalList groups={groups} stats={stats!} now={now!} />;

  // No zeros before the list has loaded (or when it failed): they would read as real counts.
  const count = (status: Tab) => (all ? (status === "all" ? all.length : all.filter((g) => g.status === status).length) : undefined);

  return (
    <>
      {/* Phones reach New goal, New habit and Check goal alignment through the top bar's ⋯ (page commands). */}
      <HeaderBar
        title="Goals & habits"
        phoneActions={false}
        readouts={
          all && (
            <>
              <Readout value={active.length} label={active.length === 1 ? "active goal" : "active goals"} />
              {needStep > 0 && <Readout value={needStep} label={needStep === 1 ? "needs a next step" : "need a next step"} />}
            </>
          )
        }
        actions={
          <>
            <AskMenu prompts={[ALIGNMENT_PROMPT]} className="max-md:hidden" />
            <SplitButton
              variant="primary"
              kbd="n"
              onClick={newGoal}
              menuLabel="More to create"
              menu={
                <MenuItem icon={Repeat} onSelect={newHabit}>
                  New habit
                </MenuItem>
              }
            >
              New goal
            </SplitButton>
          </>
        }
      />
      <SubBar>
        <Segmented
          label="Goal status"
          value={tab}
          onChange={setTab}
          options={[
            { value: "active", label: "Active", count: count("active") },
            { value: "paused", label: "Paused", count: count("paused") },
            { value: "done", label: "Done", count: count("done") },
            { value: "all", label: "All", count: count("all") },
          ]}
        />
      </SubBar>

      <div className="@container mx-auto max-w-320 px-8 pt-6 pb-16 max-lg:px-6 max-md:px-4">
        <div className="grid grid-cols-1 gap-x-10 @min-[1100px]:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0">{content}</div>
          <Habits
            goals={all ?? []}
            now={now}
            form={habitForm}
            onForm={setHabitForm}
            className="mt-10 max-md:mt-8 @min-[1100px]:mt-0"
          />
        </div>
      </div>

      {goalForm && all && (
        <EntityForm
          table="goals"
          title="New goal"
          fields={goalFields(all)}
          initial={{ area: "career", priority: 3, progress: 0, status: "active" }}
          onClose={() => setGoalForm(false)}
        />
      )}
      <NewParam
        onNew={(kind) => {
          if (kind === "goal") newGoal();
          else if (kind === "habit") newHabit();
        }}
      />
    </>
  );
}

