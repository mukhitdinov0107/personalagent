"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowRight, CalendarDays, Check, ChevronDown, ChevronRight, Ellipsis, Play, Trash } from "lucide-react";
import { Button, IconButton } from "@/components/ui/Button";
import { Combobox, type ComboboxOption } from "@/components/ui/Combobox";
import { Icon, StatusCircle } from "@/components/ui/glyphs";
import { InlineText, ValueButton } from "@/components/ui/InlineText";
import { Menu } from "@/components/ui/Menu";
import { PropertyRow } from "@/components/ui/PropertyRow";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx, quoted } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { tasksUrl } from "@/lib/task-cache";
import { daysAway, dueLabel, fmtDuration, formatDay, reasonSentence } from "@/lib/format";
import { ariaKeyShortcuts, useIsMac, useShortcut } from "@/lib/keys";
import type { Assessment, ScoredTask, Task } from "@/lib/types";
import { taskActions } from "./actions";
import {
  InspectorBody,
  InspectorFooter,
  InspectorHeader,
  StopFilled,
  usePageCommands,
  usePanel,
  useShell,
  type FocusSession,
  type PaletteCommand,
} from "./bridge";
import { DatePopover, withTime } from "./DatePicker";
import { EstimatePopover } from "./EstimatePicker";
import {
  DIFFICULTY_OPTIONS,
  ENERGY_OPTIONS,
  PRIORITY_OPTIONS,
  STATUS_OPTIONS,
  assessmentOptions,
  categoryOptions,
  courseOptions,
  goalOptions,
  isShelved,
  projectOptions,
  repeatOptions,
  taskContext,
  taskGoal,
  useTaskLookups,
  type AnyTask,
  type Energy,
} from "./options";
import { refocusIfLost, TASK_VERB_ICON, TaskMenuItems, TaskPicker, type PickerKind } from "./TaskMenu";

/*
 * TaskInspector (docs/DESIGN.md §4.9), the Inspector's `task` panel: every field as a property
 * row that saves on change (optimistic PATCH) and flashes "Saved", why it ranks where it does with
 * the only visible score, and a sticky footer to start focus, push it to tomorrow or delete it.
 */

const isOpen = (t: Pick<Task, "status">) => t.status === "todo" || t.status === "in_progress";

/** What lowered the rank, as one sentence: "Held back: planned for Monday and waits on “Set up vLLM”." */
function heldBack(holds: readonly string[]): string {
  if (!holds.length) return "";
  const list = holds.length < 3 ? holds.join(" and ") : `${holds.slice(0, -1).join(", ")}, and ${holds[holds.length - 1]}`;
  return `Held back: ${list}.`;
}

/**
 * Empty properties read as empty: while the value is null the "No project" option is left out, so
 * the trigger shows its placeholder in --fg-3. Once set, the option is there to clear it.
 */
function clearable<V>(options: ComboboxOption<V | null>[], value: V | null): ComboboxOption<V | null>[] {
  return value == null ? options.filter((o) => o.value !== null) : options;
}

type Field = keyof Task;

export default function TaskInspector({ id }: { id: number | null }) {
  // The ranked list holds every open task (the Blocked by choices); the task itself, and the task
  // it waits on, load by id, so a finished one opens too. Never the whole table.
  const ranked = useData<ScoredTask[]>("/api/tasks/ranked");
  const scored = id === null ? null : (ranked.data?.find((t) => t.id === id) ?? null);
  // A task still being created has a negative id and is only in the ranked list so far.
  const self = useData<Task[]>(id !== null && id > 0 ? tasksUrl({ ids: [id] }) : null);
  const task = id === null ? null : (self.data?.find((t) => t.id === id) ?? scored);
  // A blocker that is finished isn't ranked: load it too, so Blocked by can still name it.
  const blockerId = task?.depends_on ?? null;
  const blockerOpen = blockerId !== null && Boolean(ranked.data?.some((t) => t.id === blockerId));
  const blocker = useData<Task[]>(blockerId !== null && blockerId > 0 && ranked.data && !blockerOpen ? tasksUrl({ ids: [blockerId] }) : null);
  const allTasks = useMemo(() => {
    const open = ranked.data ?? [];
    const more = [...(self.data ?? []), ...(blocker.data ?? [])].filter((t) => !open.some((o) => o.id === t.id));
    return [...open, ...more];
  }, [ranked.data, self.data, blocker.data]);

  if (task) return <TaskInspectorView task={task} scored={scored} allTasks={allTasks} />;
  const loading = id !== null && id > 0 ? !self.data : !ranked.data;
  const error = self.error ?? ranked.error;
  return (
    <>
      <InspectorHeader breadcrumb="Task" />
      <InspectorBody>
        {error && loading ? (
          <ErrorRow message="Couldn't load this task." detail={error} onRetry={() => void Promise.all([self.reload(), ranked.reload()])} />
        ) : loading ? (
          <div className="flex flex-col gap-3" aria-hidden>
            <Skeleton className="h-6.5 w-3/4" />
            <Skeleton className="h-5 w-1/2" />
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : (
          <EmptyState size="section" title="This task was deleted." />
        )}
      </InspectorBody>
    </>
  );
}

export type TaskInspectorViewProps = {
  task: Task;
  /** The ranked copy (score and reasons); null when it isn't open. */
  scored: ScoredTask | null;
  /** Every task, for the Blocked by picker. */
  allTasks: Task[];
  /** Swap the actions (dev specimens use inert ones). Defaults to taskActions. */
  actions?: typeof taskActions;
  /** The running focus session, or null for none. Defaults to the shell's (specimens pass their own). */
  focus?: FocusSession | null;
};

/** The panel for a task already in hand: what the Inspector shows, and the specimen renders statically. */
export function TaskInspectorView({ task, scored, allTasks, actions = taskActions, focus }: TaskInspectorViewProps) {
  const panel = usePanel();
  const shell = useShell();
  const lookups = useTaskLookups();
  const now = useNow(60_000);
  const [saved, setSaved] = useState<Partial<Record<Field, number>>>({});
  const [picker, setPicker] = useState<PickerKind | null>(null);
  const [date, setDate] = useState<"scheduled_for" | "deadline" | "estimate" | null>(null);
  const [more, setMore] = useState(Boolean(task.category || task.difficulty || task.assessment_id));
  const moreRef = useRef<HTMLButtonElement>(null);
  /** The value button whose popover is open (Do on, Deadline, Estimate). */
  const [valueEl, setValueEl] = useState<HTMLElement | null>(null);
  const valueAnchor = useMemo(() => ({ current: valueEl }), [valueEl]);

  const open = isOpen(task);
  const session = focus === undefined ? (shell?.focus ?? null) : focus;
  const focusing = session?.task_id === task.id ? session : null;
  // Shelved work (its project done or archived) is never a focus session: no Start in the footer,
  // ⋯ or palette, and no F, as on its project's rows (§4.7, §5.5).
  const shelved = isShelved(scored ?? task, lookups);
  const context = taskContext(task, lookups);
  const { goal, inherited, via } = taskGoal(task, lookups);
  const assessments = useData<Assessment[]>(task.course_id ? `/api/data/assessments?course_id=${task.course_id}` : null).data;

  /** Saves one or more fields; the row of `field` flashes "Saved" once the server has them. */
  const save = (field: Field, patch: Partial<Task>) =>
    void actions.update(task, patch).then((ok) => {
      if (ok) setSaved((s) => ({ ...s, [field]: Date.now() }));
    });

  // "This task" in the palette while it is open here.
  const commands = useMemo<PaletteCommand[]>(() => {
    const group = "This task" as const;
    if (!isOpen(task))
      return [
        { id: "task-reopen", group, label: "Reopen", icon: TASK_VERB_ICON.reopen, kbd: "x", run: () => void actions.reopen(task) },
        { id: "task-delete", group, label: "Delete", icon: TASK_VERB_ICON.remove, kbd: "mod+backspace", run: () => actions.remove(task) },
      ];
    return [
      ...(shelved ? [] : [{ id: "task-focus", group, label: "Start focus", icon: Play, kbd: "f", run: () => void actions.startFocus(task) }]),
      { id: "task-complete", group, label: "Complete", icon: Check, kbd: "x", run: () => actions.complete(task) },
      { id: "task-defer", group, label: "Not today", icon: ArrowRight, kbd: "t", run: () => void actions.defer(task, 1) },
      { id: "task-schedule", group, label: "Schedule…", icon: CalendarDays, kbd: "s", run: () => setPicker("schedule") },
      { id: "task-priority", group, label: "Priority…", icon: TASK_VERB_ICON.priority, kbd: "p", run: () => setPicker("priority") },
      { id: "task-move", group, label: "Move to project…", icon: TASK_VERB_ICON.project, kbd: "m", run: () => setPicker("project") },
      // ask: the palette and the phone's ⋯ menu disable it offline with "Assistant offline" (§3.12).
      { id: "task-break", group, label: "Break it down", icon: TASK_VERB_ICON.breakDown, ask: true, run: () => actions.breakDown(task) },
      { id: "task-delete", group, label: "Delete", icon: TASK_VERB_ICON.remove, kbd: "mod+backspace", run: () => actions.remove(task) },
    ] satisfies PaletteCommand[];
  }, [task, actions, shelved]);
  usePageCommands(commands, { context: `Task: ${task.title}` });

  // The item keys (§3.10) for the task open here, while focus is in its panel: the ⋯ menu and the
  // palette show them. With the cursor on a list row instead, the list's keys act on that row.
  const here = panel.kind === "task" && panel.id === task.id && task.id > 0;
  const inPanel = (run: () => void) => () => {
    if (!document.activeElement?.closest("[data-inspector]")) return false;
    run();
  };
  const key = (label: string, enabled = true) => ({ label, enabled: here && enabled });
  useShortcut("inspector", "f", inPanel(() => void actions.startFocus(task)), key("Start focus", open && !focusing && !shelved));
  useShortcut(
    "inspector",
    "x",
    inPanel(() => {
      if (open) actions.complete(task);
      else void actions.reopen(task);
    }),
    key(open ? "Complete" : "Reopen"),
  );
  useShortcut("inspector", "t", inPanel(() => void actions.defer(task, 1)), key("Not today", open));
  useShortcut("inspector", "s", inPanel(() => setPicker("schedule")), key("Schedule…", open));
  useShortcut("inspector", "p", inPanel(() => setPicker("priority")), key("Priority…", open));
  useShortcut("inspector", "m", inPanel(() => setPicker("project")), key("Move to project…", open));
  useShortcut(
    "inspector",
    "mod+backspace",
    inPanel(() => {
      actions.remove(task);
      panel.close();
    }),
    key("Delete"),
  );

  // Blocked by: any other open task that doesn't already wait on this one.
  const blockerOptions = useMemo(() => {
    const waitsOnThis = new Set<number>();
    for (let changed = true, ids = new Set([task.id]); changed; ) {
      changed = false;
      for (const t of allTasks)
        if (t.depends_on && ids.has(t.depends_on) && !ids.has(t.id)) {
          ids.add(t.id);
          waitsOnThis.add(t.id);
          changed = true;
        }
    }
    const candidates = allTasks.filter((t) => t.id !== task.id && !waitsOnThis.has(t.id) && (isOpen(t) || t.id === task.depends_on));
    return [{ value: null as number | null, label: "None" }, ...candidates.map((t) => ({ value: t.id as number | null, label: t.title }))];
  }, [allTasks, task.id, task.depends_on]);

  const closeValue = () => {
    refocusIfLost(valueEl);
    setDate(null);
  };
  const toggleValue = (key: NonNullable<typeof date>, el: HTMLElement) => {
    setValueEl(el);
    setDate((d) => (d === key ? null : key));
  };

  const deadline = task.deadline && now ? dueLabel(task.deadline, now) : null;
  // A task still being created sits in the ranked cache unscored (no reasons, no score) until the
  // server answers.
  const reasons = scored?.reasons ?? [];
  // Urgency may count from the task's item rather than its own deadline (a prep step's): the
  // sentence names the day the engine used.
  const reason = reasons.length ? reasonSentence(reasons, { deadline: scored?.ranked_due ?? task.deadline, now: now ?? undefined }) : "";
  const held = heldBack(scored?.holds ?? []);
  const score = typeof scored?.score === "number" ? scored.score : null;

  return (
    <>
      <InspectorHeader
        breadcrumb={
          <span className="flex min-w-0 items-center gap-1.5">
            {context.label && (
              <>
                <span className="truncate">{context.label}</span>
                <span aria-hidden className="text-fg-4">
                  /
                </span>
              </>
            )}
            <span>Task</span>
          </span>
        }
        actions={
          <Menu label="Task actions" placement="bottom-end" trigger={<IconButton ref={moreRef} icon={Ellipsis} label="Task actions" />}>
            <TaskMenuItems
              task={task}
              actions={actions}
              focusing={Boolean(focusing)}
              startable={!shelved}
              assistantOnline={shell?.hasApiKey !== false}
              onPick={setPicker}
            />
          </Menu>
        }
      />
      <InspectorBody>
        <div className="flex items-start gap-3">
          <span className="flex h-6.5 items-center">
            <StatusCircle
              status={task.status}
              title={task.title}
              priority={task.priority}
              blocked={Boolean(scored?.blocked)}
              focusing={Boolean(focusing)}
              onToggle={() => (open ? actions.complete(task) : void actions.reopen(task))}
            />
          </span>
          <InlineText
            key={`title-${task.id}`}
            value={task.title}
            label="Title"
            singleLine
            onSave={(title) => title.trim() && save("title", { title: title.trim() })}
            className={cx("text-title", task.status === "done" ? "text-fg-3 line-through" : "text-fg")}
          />
        </div>
        <InlineText
          key={`description-${task.id}`}
          value={task.description ?? ""}
          label="Description"
          placeholder="Add a description…"
          onSave={(text) => save("description", { description: text.trim() || null })}
          className="mt-2 text-reading text-fg max-md:text-input-touch"
        />

        <div className="mt-4 flex flex-col">
          <PropertyRow label="Status" savedAt={saved.status}>
            <Combobox label="Status" value={task.status} options={STATUS_OPTIONS} onChange={(status) => save("status", { status })} />
          </PropertyRow>
          <PropertyRow label="Priority" savedAt={saved.priority}>
            <Combobox label="Priority" value={task.priority} options={PRIORITY_OPTIONS} onChange={(priority) => save("priority", { priority })} />
          </PropertyRow>
          <PropertyRow label="Do on" savedAt={saved.scheduled_for}>
            <ValueButton label="Do on" open={date === "scheduled_for"} onClick={(el) => toggleValue("scheduled_for", el)}>
              {task.scheduled_for ? formatDay(task.scheduled_for, now) : null}
            </ValueButton>
          </PropertyRow>
          <PropertyRow label="Deadline" savedAt={saved.deadline}>
            <ValueButton
              label="Deadline"
              open={date === "deadline"}
              onClick={(el) => toggleValue("deadline", el)}
              tone={deadline && open && deadline.tone !== "muted" ? deadline.tone : undefined}
            >
              {task.deadline ? (now ? `${formatDay(task.deadline, now)}, ${daysAway(task.deadline, now)}` : formatDay(task.deadline, null)) : null}
            </ValueButton>
          </PropertyRow>
          <PropertyRow label="Estimate" savedAt={saved.estimate_min}>
            <ValueButton label="Estimate" open={date === "estimate"} onClick={(el) => toggleValue("estimate", el)}>
              {task.estimate_min ? fmtDuration(task.estimate_min) : null}
            </ValueButton>
          </PropertyRow>
          <PropertyRow label="Energy" savedAt={saved.energy}>
            <Segmented
              allowUnset
              size="sm"
              label="Energy"
              value={(task.energy as Energy | null) ?? null}
              options={ENERGY_OPTIONS}
              onChange={(energy) => save("energy", { energy })}
              className="ml-2.5 max-md:ml-0"
            />
          </PropertyRow>
          <PropertyRow label="Course" savedAt={saved.course_id}>
            <Combobox
              label="Course"
              value={task.course_id}
              options={clearable(courseOptions(lookups), task.course_id)}
              searchPlaceholder="Find a course"
              onChange={(course_id) => save("course_id", { course_id, ...(course_id !== task.course_id ? { assessment_id: null } : {}) })}
            />
          </PropertyRow>
          <PropertyRow label="Project" savedAt={saved.project_id}>
            <Combobox
              label="Project"
              value={task.project_id}
              options={clearable(projectOptions(lookups, task.project_id), task.project_id)}
              searchPlaceholder="Find a project"
              onChange={(project_id) => save("project_id", { project_id })}
            />
          </PropertyRow>
          <PropertyRow label="Goal" savedAt={saved.goal_id}>
            <Combobox
              label="Goal"
              value={task.goal_id}
              // An inherited goal shows as the placeholder in --fg-3; picking a goal makes it the task's own.
              options={clearable(goalOptions(lookups, task.goal_id), task.goal_id)}
              placeholder={inherited && goal ? `${goal.title} (from ${via === "project" ? "project" : "course"})` : "None"}
              searchPlaceholder="Find a goal"
              onChange={(goal_id) => save("goal_id", { goal_id })}
            />
          </PropertyRow>
          <PropertyRow label="Blocked by" savedAt={saved.depends_on}>
            <Combobox
              label="Blocked by"
              value={task.depends_on}
              options={clearable(blockerOptions, task.depends_on)}
              searchPlaceholder="Find a task"
              width={300}
              onChange={(depends_on) => save("depends_on", { depends_on })}
            />
          </PropertyRow>
          <PropertyRow label="Repeats" savedAt={saved.recurrence}>
            <Combobox
              label="Repeats"
              value={task.recurrence}
              options={clearable(repeatOptions(task.recurrence), task.recurrence)}
              placeholder="Never"
              onChange={(recurrence) => save("recurrence", { recurrence })}
            />
          </PropertyRow>

          {/* The collapsed disclosure reads as one more property row. */}
          <button
            type="button"
            aria-expanded={more}
            onClick={() => setMore((m) => !m)}
            className="group/more grid min-h-8 grid-cols-[96px_minmax(0,1fr)] items-center rounded-md text-left focus-ring max-md:min-h-11"
          >
            <span className="flex items-center gap-1 text-meta font-medium text-fg-3 group-hover/more:text-fg-2">
              More
              <Icon icon={more ? ChevronDown : ChevronRight} size={12} />
            </span>
            {!more && <span className="truncate px-2.5 text-ui text-fg-3">Category, difficulty, assessment</span>}
          </button>
          {more && (
            <>
              <PropertyRow label="Category" savedAt={saved.category}>
                <Combobox
                  label="Category"
                  value={task.category}
                  options={clearable(categoryOptions(task.category), task.category)}
                  searchPlaceholder="Find a category"
                  onChange={(category) => save("category", { category })}
                />
              </PropertyRow>
              <PropertyRow label="Difficulty" savedAt={saved.difficulty}>
                <Segmented
                  allowUnset
                  size="sm"
                  label="Difficulty"
                  value={task.difficulty ? (String(task.difficulty) as (typeof DIFFICULTY_OPTIONS)[number]["value"]) : null}
                  options={DIFFICULTY_OPTIONS}
                  onChange={(d) => save("difficulty", { difficulty: d ? Number(d) : null })}
                  className="ml-2.5 max-md:ml-0"
                />
              </PropertyRow>
              <PropertyRow label="Assessment" savedAt={saved.assessment_id}>
                {task.course_id ? (
                  <Combobox
                    label="Assessment"
                    value={task.assessment_id}
                    options={clearable(assessmentOptions(assessments ?? []), task.assessment_id)}
                    onChange={(assessment_id) => save("assessment_id", { assessment_id })}
                  />
                ) : (
                  <span className="px-2.5 text-ui text-fg-3">Pick a course first</span>
                )}
              </PropertyRow>
            </>
          )}
        </div>

        <section aria-labelledby={`notes-${task.id}`} className="mt-6">
          <h3 id={`notes-${task.id}`} className="text-meta font-medium text-fg-3">
            {task.ai_notes ? "Assistant notes" : "Notes"}
          </h3>
          <InlineText
            key={`notes-${task.id}`}
            value={task.ai_notes ?? ""}
            label={task.ai_notes ? "Assistant notes" : "Notes"}
            placeholder="Add notes…"
            onSave={(text) => save("ai_notes", { ai_notes: text.trim() || null })}
            className="mt-1 text-reading text-fg-2 max-md:text-input-touch"
          />
          {/* Provenance (§4.19): set by the assistant's tools (lib/ai/tools.ts byAssistant). */}
          {task.created_by === "assistant" && <p className="mt-2 text-meta text-fg-3">Added by the assistant</p>}
        </section>

        {scored && open && (
          <section aria-labelledby={`why-${task.id}`} className="mt-6">
            <h3 id={`why-${task.id}`} className="text-ui font-semibold text-fg">
              Why it&apos;s ranked here
            </h3>
            <div className="mt-1 flex items-end justify-between gap-4">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="text-ui text-fg-2">{reason || "Nothing pushes it up right now."}</p>
                {held && <p className="text-ui text-fg-3">{held}</p>}
                {scored.cycle && (
                  <p className="text-ui text-fg-3">It waits on a task that waits on it, so it ranks as if nothing blocks it. Clear one of the two.</p>
                )}
              </div>
              {score !== null && <p className="shrink-0 text-meta text-fg-3 tabular">Score {score.toFixed(1)}</p>}
            </div>
          </section>
        )}

        <TaskPicker
          task={task}
          kind={picker}
          anchor={moreRef}
          placement="bottom-end"
          lookups={lookups}
          actions={actions}
          onClose={() => {
            refocusIfLost(moreRef.current);
            setPicker(null);
          }}
        />
        <DatePopover
          label="Do on"
          anchor={valueAnchor}
          open={date === "scheduled_for"}
          onOpenChange={(o) => !o && closeValue()}
          value={task.scheduled_for}
          onChange={(scheduled_for) => save("scheduled_for", { scheduled_for })}
        />
        <DatePopover
          label="Deadline"
          anchor={valueAnchor}
          open={date === "deadline"}
          onOpenChange={(o) => !o && closeValue()}
          value={task.deadline}
          onChange={(day) => save("deadline", { deadline: withTime(day, task.deadline) })}
        />
        <EstimatePopover
          anchor={valueAnchor}
          open={date === "estimate"}
          onOpenChange={(o) => !o && closeValue()}
          value={task.estimate_min}
          onChange={(estimate_min) => save("estimate_min", { estimate_min })}
        />
      </InspectorBody>
      <InspectorFooter>
        <Footer task={task} focusing={focusing} startable={!shelved} actions={actions} onDeleted={panel.close} />
      </InspectorFooter>
    </>
  );
}

const COMPLETE_KEYS = "mod+shift+enter";
const STOP_KEYS = "mod+shift+.";

/**
 * Start focus / Not today / Delete; Complete and Stop while a session runs on the task; Reopen once
 * it's done (§4.9). The timer itself stays in the focus player, which shows on every page (law 5).
 * Shelved work (`startable` false) has no Start: Not today and Delete.
 */
function Footer({
  task,
  focusing,
  startable = true,
  actions,
  onDeleted,
}: {
  task: AnyTask;
  focusing: FocusSession | null;
  startable?: boolean;
  actions: typeof taskActions;
  onDeleted: () => void;
}) {
  const mac = useIsMac();
  // A task still being created (a negative id) can't be deleted, started or moved until it exists.
  const pending = task.id < 0;
  const remove = () => {
    actions.remove(task);
    onDeleted();
  };
  // Below 768px the footer has 358px: Delete becomes its icon. Both hide with a breakpoint variant,
  // which wins over the controls' own inline-flex (a bare `hidden` would not).
  const del = (
    <>
      <Button variant="danger" icon={Trash} disabled={pending} onClick={remove} className="ml-auto max-md:hidden">
        Delete
      </Button>
      <IconButton icon={Trash} label="Delete" variant="danger" disabled={pending} onClick={remove} className="ml-auto md:hidden" />
    </>
  );
  if (!isOpen(task))
    return (
      <>
        <Button onClick={() => void actions.reopen(task)}>Reopen</Button>
        {del}
      </>
    );
  if (focusing)
    return (
      <>
        {/* The three-key shortcuts live in tooltips, as on the Now block: inline caps don't fit beside Delete. */}
        <Tooltip label={`Mark ${quoted(task.title)} done and end the session`} kbd={COMPLETE_KEYS}>
          <Button
            variant="primary"
            icon={Check}
            aria-keyshortcuts={ariaKeyShortcuts(COMPLETE_KEYS, mac)}
            onClick={() => actions.completeFocus(focusing)}
          >
            Done
          </Button>
        </Tooltip>
        <Tooltip label="End session" kbd={STOP_KEYS}>
          <Button icon={StopFilled} aria-keyshortcuts={ariaKeyShortcuts(STOP_KEYS, mac)} onClick={() => actions.stopFocus(focusing)}>
            End session
          </Button>
        </Tooltip>
        {del}
      </>
    );
  const estimate = task.estimate_min;
  // §6: the start button names the session's length, "Start 50 min", as on Today and Up next;
  // "Start focus" only when there is no estimate to name. A task in progress resumes, as on the Now block.
  const verb = task.status === "in_progress" ? "Resume" : "Start";
  return (
    <>
      {startable && (
        <Button variant="primary" icon={Play} disabled={pending} onClick={() => void actions.startFocus(task)}>
          {estimate ? `${verb} ${fmtDuration(estimate, "sentence")}` : `${verb} focus`}
        </Button>
      )}
      <Button disabled={pending} onClick={() => void actions.defer(task, 1)}>
        Not today
      </Button>
      {del}
    </>
  );
}



