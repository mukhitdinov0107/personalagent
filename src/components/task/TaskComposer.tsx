"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  BatteryMedium,
  CalendarDays,
  CircleDot,
  Clock,
  Ellipsis,
  Flag,
  FolderKanban,
  Gauge,
  GraduationCap,
  Repeat,
  Signal,
  StickyNote,
  Tag,
  Target,
  type LucideIcon,
} from "lucide-react";
import { Button, buttonClass, IconButton } from "@/components/ui/Button";
import { Combobox, type ComboboxOption } from "@/components/ui/Combobox";
import { Dialog } from "@/components/ui/Dialog";
import { FieldError, Textarea } from "@/components/ui/Field";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { Switch } from "@/components/ui/Switch";
import { useNow } from "@/lib/client";
import { dueLabel, fmtDuration } from "@/lib/format";
import type { Task } from "@/lib/types";
import { taskActions } from "./actions";
import { usePanel } from "./bridge";
import { CaptureTextarea, useCapture } from "./CaptureInput";
import { refocusIfLost } from "./TaskMenu";
import { DatePopover, withTime } from "./DatePicker";
import { EstimatePopover } from "./EstimatePicker";
import {
  DIFFICULTY_OPTIONS,
  ENERGY_OPTIONS,
  PRIORITY_OPTIONS,
  STATUS_OPTIONS,
  categoryLabel,
  categoryOptions,
  courseOptions,
  goalOptions,
  priorityLabel,
  projectOptions,
  repeatLabel,
  repeatOptions,
  useTaskLookups,
  type TaskLookups,
} from "./options";

/*
 * TaskComposer (docs/DESIGN.md §4.9): the full create dialog, from ⇧↵ in the palette or an Add task
 * row, or "New task" on /tasks. Its title parses as you type, exactly as capture does; context
 * defaults (project_id, goal_id, category) pass through as the old TaskEditor's did.
 */

export type TaskComposerOptions = { text?: string; defaults?: Partial<Task> };

type Request = TaskComposerOptions & { seq: number };
let request: Request | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Opens the composer from anywhere (palette ⇧↵, Add task ⇧↵, "New task"). TaskComposerHost renders it. */
export function openTaskComposer(opts: TaskComposerOptions = {}): void {
  request = { ...opts, seq: ++seq };
  emit();
}

function closeTaskComposer() {
  request = null;
  emit();
}

let hosts = 0;

/** True while a TaskComposerHost is mounted, so openTaskComposer() will show something. */
export function composerHosted(): boolean {
  return hosts > 0;
}

/** Mount once (the AppShell does): renders the composer while one is open. */
export function TaskComposerHost() {
  const open = useSyncExternalStore(subscribe, () => request, () => null);
  useEffect(() => {
    hosts++;
    return () => {
      hosts--;
    };
  }, []);
  return open ? <Composer key={open.seq} request={open} onClose={closeTaskComposer} /> : null;
}

export type TaskComposerProps = TaskComposerOptions & {
  onClose: () => void;
  /** Receives the new task instead of creating it (dev specimens). */
  onCreate?: (task: Partial<Task> & { title: string }) => void;
  /** A static, non-modal frame instead of the Dialog (dev specimens only). */
  inline?: boolean;
};

/** The composer dialog rendered in place (open while mounted), for callers outside the shell. */
export function TaskComposer({ text, defaults, ...rest }: TaskComposerProps) {
  const [req] = useState<Request>(() => ({ text, defaults, seq: 0 }));
  return <Composer request={req} {...rest} />;
}

type Picker =
  | "project"
  | "priority"
  | "deadline"
  | "scheduled"
  | "estimate"
  | "goal"
  | "course"
  | "energy"
  | "difficulty"
  | "category"
  | "repeats"
  | "status";
type Extra = "goal" | "course" | "energy" | "difficulty" | "category" | "repeats" | "status" | "notes";

const EXTRAS: { key: Extra; label: string; icon: LucideIcon }[] = [
  { key: "goal", label: "Goal", icon: Target },
  { key: "course", label: "Course", icon: GraduationCap },
  { key: "energy", label: "Energy", icon: BatteryMedium },
  { key: "difficulty", label: "Difficulty", icon: Gauge },
  { key: "category", label: "Category", icon: Tag },
  { key: "repeats", label: "Repeats", icon: Repeat },
  { key: "status", label: "Status", icon: CircleDot },
  { key: "notes", label: "Notes", icon: StickyNote },
];

const ENERGY_PICKS: ComboboxOption<string | null>[] = [{ value: null, label: "Not set" }, ...ENERGY_OPTIONS];
const DIFFICULTY_PICKS: ComboboxOption<number | null>[] = [
  { value: null, label: "Not set" },
  ...DIFFICULTY_OPTIONS.map((o) => ({ value: Number(o.value), label: o.label })),
];

/** "New task in ZamonPrep", from the context it was opened with. */
function composerTitle(defaults: Partial<Task>, lookups: TaskLookups): string {
  const course = defaults.course_id ? lookups.courses.find((c) => c.id === defaults.course_id) : undefined;
  const project = defaults.project_id ? lookups.projects.find((p) => p.id === defaults.project_id) : undefined;
  const where = course ? (course.code ?? course.name) : project?.name;
  return where ? `New task in ${where}` : "New task";
}

/** "Tomorrow", "Fri", "Oct 19"; the stored day until the clock is known. */
const dayText = (iso: string, now: Date | null) => (now && dueLabel(iso, now)?.text) || iso.slice(0, 10);

function Composer({
  request: req,
  onClose,
  onCreate,
  inline = false,
}: { request: Request } & Omit<TaskComposerProps, keyof TaskComposerOptions>) {
  const lookups = useTaskLookups();
  const panel = usePanel();
  const now = useNow(60_000);
  const capture = useCapture(lookups, req.text ?? "");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState<string | null>(null);
  const [picks, setPicks] = useState<Partial<Task>>({});
  const [revealed, setRevealed] = useState<Extra[]>([]);
  const [picker, setPicker] = useState<{ key: Picker; from: "trigger" | "menu" } | null>(null);
  const [more, setMore] = useState(false);
  const [titleError, setTitleError] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const [moreEl, setMoreEl] = useState<HTMLButtonElement | null>(null);
  /** Whatever opened the current picker: its trigger, or ⋯ for a property added from the menu. */
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const anchor = useMemo(() => ({ current: anchorEl }), [anchorEl]);
  /** Set when a press lands on the open picker's own trigger: the list closes and stays closed. */
  const [skip, setSkip] = useState<Picker | null>(null);

  // Opened with text (⇧↵ from capture): keep typing at the end.
  useEffect(() => {
    const el = titleRef.current;
    if (el) el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const defaults = req.defaults ?? {};
  const fields: Partial<Task> = { ...defaults, ...capture.result.fields, ...picks };
  const set = (patch: Partial<Task>) => setPicks((p) => ({ ...p, ...patch }));

  const shown = (key: Extra) =>
    revealed.includes(key) ||
    (key === "goal" && fields.goal_id != null) ||
    (key === "course" && fields.course_id != null) ||
    (key === "energy" && fields.energy != null) ||
    (key === "difficulty" && fields.difficulty != null) ||
    (key === "category" && fields.category != null) ||
    (key === "repeats" && fields.recurrence != null) ||
    (key === "status" && fields.status != null && fields.status !== "todo") ||
    (key === "notes" && notes !== null);

  const press = (key: Picker, el: HTMLElement) => {
    if (skip === key) return setSkip(null);
    setAnchorEl(el);
    setPicker((p) => (p?.key === key ? null : { key, from: "trigger" }));
  };
  const closed = (key: Picker) => (open: boolean) => {
    if (open) return;
    refocusIfLost(anchorEl);
    setPicker((p) => (p?.key === key ? null : p));
  };

  const submit = () => {
    const title = capture.result.title.trim();
    if (!title) {
      setTitleError(true);
      titleRef.current?.focus();
      return;
    }
    const body: Partial<Task> & { title: string } = {
      ...fields,
      title,
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(notes?.trim() ? { ai_notes: notes.trim() } : {}),
    };
    // Optimistic: the task shows in lists at once; a failure brings a Retry toast.
    if (onCreate) onCreate(body);
    else void taskActions.create(body, { onOpen: (id) => panel.open("task", id), lookups });
    if (!more) return onClose();
    capture.reset();
    setDescription("");
    if (notes !== null) setNotes("");
    titleRef.current?.focus();
  };

  const trigger = (key: Picker, icon: LucideIcon, label: string, value: string | null) => (
    <PropertyTrigger
      icon={icon}
      label={label}
      value={value}
      expanded={picker?.key === key}
      onPressStart={() => setSkip(picker?.key === key ? key : null)}
      onPress={(el) => press(key, el)}
    />
  );

  const project = fields.project_id ? lookups.projects.find((p) => p.id === fields.project_id) : undefined;
  const course = fields.course_id ? lookups.courses.find((c) => c.id === fields.course_id) : undefined;
  const goal = fields.goal_id ? lookups.goals.find((g) => g.id === fields.goal_id) : undefined;
  const dirty = Boolean(capture.text.trim() || description.trim() || notes?.trim());

  const title = composerTitle(defaults, lookups);
  const createMore = (
    <label className="flex items-center gap-2 text-ui text-fg-2">
      <Switch checked={more} onChange={setMore} aria-labelledby={`composer-more-${req.seq}`} />
      <span id={`composer-more-${req.seq}`}>Create more</span>
    </label>
  );
  const body = (
    <>
      <div className="flex flex-col gap-2">
        <CaptureTextarea
          ref={titleRef}
          data-autofocus={inline ? undefined : ""}
          aria-label="Title"
          aria-invalid={titleError || undefined}
          placeholder="Task title"
          value={capture.text}
          onValueChange={(text) => {
            capture.setText(text);
            if (titleError) setTitleError(false);
          }}
          tokens={capture.result.tokens}
          onUnparse={capture.unparse}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey) return;
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }}
          textClassName="text-title text-fg"
        />
        {titleError && <FieldError>Add a title.</FieldError>}
        <textarea
          aria-label="Description"
          placeholder="Add description…"
          value={description}
          rows={1}
          onChange={(e) => setDescription(e.target.value)}
          className="field-sizing-content max-h-60 min-h-6 resize-none bg-transparent text-reading text-fg outline-none placeholder:text-fg-3 max-md:text-input-touch"
        />
        {notes !== null && (
          <Textarea aria-label="Notes" placeholder="Add notes…" value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-2" />
        )}
      </div>

      <div className="-mx-2.5 mt-4 flex flex-wrap items-center gap-1">
        {trigger("project", FolderKanban, "Project", project?.name ?? null)}
        {trigger("priority", Signal, "Priority", fields.priority != null ? priorityLabel(fields.priority) : null)}
        {trigger("deadline", Flag, "Deadline", fields.deadline ? dayText(fields.deadline, now) : null)}
        {trigger("scheduled", CalendarDays, "Do on", fields.scheduled_for ? dayText(fields.scheduled_for, now) : null)}
        {trigger("estimate", Clock, "Estimate", fields.estimate_min ? fmtDuration(fields.estimate_min) : null)}
        {shown("goal") && trigger("goal", Target, "Goal", goal?.title ?? null)}
        {shown("course") && trigger("course", GraduationCap, "Course", course ? (course.code ?? course.name) : null)}
        {shown("energy") && trigger("energy", BatteryMedium, "Energy", fields.energy ? `${ENERGY_OPTIONS.find((o) => o.value === fields.energy)?.label} energy` : null)}
        {shown("difficulty") && trigger("difficulty", Gauge, "Difficulty", fields.difficulty ? `Difficulty ${fields.difficulty}` : null)}
        {shown("category") && trigger("category", Tag, "Category", fields.category ? categoryLabel(fields.category) : null)}
        {shown("repeats") && trigger("repeats", Repeat, "Repeats", fields.recurrence ? repeatLabel(fields.recurrence) : null)}
        {shown("status") && trigger("status", CircleDot, "Status", fields.status ? (STATUS_OPTIONS.find((o) => o.value === fields.status)?.label ?? null) : null)}
        <Menu label="More properties" trigger={<IconButton ref={setMoreEl} icon={Ellipsis} label="More properties" />}>
          {EXTRAS.filter((x) => !shown(x.key)).map((x) => (
            <MenuItem
              key={x.key}
              icon={x.icon}
              onSelect={() => {
                setRevealed((r) => [...r, x.key]);
                if (x.key === "notes") setNotes("");
                else {
                  setAnchorEl(moreEl);
                  setPicker({ key: x.key, from: "menu" });
                }
              }}
            >
              {x.label}…
            </MenuItem>
          ))}
        </Menu>
      </div>

      <Combobox
        open={picker?.key === "project"}
        anchor={anchor}
        onOpenChange={closed("project")}
        label="Project"
        value={fields.project_id ?? null}
        options={projectOptions(lookups, fields.project_id)}
        searchPlaceholder="Find a project"
        onChange={(project_id) => set({ project_id })}
      />
      <Combobox
        open={picker?.key === "priority"}
        anchor={anchor}
        onOpenChange={closed("priority")}
        label="Priority"
        value={fields.priority ?? 3}
        options={PRIORITY_OPTIONS}
        onChange={(priority) => set({ priority })}
      />
      <DatePopover
        open={picker?.key === "deadline"}
        anchor={anchor}
        onOpenChange={closed("deadline")}
        label="Deadline"
        value={fields.deadline ?? null}
        onChange={(day) => set({ deadline: withTime(day, fields.deadline ?? null) })}
      />
      <DatePopover
        open={picker?.key === "scheduled"}
        anchor={anchor}
        onOpenChange={closed("scheduled")}
        label="Do on"
        value={fields.scheduled_for ?? null}
        onChange={(scheduled_for) => set({ scheduled_for })}
      />
      <EstimatePopover
        open={picker?.key === "estimate"}
        anchor={anchor}
        onOpenChange={closed("estimate")}
        value={fields.estimate_min ?? null}
        onChange={(estimate_min) => set({ estimate_min })}
      />
      <Combobox
        open={picker?.key === "goal"}
        anchor={anchor}
        onOpenChange={closed("goal")}
        label="Goal"
        value={fields.goal_id ?? null}
        options={goalOptions(lookups, fields.goal_id)}
        searchPlaceholder="Find a goal"
        onChange={(goal_id) => set({ goal_id })}
      />
      <Combobox
        open={picker?.key === "course"}
        anchor={anchor}
        onOpenChange={closed("course")}
        label="Course"
        value={fields.course_id ?? null}
        options={courseOptions(lookups)}
        searchPlaceholder="Find a course"
        onChange={(course_id) => set({ course_id })}
      />
      <Combobox
        open={picker?.key === "energy"}
        anchor={anchor}
        onOpenChange={closed("energy")}
        label="Energy"
        value={fields.energy ?? null}
        options={ENERGY_PICKS}
        onChange={(energy) => set({ energy })}
      />
      <Combobox
        open={picker?.key === "difficulty"}
        anchor={anchor}
        onOpenChange={closed("difficulty")}
        label="Difficulty"
        value={fields.difficulty ?? null}
        options={DIFFICULTY_PICKS}
        onChange={(difficulty) => set({ difficulty })}
      />
      <Combobox
        open={picker?.key === "category"}
        anchor={anchor}
        onOpenChange={closed("category")}
        label="Category"
        value={fields.category ?? null}
        options={categoryOptions(fields.category)}
        searchPlaceholder="Find a category"
        onChange={(category) => set({ category })}
      />
      <Combobox
        open={picker?.key === "repeats"}
        anchor={anchor}
        onOpenChange={closed("repeats")}
        label="Repeats"
        value={fields.recurrence ?? null}
        options={repeatOptions(fields.recurrence)}
        onChange={(recurrence) => set({ recurrence })}
      />
      <Combobox
        open={picker?.key === "status"}
        anchor={anchor}
        onOpenChange={closed("status")}
        label="Status"
        value={fields.status ?? "todo"}
        options={STATUS_OPTIONS}
        onChange={(status) => set({ status })}
      />
      <span className="sr-only" aria-live="polite">
        {capture.result.tokens.length ? `Parsed ${capture.result.tokens.map((t) => t.label).join(", ")}` : ""}
      </span>
    </>
  );

  if (inline)
    return (
      // A static preview for the dev specimens: the dialog's content and footer, without the modal.
      <form
        role="dialog"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex w-140 max-w-full flex-col rounded-xl bg-raised shadow-dialog [--plane-hover:var(--menu-selected)] [--ring-gap:var(--raised)]"
      >
        <h3 className="flex h-13 items-center px-5 text-heading text-fg">{title}</h3>
        <div className="px-5 pb-5">{body}</div>
        <div className="flex h-14 items-center gap-2 border-t border-line px-5">
          {createMore}
          <span className="ml-auto flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" kbd="mod+enter">
              Create task
            </Button>
          </span>
        </div>
      </form>
    );

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      width="composer"
      submitLabel="Create task"
      onSubmit={submit}
      dirty={dirty}
      footerStart={createMore}
    >
      {body}
    </Dialog>
  );
}

/** A ghost property trigger: the field's name until it has a value, then the value in --fg (as Combobox shows it). */
function PropertyTrigger({
  icon,
  label,
  value,
  expanded,
  onPressStart,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null;
  expanded: boolean;
  /** Pointer down, before the open list's outside-press closes it. */
  onPressStart: () => void;
  onPress: (el: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      data-touch=""
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-label={value ? `${label}: ${value}` : label}
      onPointerDown={onPressStart}
      onClick={(e) => onPress(e.currentTarget)}
      className={buttonClass({ variant: value ? "value" : "ghost", size: "sm", className: "min-w-0 max-w-60" })}
    >
      <Icon icon={icon} size={14} className="text-fg-3" />
      <span className="truncate">{value ?? label}</span>
    </button>
  );
}
