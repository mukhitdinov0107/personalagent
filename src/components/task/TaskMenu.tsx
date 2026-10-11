"use client";

import type { RefObject } from "react";
import {
  CalendarDays,
  CircleSlash,
  Flag,
  FolderKanban,
  ListTree,
  Maximize2,
  Play,
  RotateCcw,
  Signal,
  Timer,
  Trash,
} from "lucide-react";
import { Combobox } from "@/components/ui/Combobox";
import { MenuItem, MenuSeparator } from "@/components/ui/Menu";
import type { Anchor } from "@/lib/ui/position";
import type { taskActions as TaskActions } from "./actions";
import { OFFLINE_HINT } from "./bridge";
import { DatePopover, withTime } from "./DatePicker";
import { PRIORITY_OPTIONS, projectOptions, type AnyTask, type TaskLookups } from "./options";

export type PickerKind = "schedule" | "deadline" | "priority" | "project";

/**
 * After a picker closes, focus goes back to `el` (the row, ⋯ or a trigger) if it was dropped on the
 * page; a picker that hands it back itself is left alone. Keeps the keyboard cursor in place.
 */
export function refocusIfLost(el: HTMLElement | null | undefined) {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (el?.isConnected && (!active || active === document.body)) el.focus({ preventScroll: true });
  });
}

type Actions = typeof TaskActions;

/**
 * The glyph each task verb carries in the ⋯ menu, so the palette's "This task" rows (TaskRow,
 * TaskInspector) show the same one and no row leaves its icon slot empty.
 */
export const TASK_VERB_ICON = {
  schedule: CalendarDays,
  deadline: Flag,
  priority: Signal,
  project: FolderKanban,
  breakDown: ListTree,
  cancel: CircleSlash,
  reopen: RotateCcw,
  remove: Trash,
} as const;

const isOpen = (t: AnyTask) => t.status === "todo" || t.status === "in_progress";

/**
 * The ⋯ menu for a task (§4.7): Open, Start focus, Start 10 min, Schedule…, Set deadline…,
 * Priority…, Move to project…, Break it down, Cancel task, Delete. Done and cancelled tasks get
 * Open, Reopen and Delete. Pickers open beside the ⋯ button through `onPick`.
 */
export function TaskMenuItems({
  task,
  actions,
  onOpen,
  onPick,
  onToggle,
  focusing = false,
  startable = true,
  assistantOnline = true,
}: {
  task: AnyTask;
  actions: Actions;
  /** Omit inside the Inspector, where the task is already open. */
  onOpen?: () => void;
  onPick: (kind: PickerKind) => void;
  /** Complete or reopen; a row runs its own choreography. */
  onToggle?: () => void;
  focusing?: boolean;
  /** False drops Start focus and Start 10 min: shelved work (TaskList `startable`, §5.5). */
  startable?: boolean;
  assistantOnline?: boolean;
}) {
  const open = isOpen(task);
  const canStart = startable && !focusing;
  return (
    <>
      {onOpen && (
        <MenuItem icon={Maximize2} kbd="enter" onSelect={onOpen}>
          Open
        </MenuItem>
      )}
      {open ? (
        <>
          {canStart && (
            <MenuItem icon={Play} kbd="f" onSelect={() => void actions.startFocus(task)}>
              Start focus
            </MenuItem>
          )}
          {canStart && (
            <MenuItem icon={Timer} onSelect={() => void actions.startFocus(task, 10)}>
              Start 10 min
            </MenuItem>
          )}
          <MenuItem icon={CalendarDays} kbd="s" onSelect={() => onPick("schedule")}>
            Schedule…
          </MenuItem>
          <MenuItem icon={Flag} onSelect={() => onPick("deadline")}>
            Set deadline…
          </MenuItem>
          <MenuItem icon={Signal} kbd="p" onSelect={() => onPick("priority")}>
            Priority…
          </MenuItem>
          <MenuItem icon={FolderKanban} kbd="m" onSelect={() => onPick("project")}>
            Move to project…
          </MenuItem>
          <MenuItem
            icon={ListTree}
            data-ask=""
            disabled={!assistantOnline}
            hint={assistantOnline ? undefined : OFFLINE_HINT}
            onSelect={() => actions.breakDown(task)}
          >
            Break it down
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={CircleSlash} onSelect={() => void actions.cancel(task)}>
            Cancel task
          </MenuItem>
        </>
      ) : (
        <>
          <MenuItem icon={RotateCcw} kbd="x" onSelect={onToggle ?? (() => void actions.reopen(task))}>
            Reopen
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      <MenuItem icon={Trash} kbd="mod+backspace" destructive onSelect={() => actions.remove(task)}>
        Delete
      </MenuItem>
    </>
  );
}

/**
 * The picker a row shortcut (S, P, M) or a ⋯ item opened, anchored to the row or the ⋯ button.
 * Closing returns focus to whatever had it when it opened.
 */
export function TaskPicker({
  task,
  kind,
  anchor,
  placement = "bottom-start",
  lookups,
  actions,
  onClose,
}: {
  task: AnyTask;
  kind: PickerKind | null;
  anchor: Anchor | RefObject<HTMLElement | null>;
  placement?: "bottom-start" | "bottom-end";
  lookups: TaskLookups;
  actions: Actions;
  onClose: () => void;
}) {
  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };
  return (
    <>
      <Combobox
        label="Priority"
        anchor={anchor}
        placement={placement}
        open={kind === "priority"}
        onOpenChange={onOpenChange}
        value={task.priority}
        options={PRIORITY_OPTIONS}
        onChange={(priority) => void actions.update(task, { priority })}
      />
      <Combobox
        label="Move to project"
        anchor={anchor}
        placement={placement}
        open={kind === "project"}
        onOpenChange={onOpenChange}
        value={task.project_id}
        options={projectOptions(lookups, task.project_id)}
        searchPlaceholder="Find a project"
        onChange={(project_id) => void actions.update(task, { project_id })}
      />
      <DatePopover
        label="Do on"
        anchor={anchor}
        placement={placement}
        open={kind === "schedule"}
        onOpenChange={onOpenChange}
        value={task.scheduled_for}
        onChange={(day) => void actions.defer(task, day)}
      />
      <DatePopover
        label="Deadline"
        anchor={anchor}
        placement={placement}
        open={kind === "deadline"}
        onOpenChange={onOpenChange}
        value={task.deadline}
        onChange={(day) => void actions.update(task, { deadline: withTime(day, task.deadline) })}
      />
    </>
  );
}

