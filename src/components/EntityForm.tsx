"use client";

import { useEffect, useRef, useState } from "react";
import { Trash } from "lucide-react";
import { composerHosted, openTaskComposer, TaskComposer } from "@/components/task/TaskComposer";
import { usePanel } from "@/components/task/bridge";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Dialog } from "@/components/ui/Dialog";
import { Field as FieldBox, Input, NativeSelect, Textarea } from "@/components/ui/Field";
import { TimeField } from "@/components/ui/TimeField";
import { toast, type ToastAction } from "@/components/ui/Toast";
import { cx, quoted } from "@/components/ui/utils";
import { ApiError, deferCommit, mutate, type CacheDraft } from "@/lib/client";
import { fmtDuration, fmtTime, sqliteNow } from "@/lib/format";
import { patchTask } from "@/lib/task-cache";
import type { Task } from "@/lib/types";

/*
 * The generic schema-driven form for every non-task entity (docs/DESIGN.md §4.20), on Dialog,
 * Field and NativeSelect. It keeps hidden context (a project_id with no visible field), coerces
 * types, shows fields only when they apply, and deletes with an Undo toast instead of a confirm.
 */

type Values = Record<string, unknown>;

export type Field = {
  name: string;
  label: string;
  type?: "text" | "textarea" | "number" | "date" | "datetime" | "select";
  options?: { value: string | number; label: string }[];
  required?: boolean;
  placeholder?: string;
  /** Pairs with the next half field on one row (Start and End). */
  half?: boolean;
  hint?: string;
  /** Number bounds; values outside are clamped on save. */
  min?: number;
  max?: number;
  /** Show the field only when this returns true for the current values. */
  when?: (values: Values) => boolean;
};

type Row = Values & { id?: number };

/** What a record is called in buttons and toasts. */
const NOUN: Record<string, string> = {
  goals: "goal",
  habits: "habit",
  events: "event",
  courses: "course",
  assessments: "assessment",
  projects: "project",
  experiments: "experiment",
  memories: "memory",
  skills: "skill",
  resources: "resource",
  content_items: "item",
  workouts: "workout",
  body_metrics: "weigh-in",
  nutrition_logs: "meals",
  metrics: "reading",
  tasks: "task",
};

/** Verb plus object (§6): "Create goal", "Save goal", "Log workout", "Save weigh-in", "Create idea". */
function submitLabel(table: string, editing: boolean): string {
  // A new content item starts as an idea (§5.9); an existing one may be any stage.
  if (table === "content_items") return editing ? "Save item" : "Create idea";
  const noun = NOUN[table] ?? "changes";
  if (!editing && (table === "workouts" || table === "nutrition_logs")) return `Log ${noun}`;
  if (table === "body_metrics" || table === "metrics") return `Save ${noun}`;
  return `${editing ? "Save" : "Create"} ${noun}`;
}

/** Fields that only apply in some states (§4.20), whichever page builds the form. */
function applies(table: string, field: Field, values: Values): boolean {
  if (field.when) return field.when(values);
  if (table === "habits" && field.name === "target_per_week") return values.cadence === "weekly";
  if (table === "content_items" && ["views", "likes", "comments"].includes(field.name))
    return values.status === "scheduled" || values.status === "published";
  return true;
}

/** Number bounds (§4.2): progress and grades 0–100, levels 0–5, minutes 1–600. */
function bounds(table: string, field: Field): [number, number] | null {
  if (field.min !== undefined || field.max !== undefined) return [field.min ?? -Infinity, field.max ?? Infinity];
  if (field.name === "progress" || field.name === "grade" || field.name === "target_grade") return [0, 100];
  if (table === "assessments" && field.name === "weight") return [0, 100];
  if (field.name === "level" || field.name === "target_level" || field.name === "difficulty") return [0, 5];
  if (field.name === "duration_min" || field.name === "estimate_min") return [1, 600];
  return null;
}

/** The name a toast uses for a record: its title, name or text. */
function recordName(row: Row): string | null {
  for (const key of ["title", "name", "hypothesis", "content", "code"]) {
    const v = row[key];
    if (typeof v === "string" && v.trim()) return v.length > 48 ? `${v.slice(0, 47)}…` : v;
  }
  return null;
}

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/**
 * The stamps the server fills in on a new row (lib/db.ts column defaults), so the optimistic copy a
 * list shows while the create is in flight renders like a saved one: a project's health reads its
 * created_at, a memory's row its last_confirmed.
 */
export function draftStamps(table: string, now = new Date()): Row {
  const at = sqliteNow(now);
  return { created_at: at, updated_at: at, ...(table === "memories" ? { last_confirmed: at } : {}) };
}

/** The optimistic copy of a new record: its stamps, what the form saves, and a temporary negative id. */
const draftRow = (table: string, body: Row): Row => ({ ...draftStamps(table), ...body, id: -Date.now() });

/**
 * The column a failed save names when the database refused an empty value ("NOT NULL constraint
 * failed: skills.level" gives "level"), so the form can say so beside that field.
 */
export function emptyColumn(e: unknown): string | null {
  const raw = e instanceof ApiError ? e.raw : null;
  return raw ? (/NOT NULL constraint failed: \w+\.(\w+)/.exec(raw)?.[1] ?? null) : null;
}

/** A new record's body without its blank fields, so each column's default applies (skills.level 0). */
export const withoutBlanks = (body: Row): Row => Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null && v !== undefined));

/** Options pages pass as raw values ("active", "in_progress") read as words ("Active", "In progress"). */
const optionLabel = (o: { value: string | number; label: string }) =>
  o.label === String(o.value) && /^[a-z][a-z_]*$/.test(o.label) ? o.label[0].toUpperCase() + o.label.slice(1).replace(/_/g, " ") : o.label;
const listUrl = (table: string) => (url: string) => url === `/api/data/${table}` || url.startsWith(`/api/data/${table}?`);

const GONE = Symbol("gone");
const isPlain = (v: unknown): v is Row => typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype;

/**
 * `data` with every copy of one record changed by `fn` (or removed when it returns null), wherever
 * it sits: a /api/data list or a page aggregate (/api/calendar, /api/fitness). A copy is the same
 * id with the same created_at stamp, so records of other tables that share the id are left alone.
 */
function mapRecord<T>(data: T, record: Row, fn: (row: Row) => Row | null): T {
  const same = (v: Row) => v.id === record.id && v.created_at === record.created_at;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      let changed = false;
      const out: unknown[] = [];
      for (const item of v) {
        const next = walk(item);
        if (next !== item) changed = true;
        if (next !== GONE) out.push(next);
      }
      return changed ? out : v;
    }
    if (!isPlain(v)) return v;
    if (same(v)) return fn(v) ?? GONE;
    let changed = false;
    const out: Row = {};
    for (const [key, value] of Object.entries(v)) {
      const next = walk(value);
      if (next !== value) changed = true;
      out[key] = next === GONE ? null : next;
    }
    return changed ? out : v;
  };
  const result = walk(data);
  return (result === GONE ? null : result) as T;
}

/** Applies `fn` to the record in every cached response that can hold it. */
function patchRecord(draft: CacheDraft, table: string, record: Row, fn: (row: Row) => Row | null) {
  if (typeof record.created_at === "string")
    draft.update<unknown>((url) => url.startsWith("/api/") && url !== "/api/shell", (data) => mapRecord(data, record, fn));
  else
    draft.update<Row[]>(listUrl(table), (list) =>
      Array.isArray(list)
        ? list.flatMap((r): Row[] => {
            if (r.id !== record.id) return [r];
            const next = fn(r);
            return next ? [next] : [];
          })
        : list,
    );
}

/** The toast a save shows: its message, an optional detail and up to one action besides Undo. */
export type SavedToast = { message: string; detail?: string; action?: ToastAction };

/** What onSaved learns: whether it was an edit, and Undo for a create (it deletes the new record). */
export type SavedContext = { editing: boolean; undo: () => void };

/**
 * The confirmation for a new record (§3.11), with Undo: "Added “Quiz 2”", "Logged “Upper body”,
 * 50 min", "Weigh-in saved, 72.9 kg". A workout that checked off a habit says so; one that stands for
 * an open task offers to complete it.
 */
function createdToast(table: string, row: Row, name: string): SavedToast {
  switch (table) {
    case "workouts": {
      const min = typeof row.duration_min === "number" ? row.duration_min : null;
      const label = typeof row.title === "string" && row.title.trim() ? row.title : null;
      const message = `Logged ${label ? quoted(label) : "the workout"}${min ? `, ${fmtDuration(min, "sentence")}` : ""}`;
      const habits = Array.isArray(row.habits_logged) ? (row.habits_logged as { name: string }[]).map((h) => h.name) : [];
      const task = row.also_complete as { id: number; title: string } | null | undefined;
      const checked = habits.length ? `${habits.join(" and ")} checked off.` : "";
      if (task)
        return {
          message,
          detail: [checked, `Also complete ${quoted(task.title)}?`].filter(Boolean).join(" "),
          action: { label: "Complete", onClick: () => completeTask(task) },
        };
      return { message, detail: checked || undefined };
    }
    case "body_metrics":
      return { message: typeof row.weight === "number" ? `Weigh-in saved, ${row.weight} kg` : "Weigh-in saved" };
    case "nutrition_logs":
      return { message: typeof row.calories === "number" ? `Meals logged, ${row.calories} kcal` : "Meals logged" };
    case "metrics":
      return { message: `Saved ${quoted(name)}` };
    default:
      return { message: `Added ${quoted(name)}` };
  }
}

/** The workout toast's "Complete": the task it stands for is done, with its own Undo toast. */
function completeTask(task: { id: number; title: string }) {
  void mutate(`/api/tasks/${task.id}/action`, "POST", { action: "complete" }, {
    optimistic: (draft) => patchTask(draft, task.id, (t) => ({ ...t, status: "done", completed_at: new Date().toISOString() })),
    toast: `Couldn't complete ${quoted(task.title)}.`,
  }).then(
    () =>
      toast(`Completed ${quoted(task.title)}`, {
        actions: [
          {
            label: "Undo",
            onClick: () =>
              void mutate(`/api/tasks/${task.id}/action`, "POST", { action: "reopen" }, {
                optimistic: (draft) => patchTask(draft, task.id, (t) => ({ ...t, status: "todo", completed_at: null })),
                toast: `Couldn't reopen ${quoted(task.title)}.`,
              }).catch(() => undefined),
          },
        ],
      }),
    () => undefined,
  );
}

/**
 * Undo of a create: deletes the new record everywhere it is cached, and takes back what the server
 * did with it (the habit days a workout checked off).
 */
function undoCreate(table: string, created: Row, name: string) {
  void mutate(`/api/data/${table}/${created.id}`, "DELETE", undefined, {
    optimistic: (draft) => patchRecord(draft, table, created, () => null),
    toast: `Couldn't remove ${quoted(name)}.`,
  }).then(
    () => {
      const habits = Array.isArray(created.habits_logged) ? (created.habits_logged as { id: number }[]) : [];
      const date = typeof created.date === "string" ? created.date.slice(0, 10) : null;
      if (date)
        for (const h of habits)
          void mutate("/api/habits", "POST", { habit_id: h.id, date, done: false }, { toast: false }).catch(() => undefined);
    },
    () => undefined,
  );
}

/** Generic create and edit dialog backed by /api/data/[table]. */
export function EntityForm({
  table,
  title,
  fields,
  initial,
  draft,
  onClose,
  canDelete = true,
  submitLabel: submitText,
  transform,
  onSaved,
}: {
  table: string;
  title: string;
  fields: Field[];
  initial?: Row | null;
  /**
   * Values the person already typed elsewhere (the palette's text, carried as `?new=idea&title=…`).
   * The form opens with them, and unlike `initial` they count as edits, so closing asks before
   * discarding them.
   */
  draft?: Row;
  onClose: () => void;
  canDelete?: boolean;
  /** Overrides the derived "Create goal" / "Save goal". */
  submitLabel?: string;
  /**
   * Adjusts the body before it is saved, after validation and coercion (a grade entered on an
   * assessment also marks it graded). Gets the body and whether a record is being edited.
   */
  transform?: (body: Row, ctx: { editing: boolean; initial: Row | null }) => Row;
  /**
   * Called with the saved record once the server has it (a create's response carries server
   * extras, such as a workout's `also_complete`). A create toasts "Added “X”" with Undo unless this
   * returns a SavedToast to show instead (Undo is still added) or false (the page confirms it
   * itself, with `ctx.undo`). Edits stay quiet unless it returns a toast.
   */
  onSaved?: (saved: Row, ctx: SavedContext) => SavedToast | false | void;
}) {
  const [values, setValues] = useState<Row>(() => ({ ...(initial ?? {}), ...(draft ?? {}) }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  // A save that fails after the form was closed (Cancel while it was in flight) still says so.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const editing = Boolean(initial?.id);
  const visible = fields.filter((f) => applies(table, f, values));
  const dirty = fields.some((f) => str(values[f.name]) !== str(initial?.[f.name]));

  const set = (name: string, v: unknown) => {
    setValues((s) => ({ ...s, [name]: v }));
    if (errors[name])
      setErrors((all) => {
        const rest = { ...all };
        delete rest[name];
        return rest;
      });
  };

  const save = () => {
    const missing: Record<string, string> = {};
    const body: Row = {};
    // New records keep context passed in `initial` that has no visible field (project_id, course_id).
    if (!editing && initial)
      for (const [k, v] of Object.entries(initial))
        if (!["id", "created_at", "updated_at"].includes(k) && v !== undefined && v !== null) body[k] = v;
    for (const f of fields) {
      if (!applies(table, f, values)) continue;
      let v = values[f.name];
      if (typeof v === "string") v = f.type === "textarea" ? v : v.trim();
      if (v === "" || v === undefined) v = null;
      const numeric = f.type === "number" || (f.type === "select" && typeof f.options?.[0]?.value === "number");
      if (v !== null && numeric) {
        const n = Number(v);
        if (!Number.isFinite(n)) {
          missing[f.name] = "Enter a number.";
          continue;
        }
        const range = f.type === "number" ? bounds(table, f) : null;
        v = range ? Math.min(range[1], Math.max(range[0], n)) : n;
      }
      if (v === null && f.required) missing[f.name] = "This can't be empty.";
      body[f.name] = v;
    }
    if (Object.keys(missing).length) {
      // Shown beside each field; returning normally keeps the dialog open without a second message.
      setErrors(missing);
      return;
    }
    if (transform) Object.assign(body, transform({ ...body }, { editing, initial: initial ?? null }));
    const name = recordName({ ...initial, ...body }) ?? NOUN[table] ?? "record";

    /*
     * The dialog stays open, its button spinning, until the server has the record, so nothing typed
     * is lost to a failure. The list shows the change at once (optimistic) and takes it back if the
     * save fails. An empty value the database refuses is reported beside its field; any other
     * failure under the fields, by the Dialog. Once the form is gone (closed mid-save) a toast says it.
     */
    const failed = (e: unknown, message: string) => {
      const column = emptyColumn(e);
      if (column && mounted.current && visible.some((f) => f.name === column)) {
        setErrors((all) => ({ ...all, [column]: "This can't be empty." }));
        return;
      }
      if (!mounted.current) {
        toast.error(message, { detail: e instanceof Error ? e.message : undefined });
        return;
      }
      throw e;
    };

    if (editing) {
      const id = initial!.id!;
      return mutate<Row>(`/api/data/${table}/${id}`, "PATCH", body, {
        optimistic: (draft: CacheDraft) => patchRecord(draft, table, initial!, (r) => ({ ...r, ...body })),
        toast: false,
      }).then(
        (saved) => {
          onClose();
          const shown = onSaved?.(saved ?? { ...initial, ...body }, { editing: true, undo: () => undefined });
          if (shown) toast(shown.message, { detail: shown.detail, actions: shown.action ? [shown.action] : undefined });
        },
        (e: unknown) => failed(e, `Couldn't save ${quoted(name)}.`),
      );
    }
    // Blank fields stay out of the request, so a NOT NULL column takes its default (a skill's level
    // 0) instead of failing; the optimistic row keeps them as null, as the form showed them.
    const row = draftRow(table, body);
    return mutate<Row>(`/api/data/${table}`, "POST", withoutBlanks(body), {
      optimistic: (draft: CacheDraft) => draft.update<Row[]>(listUrl(table), (list) => (Array.isArray(list) ? [...list, row] : list)),
      toast: false,
    }).then(
      (created) => {
        onClose();
        const undo = () => undoCreate(table, created, name);
        const custom = onSaved?.(created, { editing: false, undo });
        if (custom === false) return;
        const shown = custom ?? createdToast(table, created, recordName(created) ?? name);
        toast(shown.message, {
          detail: shown.detail,
          actions: [{ label: "Undo", onClick: undo }, ...(shown.action ? [shown.action] : [])],
        });
      },
      (e: unknown) => failed(e, `Couldn't add ${quoted(name)}.`),
    );
  };

  const remove = () => {
    const id = initial!.id!;
    const name = recordName(initial!);
    deferCommit(`/api/data/${table}/${id}`, "DELETE", undefined, {
      optimistic: (draft) => patchRecord(draft, table, initial!, () => null),
      toast: name ? `Deleted ${quoted(name)}` : `Deleted the ${NOUN[table] ?? "record"}`,
      error: `Couldn't delete ${name ? quoted(name) : `the ${NOUN[table] ?? "record"}`}.`,
    });
    onClose();
  };

  // Paired half fields share a row; everything else is a single column.
  const rows: Field[][] = [];
  for (const f of visible) {
    const last = rows[rows.length - 1];
    if (f.half && last?.length === 1 && last[0].half) last.push(f);
    else rows.push([f]);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      submitLabel={submitText ?? submitLabel(table, editing)}
      onSubmit={save}
      dirty={dirty}
      footerStart={
        editing && canDelete ? (
          <Button variant="danger" icon={Trash} onClick={remove}>
            Delete
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {rows.map((row) => (
          <div
            key={row.map((f) => f.name).join()}
            className={
              row.length > 1
                ? // A date and time pair needs the full width on phones: two of them stack.
                  cx("grid grid-cols-2 gap-3", row.some((f) => f.type === "datetime") && "max-md:grid-cols-1")
                : "flex flex-col"
            }
          >
            {row.map((f) => (
              <FieldBox key={f.name} label={f.label} hint={f.hint} error={errors[f.name]}>
                <Control
                  field={f}
                  value={values[f.name]}
                  autoFocus={!editing && f === visible[0]}
                  onChange={(v) => set(f.name, v)}
                />
              </FieldBox>
            ))}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function Control({
  field: f,
  value,
  autoFocus,
  onChange,
}: {
  field: Field;
  value: unknown;
  autoFocus: boolean;
  onChange: (v: string) => void;
}) {
  const v = str(value);
  const focus = autoFocus ? { "data-autofocus": "" } : {};
  // Days use the DateInput (§4.2, Phase 2): "No date" when empty, "Sat, Jun 5, 2027" when set.
  if (f.type === "date")
    return <DateInput value={v ? v.slice(0, 10) : null} placeholder={f.placeholder ?? "No date"} autoFocus={autoFocus} onChange={(d) => onChange(d ?? "")} />;
  if (f.type === "datetime") return <DateTimeControl value={v} placeholder={f.placeholder} autoFocus={autoFocus} onChange={onChange} />;
  if (f.type === "textarea")
    return <Textarea {...focus} value={v} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} />;
  if (f.type === "select")
    return (
      <NativeSelect {...focus} value={v} onChange={(e) => onChange(e.target.value)}>
        {!f.required && <option value="">None</option>}
        {f.required && !f.options?.some((o) => String(o.value) === v) && (
          <option value="" disabled>
            Choose…
          </option>
        )}
        {f.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {optionLabel(o)}
          </option>
        ))}
      </NativeSelect>
    );
  return (
    <Input
      {...focus}
      type={f.type ?? "text"}
      value={v}
      placeholder={f.placeholder}
      step={f.type === "number" ? "any" : undefined}
      inputMode={f.type === "number" ? "decimal" : undefined}
      className={f.type === "number" ? "tabular" : undefined}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/**
 * A date and a 24-hour time (§2.5), joined as "YYYY-MM-DDTHH:mm"; never the native datetime-local,
 * which follows the browser's 12-hour locale. A day with no time is stored as the day alone.
 */
function DateTimeControl({
  value,
  placeholder,
  autoFocus,
  onChange,
}: {
  value: string;
  placeholder?: string;
  autoFocus: boolean;
  onChange: (v: string) => void;
}) {
  const day = value ? value.slice(0, 10) : null;
  const hm = /T(\d{2}):(\d{2})/.exec(value);
  const minute = hm ? +hm[1] * 60 + +hm[2] : null;
  const join = (d: string | null, m: number | null) => (d ? (m === null ? d : `${d}T${fmtTime(m)}`) : "");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_80px] gap-2 max-md:grid-cols-[minmax(0,1fr)_96px]">
      <DateInput value={day} placeholder={placeholder ?? "No date"} autoFocus={autoFocus} onChange={(d) => onChange(join(d, minute))} />
      <TimeField
        aria-label="Time"
        value={minute}
        clearable
        disabled={!day}
        placeholder="Time"
        onChange={(m) => onChange(join(day, m))}
      />
    </div>
  );
}

/** Priority as words for goals and projects ("Critical" is 1, "Someday" is 5). */
export const PRIORITY_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: "Critical" },
  { value: 2, label: "High" },
  { value: 3, label: "Normal" },
  { value: 4, label: "Low" },
  { value: 5, label: "Someday" },
];

/**
 * The old task editor, kept for pages that still mount it: a new task opens the TaskComposer with
 * the same context defaults, an existing one opens in the Inspector (§5.2). Where no composer host
 * is mounted yet, it shows the composer itself.
 */
export function TaskEditor({ task, onClose, defaults }: { task?: Task | null; onClose: () => void; defaults?: Partial<Task> }) {
  const panel = usePanel();
  // Decided once: the pages mount it to open something, then unmount it through onClose.
  const [first] = useState(() => ({ id: task?.id ?? null, defaults, onClose, open: panel.open, inline: !task && !composerHosted() }));
  useEffect(() => {
    if (first.inline) return;
    if (first.id !== null) first.open("task", first.id);
    else openTaskComposer({ defaults: { ...first.defaults } });
    first.onClose();
  }, [first]);
  return first.inline ? <TaskComposer defaults={defaults} onClose={onClose} /> : null;
}

