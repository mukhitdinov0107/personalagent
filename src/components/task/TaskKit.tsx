"use client";

import { useMemo, useState, type ReactNode } from "react";
import { SquarePen } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { toast } from "@/components/ui/Toast";
import { Skeleton } from "@/components/ui/States";
import { quoted } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import type { ScoredTask, Task } from "@/lib/types";
import { addedCopy, type taskActions } from "./actions";
import { AddTaskRow } from "./AddTaskRow";
import { TaskLookupsProvider, type AnyTask, type TaskLookups } from "./options";
import { TaskComposer, type TaskComposerOptions } from "./TaskComposer";
import { TaskInspectorView } from "./TaskInspector";
import { TaskList, TaskRow } from "./TaskRow";

/*
 * Dev-only specimens for the task composites (mounted on /kit/composites#task). Everything is
 * mocked: rows, the Inspector and the composer act on local state and toasts, never the server.
 */

const LOOKUPS: TaskLookups = {
  projects: [
    { id: 901, name: "ZamonPrep", kind: "startup", goal_id: 952, status: "active" },
    { id: 902, name: "AI Engineering", kind: "learning", goal_id: null, status: "active" },
    { id: 903, name: "YouTube", kind: "content", goal_id: null, status: "active" },
    { id: 904, name: "University", kind: "university", goal_id: 951, status: "active" },
    { id: 905, name: "Fitness", kind: "fitness", goal_id: null, status: "active" },
  ],
  courses: [
    { id: 911, code: "CSC 263", name: "Data Structures & Analysis" },
    { id: 912, code: "MAT 223", name: "Linear Algebra" },
  ],
  goals: [
    { id: 951, title: "Graduate successfully", area: "education", status: "active" },
    { id: 952, title: "Build a profitable startup", area: "business", status: "active" },
  ],
};

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** `now` plus `n` days, so deadlines read Today, Tomorrow, a weekday or a date whenever this is opened. */
const day = (now: Date, n: number) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));

function mk(id: number, title: string, rest: Partial<ScoredTask> = {}): ScoredTask {
  return {
    id,
    title,
    description: null,
    project_id: null,
    goal_id: null,
    course_id: null,
    assessment_id: null,
    category: null,
    priority: 3,
    deadline: null,
    scheduled_for: null,
    estimate_min: null,
    difficulty: null,
    energy: null,
    status: "todo",
    depends_on: null,
    recurrence: null,
    ai_notes: null,
    reschedule_count: 0,
    started_at: null,
    completed_at: null,
    created_at: "2026-10-01 09:00:00",
    updated_at: "2026-10-01 09:00:00",
    score: 0,
    reasons: [],
    blocked: false,
    ...rest,
  };
}

function initialTasks(now: Date): ScoredTask[] {
  const doneAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 7, 40);
  return [
    mk(9001, "Study CSC — Chapter 5 (BSTs)", {
      status: "in_progress",
      course_id: 911,
      project_id: 904,
      priority: 2,
      estimate_min: 50,
      deadline: day(now, 4),
      energy: "high",
      description: "Rotations, then the three exercises at the end of the chapter.",
      reasons: ["due in 4 days", "30% of CSC 263 grade", 'moves "Graduate successfully"'],
      score: 76.9,
    }),
    mk(9002, "Email Prof. Lee about midterm coverage", { course_id: 911, priority: 1, estimate_min: 10, deadline: day(now, 1), reasons: ["due tomorrow", "marked top priority"], score: 71.2 }),
    mk(9003, "Review eigenvalue problems for MAT quiz", { course_id: 912, estimate_min: 40, deadline: day(now, 2), reasons: ["due in 2 days", "15% of MAT 223 grade"], score: 64.5 }),
    mk(9004, "CSC A2 — implement hash table", { course_id: 911, project_id: 904, priority: 2, estimate_min: 120, deadline: day(now, 9), reasons: ['moves "Graduate successfully"'], score: 52.3 }),
    mk(9005, "Start startup validation: list 5 potential customers", {
      project_id: 901,
      estimate_min: 20,
      scheduled_for: day(now, 0),
      reschedule_count: 4,
      reasons: ["scheduled for today", "deferred 4×"],
      ai_notes: "Start with the three schools that asked about group pricing last month.",
      score: 49.8,
    }),
    mk(9006, "Set up vLLM locally", { project_id: 902, priority: 2, estimate_min: 60, reasons: ["unblocks 1 task"], score: 44.1 }),
    mk(9007, "Submit CSC lab report", { course_id: 911, estimate_min: 30, deadline: day(now, -2), reasons: ["overdue"], score: 81.4 }),
    mk(9008, "Pay rent", { estimate_min: 10, deadline: day(now, 0), reasons: ["due today"], score: 66 }),
    mk(9009, "Interview 3 churned ZamonPrep users", { project_id: 901, estimate_min: 60, scheduled_for: day(now, 3), reasons: ['moves "Build a profitable startup"'], score: 38.7 }),
    mk(9010, "Script first YouTube video", { project_id: 903, priority: 4, estimate_min: 45, deadline: day(now, 380), score: 21.5 }),
    mk(9011, "Build inference endpoint on vLLM", { project_id: 902, priority: 2, estimate_min: 90, depends_on: 9006, blocked: true, reasons: ["blocked by another task"], score: 12.2 }),
    mk(9012, "Gym — upper body", { project_id: 905, status: "done", estimate_min: 60, completed_at: doneAt.toISOString(), recurrence: "weekly" }),
    mk(9013, "Draft the October newsletter", { project_id: 901, status: "cancelled", estimate_min: 30 }),
  ];
}

/** Actions that move the specimens' local state and show the real toasts, without the server. */
function useInertActions(setTasks: (fn: (list: ScoredTask[]) => ScoredTask[]) => void, setFocus: (id: number | null) => void) {
  return useMemo(() => {
    const patch = (id: number, p: Partial<Task>) => setTasks((list) => list.map((t) => (t.id === id ? { ...t, ...p } : t)));
    const actions: typeof taskActions = {
      complete: (t, opts = {}) => {
        if (!opts.quiet) toast(`Completed ${quoted(t.title)}`, { actions: [{ label: "Undo", onClick: () => undefined }] });
        return { undo: () => undefined };
      },
      reopen: async (t) => patch(t.id, { status: "todo", completed_at: null }),
      defer: async (t, when = 1) => {
        if (when === 1) {
          patch(t.id, { scheduled_for: day(new Date(), 1), reschedule_count: t.reschedule_count + 1 });
          toast("Not today.", {
            detail: t.reschedule_count + 1 >= 2 ? `Deferred ${t.reschedule_count + 1}× now.` : undefined,
            actions: [{ label: "Undo", onClick: () => patch(t.id, { scheduled_for: t.scheduled_for, reschedule_count: t.reschedule_count }) }],
          });
        } else {
          const date = typeof when === "number" ? day(new Date(), when) : when;
          patch(t.id, { scheduled_for: date });
          toast(date ? `Scheduled ${quoted(t.title)}` : `Cleared the date on ${quoted(t.title)}`, { actions: [{ label: "Undo", onClick: () => patch(t.id, { scheduled_for: t.scheduled_for }) }] });
        }
      },
      startFocus: async (t) => {
        patch(t.id, { status: "in_progress" });
        setFocus(t.id);
      },
      completeFocus: (s) => {
        setFocus(null);
        if (!s.task_id) return;
        const id = s.task_id;
        patch(id, { status: "done", completed_at: new Date().toISOString() });
        toast(`Completed ${quoted(s.task_title ?? s.label ?? "Focus session")}`, {
          actions: [{ label: "Undo", onClick: () => patch(id, { status: "in_progress", completed_at: null }) }],
        });
      },
      stopFocus: () => setFocus(null),
      remove: (t) => toast(`Deleted ${quoted(t.title)}`, { actions: [{ label: "Undo", onClick: () => undefined }] }),
      cancel: async (t) => {
        patch(t.id, { status: "cancelled" });
        toast(`Cancelled ${quoted(t.title)}`, { actions: [{ label: "Undo", onClick: () => patch(t.id, { status: t.status }) }] });
      },
      update: async (t, p) => {
        patch(t.id, p);
        return true;
      },
      create: async (fields) => {
        toast(addedCopy(fields.title, fields, LOOKUPS), { actions: [{ label: "Undo", onClick: () => undefined }] });
        return null;
      },
      breakDown: (t) => toast(`Asked the assistant to break down ${quoted(t.title)}`),
    };
    return actions;
  }, [setTasks, setFocus]);
}

function Spec({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 max-w-full">
      <p className="mb-2 text-meta text-fg-3">{label}</p>
      {children}
    </div>
  );
}

/** Every TaskRow state at both densities, the inline Add task row, and static Inspector and composer previews. */
export function TaskKit() {
  // The specimens' dates hang off today, which is unknown while prerendering.
  const now = useNow(60_000);
  if (!now) return <Skeleton className="h-160 w-full" />;
  return <KitBody now={now} />;
}

function KitBody({ now }: { now: Date }) {
  const [tasks, setTasks] = useState(() => initialTasks(now));
  const [focusId, setFocusId] = useState<number | null>(9001);
  // Started 23 minutes before the kit opened; the label ticks from there.
  const [focusStart] = useState(() => new Date(Date.now() - (23 * 60 + 14) * 1000).toISOString());
  const [selected, setSelected] = useState(9001);
  const [dialog, setDialog] = useState<TaskComposerOptions | null>(null);
  const actions = useInertActions(setTasks, setFocusId);
  const open = (t: AnyTask) => setSelected(t.id);
  const byId = (id: number) => tasks.find((t) => t.id === id)!;
  const focusing = (t: AnyTask) => (t.id === focusId ? { startedAt: focusStart } : null);
  const current = byId(selected) ?? tasks[0];
  // The session the Inspector specimen sees: running on the focusing row's task.
  const session =
    focusId === null
      ? null
      : {
          id: -1,
          task_id: focusId,
          project_id: byId(focusId)?.project_id ?? null,
          label: byId(focusId)?.title ?? null,
          planned_min: byId(focusId)?.estimate_min ?? null,
          started_at: focusStart,
          ended_at: null,
          minutes: null,
          outcome: null,
          task_title: byId(focusId)?.title ?? null,
        };

  const compact = (label: string) => (
    <TaskList label={label} actions={actions} onOpen={open}>
      {tasks.map((t) => (
        <TaskRow key={t.id} task={t} density="compact" focusing={focusing(t)} blockedBy={t.depends_on ? byId(t.depends_on)?.title : undefined} />
      ))}
    </TaskList>
  );

  return (
    <TaskLookupsProvider value={LOOKUPS}>
      <div className="flex flex-col gap-8">
        <Spec label="Add task: the capture parser inline. ↵ adds, ⇧↵ opens the composer, a click on a highlighted token un-parses it.">
          <div className="max-w-160">
            <AddTaskRow initialText="Email TA tomorrow #CSC263 15m p2" onCreate={(t) => void actions.create(t)} />
          </div>
        </Spec>

        <Spec label="Compact rows (/tasks): focusing, P1 and P2 rings, overdue, today, tomorrow, 2 days, a later and a next-year deadline, Do on today, deferred 4×, unblocks, blocked, done (completed 07:40) and cancelled. J and K move the cursor; X, F, T, S, P, M and ⌘⌫ act on it.">
          {compact("Up next")}
        </Spec>

        <Spec label="The same rows in a 720px container: the reason column drops out (list width under 1080px).">
          <div className="max-w-180">{compact("Up next, narrow")}</div>
        </Spec>

        <Spec label="Comfortable rows (Today, project workspace, Learning): context plus one signal on line 2, exactly one trailing value (deadline within 7 days, else the timebox, else the estimate).">
          <div className="max-w-160">
            <TaskList label="Up next, comfortable" actions={actions} onOpen={open}>
              <TaskRow task={byId(9001)} density="comfortable" focusing={focusing(byId(9001))} />
              <TaskRow task={byId(9007)} density="comfortable" />
              <TaskRow task={byId(9002)} density="comfortable" />
              <TaskRow task={byId(9005)} density="comfortable" timebox="14:00" />
              <TaskRow task={byId(9009)} density="comfortable" />
              <TaskRow task={byId(9011)} density="comfortable" blockedBy="Set up vLLM locally" />
              <TaskRow task={byId(9006)} density="comfortable" showContext={false} trailing="estimate" />
            </TaskList>
          </div>
        </Spec>

        <Spec label="Below 768px every row switches to the mobile layout: two-line title, one trailing value top right, a visible ⋯, swipe right to complete and left for Not today.">
          <div className="max-w-160">
            <TaskList label="Mobile specimens" actions={actions} onOpen={open}>
              {[9001, 9002, 9005, 9011, 9012].map((id) => (
                <TaskRow key={id} task={byId(id)} density="compact" focusing={focusing(byId(id))} blockedBy={id === 9011 ? "Set up vLLM locally" : undefined} />
              ))}
            </TaskList>
          </div>
        </Spec>

        <div className="flex flex-wrap items-start gap-8">
          <Spec label="Inspector (static): click any row title above to show it here (the first is focusing: Complete and Stop). Edits save to this page only.">
            <div
              role="dialog"
              aria-label="Task inspector preview"
              className="flex h-190 w-100 max-w-full flex-col overflow-hidden rounded-xl bg-surface ring-1 ring-line"
            >
              <TaskInspectorView
                key={current.id}
                task={current}
                scored={current.status === "todo" || current.status === "in_progress" ? current : null}
                allTasks={tasks}
                actions={actions}
                focus={session}
              />
            </div>
          </Spec>
          <Spec label="Composer (static preview of the 560px dialog), opened in ZamonPrep with parsed text.">
            <TaskComposer
              inline
              text="Interview churned users fri 1h p2"
              defaults={{ project_id: 901, goal_id: 952 }}
              onClose={() => undefined}
              onCreate={(t) => void actions.create(t)}
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button icon={SquarePen} onClick={() => setDialog({})}>
                New task
              </Button>
              <Button onClick={() => setDialog({ text: "Email TA tomorrow #CSC263 15m", defaults: { project_id: 904 } })}>
                Open with text
              </Button>
            </div>
            {dialog && (
              <TaskComposer {...dialog} onClose={() => setDialog(null)} onCreate={(t) => void actions.create(t)} />
            )}
          </Spec>
        </div>
      </div>
    </TaskLookupsProvider>
  );
}
