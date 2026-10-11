"use client";

import { useId, useState } from "react";
import { askAssistant, useAssistantOffline } from "@/components/assistant/store";
import { taskActions, type CompleteHandle } from "@/components/task/actions";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Textarea } from "@/components/ui/Field";
import { StatusCircle } from "@/components/ui/glyphs";
import { Segmented } from "@/components/ui/Segmented";
import { ErrorRow, Skeleton } from "@/components/ui/States";
import { toast } from "@/components/ui/Toast";
import { quoted } from "@/components/ui/utils";
import { useData } from "@/lib/client";
import { pluralize } from "@/lib/format";
import { tasksUrl } from "@/lib/task-cache";
import type { ScoredTask, Task } from "@/lib/types";
import { deferQuietly, saveTaskFields } from "./cache";
import { dayFrom, isForToday, localDay } from "./days";

/*
 * Review today (§5.1 feature map): what got done (read-only), a reflection, and a choice for
 * every unfinished task due or scheduled today: Tomorrow, Leave or Done. Submitting applies the
 * choices with one Undo, then asks the assistant for the review, which streams in its panel.
 */

type Choice = "tomorrow" | "leave" | "done";

const CHOICES = [
  { value: "tomorrow" as const, label: "Tomorrow" },
  { value: "leave" as const, label: "Leave" },
  { value: "done" as const, label: "Done" },
];

const list = (tasks: readonly Pick<Task, "title">[]) => tasks.map((t) => quoted(t.title)).join(", ");

/** Puts a task's dates and deferral count back quietly (Undo); the dialog confirms in one toast. */
const restoreTask = (t: ScoredTask) =>
  saveTaskFields(t, { scheduled_for: t.scheduled_for, reschedule_count: t.reschedule_count }, `Couldn't undo the change to ${quoted(t.title)}.`);

export type ReviewTodayDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Open tasks due or scheduled on or before today (snapshot.dueToday). */
  due: readonly ScoredTask[];
  now: Date;
};

export function ReviewTodayDialog(props: ReviewTodayDialogProps) {
  return props.open ? <ReviewBody {...props} /> : null;
}

function ReviewBody({ onClose, due, now }: ReviewTodayDialogProps) {
  const offline = useAssistantOffline();
  const ids = useId();
  const today = dayFrom(now, 0);
  // Since yesterday (completed_at is UTC), not every finished task ever (lib/data-query).
  const { data: doneList, error, reload } = useData<Task[]>(tasksUrl({ status: "done", done_since: dayFrom(now, -1) }));
  const [note, setNote] = useState("");
  // The list is fixed when the dialog opens, so a choice never jumps to another row.
  // A task already moved past today (Not today) has its answer, so it is not offered again.
  const [carry] = useState(() => due.filter((t) => (t.status === "todo" || t.status === "in_progress") && isForToday(t, today)));
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const choice = (t: ScoredTask): Choice => choices[t.id] ?? "leave";
  const changed = carry.filter((t) => choice(t) !== "leave");
  const completed = (doneList ?? [])
    .filter((t) => t.completed_at && localDay(t.completed_at) === today)
    .sort((a, b) => (a.completed_at ?? "").localeCompare(b.completed_at ?? ""));

  const submit = async () => {
    const tomorrow = dayFrom(now, 1);
    const toTomorrow = carry.filter((t) => choice(t) === "tomorrow");
    const toDone = carry.filter((t) => choice(t) === "done");
    const left = carry.filter((t) => choice(t) === "leave");
    const handles: CompleteHandle[] = toDone.map((t) => taskActions.complete(t, { quiet: true }));
    // Tomorrow is a deferral, recorded as one (the same as Not today), even without a Do on day.
    const deferred = await Promise.all(toTomorrow.map((t) => deferQuietly(t, tomorrow, `Couldn't defer ${quoted(t.title)}.`)));
    const deferredTasks = toTomorrow.filter((_, i) => deferred[i]);

    if (deferredTasks.length || toDone.length) {
      // "Deferred 2 tasks to tomorrow and completed 1", "Deferred 2 tasks to tomorrow", "Completed 1 task" (§6: never "moved").
      const deferredText = deferredTasks.length ? `Deferred ${pluralize(deferredTasks.length, "task")} to tomorrow` : "";
      const doneText = !toDone.length ? "" : deferredText ? ` and completed ${toDone.length}` : `Completed ${pluralize(toDone.length, "task")}`;
      toast(deferredText + doneText, {
        actions: [
          {
            label: "Undo",
            onClick: () => {
              handles.forEach((h) => h.undo());
              deferredTasks.forEach((t) => void restoreTask(t));
            },
          },
        ],
      });
    }

    if (!offline) {
      const lines = [
        "Review my day.",
        completed.length ? `Done today: ${list(completed)}.` : "Nothing was marked done today before this review.",
        toDone.length ? `Marked done just now: ${list(toDone)}.` : "",
        deferredTasks.length ? `Deferred to tomorrow: ${list(deferredTasks)}.` : "",
        left.length ? `Still open and left as is: ${list(left)}.` : "",
        note.trim() ? `My notes: ${note.trim()}` : "",
      ].filter(Boolean);
      askAssistant({ label: "Review today", message: lines.join("\n"), mode: "review" });
    }
    onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Review today"
      width="composer"
      submitLabel={offline ? "Apply choices" : "Review my day"}
      submitDisabled={offline && changed.length === 0}
      onSubmit={submit}
      dirty={note.trim().length > 0 || changed.length > 0}
      footerStart={offline ? <p className="text-meta text-fg-3">The assistant is offline. Your choices still apply.</p> : undefined}
    >
      <div className="flex flex-col gap-6">
        <section aria-labelledby={`${ids}-done`}>
          <h3 id={`${ids}-done`} className="mb-1.5 text-meta font-medium text-fg-2">
            Completed today
          </h3>
          {!doneList ? (
            error ? (
              <ErrorRow message="Couldn't load what you finished." detail={error} onRetry={reload} />
            ) : (
              <Skeleton className="h-7 w-2/3" />
            )
          ) : completed.length === 0 ? (
            <p className="text-ui text-fg-3">Nothing marked done yet today.</p>
          ) : (
            <ul className="flex flex-col">
              {completed.map((t) => (
                <li key={t.id} className="grid h-7 grid-cols-[20px_minmax(0,1fr)] items-center gap-x-3">
                  <StatusCircle status="done" title={t.title} />
                  <span className="truncate text-body text-fg-2" title={t.title}>
                    {t.title}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <Field label="How did it go?">
          <Textarea
            data-autofocus=""
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What got done, what slipped, what you'd change tomorrow."
          />
        </Field>

        {carry.length > 0 && (
          <section aria-labelledby={`${ids}-carry`}>
            <h3 id={`${ids}-carry`} className="mb-1.5 text-meta font-medium text-fg-2">
              Still due today
            </h3>
            <ul className="flex flex-col gap-2 max-md:gap-4">
              {carry.map((t) => (
                <li key={t.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 max-md:grid-cols-1 max-md:gap-1.5">
                  <span className="truncate text-body text-fg" title={t.title}>
                    {t.title}
                  </span>
                  <Segmented
                    label={`What to do with ${quoted(t.title)}`}
                    size="sm"
                    value={choice(t)}
                    onChange={(v) => setChoices((c) => ({ ...c, [t.id]: v }))}
                    options={CHOICES}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}
