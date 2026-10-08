"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { withTime } from "@/components/task/DatePicker";
import type { AnyTask } from "@/components/task/options";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { toast } from "@/components/ui/Toast";
import { quoted } from "@/components/ui/utils";
import { pluralize } from "@/lib/format";
import type { Task } from "@/lib/types";
import { saveTaskFields } from "./cache";
import { dayFrom, dayOf } from "./days";

/*
 * "Reschedule" on an Overdue group (§5.1 Up next, §5.2 Upcoming): All to today, All to tomorrow,
 * or Pick dates…. It moves whichever date has passed (a deadline keeps its time), optimistically,
 * with one toast and one Undo for the whole group.
 */

type Move = { task: AnyTask; patch: Partial<Task> };

/** The past dates on a task, moved to `day`. A task with neither gets a Do on day. */
function movePatch(t: AnyTask, day: string, today: string): Partial<Task> {
  const patch: Partial<Task> = {};
  const deadline = dayOf(t.deadline);
  const scheduled = dayOf(t.scheduled_for);
  if (deadline && deadline < today) patch.deadline = withTime(day, t.deadline);
  if (scheduled && scheduled < today) patch.scheduled_for = day;
  if (!patch.deadline && !patch.scheduled_for) patch.scheduled_for = day;
  return patch;
}

/** The day an overdue task is shown under: its passed deadline, else its passed Do on day. */
const overdueDay = (t: AnyTask, today: string) => {
  const deadline = dayOf(t.deadline);
  return deadline && deadline < today ? deadline : dayOf(t.scheduled_for);
};

/** The server counts a later date as a deferral (repo.updateTask); the optimistic copy mirrors it. */
const send = (move: Move) => saveTaskFields(move.task, move.patch, `Couldn't reschedule ${quoted(move.task.title)}.`, 1);

function undoMoves(moves: Move[]) {
  for (const { task } of moves) {
    const back: Partial<Task> = { deadline: task.deadline, scheduled_for: task.scheduled_for, reschedule_count: task.reschedule_count };
    void saveTaskFields(task, back, `Couldn't undo the change to ${quoted(task.title)}.`);
  }
}

async function apply(moves: Move[], message: string) {
  if (!moves.length) return;
  const sent = await Promise.all(moves.map(send));
  const done = moves.filter((_, i) => sent[i]);
  if (done.length) toast(message, { actions: [{ label: "Undo", onClick: () => undoMoves(done) }] });
}

export type RescheduleMenuProps = {
  /** The Overdue group's tasks. */
  tasks: readonly AnyTask[];
  now: Date;
};

/** The Overdue group's "Reschedule" menu and its Pick dates… dialog. */
export function RescheduleMenu({ tasks, now }: RescheduleMenuProps) {
  const [picking, setPicking] = useState(false);
  const today = dayFrom(now, 0);
  const all = (offset: 0 | 1) => {
    const day = dayFrom(now, offset);
    const moves = tasks.map((task) => ({ task, patch: movePatch(task, day, today) }));
    // §6: a later day is a deferral, said as one ("Deferred 2 tasks to tomorrow"); today is a reschedule.
    void apply(
      moves,
      offset ? `Deferred ${pluralize(moves.length, "task")} to tomorrow` : `Rescheduled ${pluralize(moves.length, "task")} for today`,
    );
  };
  return (
    <>
      <Menu
        label="Reschedule overdue tasks"
        placement="bottom-end"
        trigger={
          // The label and chevron end on the column edge, like the rows' trailing values (§4.8).
          <Button variant="ghost" size="sm" flush="end">
            Reschedule
            <Icon icon={ChevronDown} size={12} />
          </Button>
        }
      >
        <MenuItem onSelect={() => all(0)}>All to today</MenuItem>
        <MenuItem onSelect={() => all(1)}>All to tomorrow</MenuItem>
        <MenuItem onSelect={() => setPicking(true)}>Pick dates…</MenuItem>
      </Menu>
      {picking && <PickDatesDialog tasks={tasks} today={today} onClose={() => setPicking(false)} />}
    </>
  );
}

function PickDatesDialog({ tasks, today, onClose }: { tasks: readonly AnyTask[]; today: string; onClose: () => void }) {
  const [picked, setPicked] = useState<Record<number, string | null>>({});
  const changed = tasks.filter((t) => t.id in picked && picked[t.id] && picked[t.id] !== overdueDay(t, today));
  const submit = () => {
    const moves = changed.map((task) => ({ task, patch: movePatch(task, picked[task.id]!, today) }));
    onClose();
    void apply(moves, `Rescheduled ${pluralize(moves.length, "task")}`);
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Reschedule ${pluralize(tasks.length, "overdue task")}`}
      submitLabel="Reschedule tasks"
      onSubmit={submit}
      submitDisabled={changed.length === 0}
      dirty={changed.length > 0}
    >
      <ul className="flex flex-col gap-3">
        {tasks.map((t) => (
          <li key={t.id} className="grid grid-cols-[minmax(0,1fr)_176px] items-center gap-3 max-md:grid-cols-1 max-md:gap-1.5">
            <span className="truncate text-body text-fg" title={t.title}>
              {t.title}
            </span>
            <DateInput
              value={t.id in picked ? picked[t.id] : overdueDay(t, today)}
              onChange={(day) => setPicked((p) => ({ ...p, [t.id]: day }))}
              aria-label={`New date for ${quoted(t.title)}`}
              placeholder="Type a date"
            />
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
