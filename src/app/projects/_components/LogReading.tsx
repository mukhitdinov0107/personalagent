"use client";

import { useState, type ReactElement, type Ref } from "react";
import { Button } from "@/components/ui/Button";
import { Combobox } from "@/components/ui/Combobox";
import { DateInput } from "@/components/ui/DateInput";
import { Field, Input } from "@/components/ui/Field";
import { Popover } from "@/components/ui/Popover";
import { COMMON_METRICS, metricLabel } from "./project";
import { logReading, todayIso } from "./workspace";

const OTHER = "\u0000other";

/**
 * Log reading (§5.6): a 300px popover with the metric (existing names first, then common ones, or a
 * new name), the value, the day (today by default; backfill allowed) and a note.
 */
export function LogReading({
  projectId,
  names,
  latest,
  trigger,
  defaultName,
  open: controlled,
  onOpenChange,
}: {
  projectId: number;
  /** Metrics this project already tracks, most used first. */
  names: string[];
  /** Each tracked metric's latest value: the Value field's placeholder for that metric. */
  latest?: Record<string, number>;
  trigger: ReactElement<{ ref?: Ref<HTMLElement> }>;
  defaultName?: string | null;
  /** Open it from elsewhere: the palette's and the phone ⋯'s Log reading. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [uncontrolled, setUncontrolled] = useState(false);
  const open = controlled ?? uncontrolled;
  const setOpen = (next: boolean) => {
    setUncontrolled(next);
    onOpenChange?.(next);
  };
  return (
    <Popover label="Log reading" width={300} placement="bottom-end" open={open} onOpenChange={setOpen} trigger={trigger}>
      {open && (
        <ReadingForm
          projectId={projectId}
          names={names}
          latest={latest ?? {}}
          defaultName={defaultName ?? null}
          onDone={() => setOpen(false)}
        />
      )}
    </Popover>
  );
}

/** The popover's form; exported for its tests. */
export function ReadingForm({
  projectId,
  names,
  latest,
  defaultName,
  onDone,
}: {
  projectId: number;
  names: string[];
  latest: Record<string, number>;
  defaultName: string | null;
  onDone: () => void;
}) {
  const options = [...new Set([...names, ...COMMON_METRICS])];
  const [name, setName] = useState<string>(defaultName ?? names[0] ?? "users");
  const [custom, setCustom] = useState("");
  const [value, setValue] = useState("");
  const [date, setDate] = useState<string | null>(todayIso());
  const [note, setNote] = useState("");
  const [error, setError] = useState<{ name?: string; value?: string }>({});

  const save = () => {
    const metric = name === OTHER ? custom.trim() : name;
    const n = Number(value.replace(/[$,%\s]/g, ""));
    const errors = {
      name: metric ? undefined : "Name the metric.",
      value: value.trim() !== "" && Number.isFinite(n) ? undefined : "Enter a number.",
    };
    if (errors.name || errors.value) return setError(errors);
    logReading(projectId, { name: metric, value: n, date: date ?? todayIso(), note: note.trim() || null });
    onDone();
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <Field label="Metric" error={name === OTHER ? error.name : undefined}>
        <Combobox
          variant="field"
          label="Metric"
          value={name}
          width={260}
          options={[...options.map((n) => ({ value: n, label: metricLabel(n) })), { value: OTHER, label: "New metric…" }]}
          onChange={setName}
        />
        {name === OTHER && (
          <Input
            autoFocus
            className="mt-1.5"
            placeholder="Weekly active users"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
        )}
      </Field>
      <Field label="Value" error={error.value}>
        <Input
          autoFocus
          inputMode="decimal"
          autoComplete="off"
          // The last reading, as a guide: an entered-looking "0" would read as a value.
          placeholder={name in latest ? String(latest[name]) : undefined}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
      {/* Full width, as on a phone: a backfill from another year ("Wed, May 28, 2025", 127px at
          text-body, plus the field's padding and calendar button, 173px) was clipped beside the
          value in the 300px popover. */}
      <Field label="Date">
        <DateInput value={date} onChange={setDate} />
      </Field>
      <Field label="Note">
        <Input placeholder="What changed" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" type="submit">
          Save reading
        </Button>
      </div>
    </form>
  );
}

