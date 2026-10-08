"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { goalOptions, PRIORITY_OPTIONS, useTaskLookups } from "@/components/task/options";
import { Button, buttonClass } from "@/components/ui/Button";
import { Combobox, type ComboboxOption } from "@/components/ui/Combobox";
import { Field, Input } from "@/components/ui/Field";
import { Icon } from "@/components/ui/glyphs";
import { Popover } from "@/components/ui/Popover";
import { cx } from "@/components/ui/utils";
import type { Project } from "@/lib/types";
import { setProjectStatus, updateProject } from "./actions";
import { KIND_LABEL, KINDS, STATUS_LABEL, STATUSES } from "./project";

/**
 * One property: a quiet label, then its value trigger. Inline on desktop; on phones the row becomes
 * a two-column sheet (label column, value column, 44px rows), so each Prop dissolves into it.
 */
function Prop({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 max-w-full items-center gap-0.5 max-md:contents">
      <span className="shrink-0 text-meta font-medium text-fg-3">{label}</span>
      <span className="flex min-w-0 items-center">{children}</span>
    </span>
  );
}

const TRIGGER = buttonClass({ variant: "value", size: "sm", fluid: true, className: "justify-start" });

/** The value's chevron, at rest, so every property reads as editable: "Priority High ▾" (§5.6). */
const Chevron = () => <Icon icon={ChevronDown} size={12} className="shrink-0 text-fg-3" />;

/** A property's value trigger with its chevron at rest ("Priority High ▾"), opening the shared Combobox list. */
function PropSelect<V>(props: {
  label: string;
  value: V;
  options: ComboboxOption<V>[];
  onChange: (value: V) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  width?: number;
}) {
  return <Combobox chevron {...props} />;
}

/**
 * The workspace properties row (§5.6): Status, Priority, Kind, Goal and Focus, each a ghost trigger
 * that saves on change, so the project is edited without leaving the page. On phones it is an
 * aligned sheet, like PropertyRow and the TaskInspector there.
 */
export function Properties({ project: p, className }: { project: Project; className?: string }) {
  const lookups = useTaskLookups();
  return (
    <div
      className={cx(
        "flex flex-wrap items-center gap-x-4 gap-y-1",
        "max-md:grid max-md:grid-cols-[72px_minmax(0,1fr)] max-md:gap-x-3 max-md:gap-y-0",
        className,
      )}
    >
      <Prop label="Status">
        <PropSelect
          label="Status"
          value={p.status}
          options={STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
          onChange={(status) => setProjectStatus(p, status)}
        />
      </Prop>
      <Prop label="Priority">
        <PropSelect
          label="Priority"
          value={p.priority}
          options={PRIORITY_OPTIONS}
          onChange={(priority) => void updateProject(p, { priority })}
        />
      </Prop>
      <Prop label="Kind">
        <PropSelect
          label="Kind"
          value={p.kind}
          options={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
          onChange={(kind) => void updateProject(p, { kind })}
        />
      </Prop>
      <Prop label="Goal">
        <PropSelect
          label="Goal"
          value={p.goal_id}
          width={280}
          // While empty, "No goal" is the placeholder in --fg-3; once set, it is there to clear it.
          options={p.goal_id == null ? goalOptions(lookups).filter((o) => o.value !== null) : goalOptions(lookups, p.goal_id)}
          placeholder="No goal"
          searchPlaceholder="Find a goal"
          onChange={(goal_id) => void updateProject(p, { goal_id })}
        />
      </Prop>
      <Prop label="Focus">
        <FocusValue project={p} />
      </Prop>
    </div>
  );
}

/** Current focus is free text: the value opens a small popover with one field. */
function FocusValue({ project: p }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const save = () => {
    const next = draft.trim() || null;
    if (next !== p.current_focus) void updateProject(p, { current_focus: next });
    setOpen(false);
  };
  return (
    <Popover
      label="Current focus"
      width={280}
      open={open}
      onOpenChange={(o) => {
        if (o) setDraft(p.current_focus ?? "");
        setOpen(o);
      }}
      trigger={
        <button type="button" data-touch="" aria-label={`Focus: ${p.current_focus ?? "none"}`} className={TRIGGER}>
          {/* "No focus", like the Goal's "No goal": one word pattern for an empty value. */}
          <span className={cx("truncate", !p.current_focus && "text-fg-3")}>{p.current_focus ?? "No focus"}</span>
          <Chevron />
        </button>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Current focus" hint="What this project is about right now.">
          <Input value={draft} placeholder="User retention" onChange={(e) => setDraft(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" type="submit">
            Save focus
          </Button>
        </div>
      </form>
    </Popover>
  );
}
