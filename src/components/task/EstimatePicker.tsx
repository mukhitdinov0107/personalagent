"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { FieldError, Input } from "@/components/ui/Field";
import { Popover, type PopoverProps } from "@/components/ui/Popover";
import { fmtDuration } from "@/lib/format";
import { readDuration } from "@/lib/parse";
import type { Anchor } from "@/lib/ui/position";
import { ESTIMATE_PRESETS } from "./options";

/** "35", "35m", "1h30", "2h" to minutes (1–600, §4.2); null when it isn't a duration. */
export function readMinutes(text: string): number | null {
  const t = text.trim();
  const min = /^\d{1,3}$/.test(t) ? Number(t) : readDuration(t);
  return min && min >= 1 ? Math.min(600, min) : null;
}

/** Type minutes ("35", "1h30") or take a preset. For the inside of a popover. */
export function EstimatePanel({ value, onChange }: { value: number | null; onChange: (min: number | null) => void }) {
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const commit = () => {
    if (!draft.trim()) return;
    const min = readMinutes(draft);
    if (min === null) return setInvalid(true);
    onChange(min);
  };
  return (
    <div className="flex flex-col gap-2">
      <Input
        aria-label="Estimate"
        inputMode="text"
        placeholder={value ? fmtDuration(value) : "Minutes, or 1h30"}
        value={draft}
        aria-invalid={invalid || undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setInvalid(false);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          commit();
        }}
        className="tabular"
      />
      {invalid && <FieldError>Try “35” or “1h30”</FieldError>}
      <div className="grid grid-cols-4 gap-1">
        {ESTIMATE_PRESETS.map((min) => (
          <Button
            key={min}
            variant={min === value ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={min === value}
            onClick={() => onChange(min)}
            className="tabular"
          >
            {fmtDuration(min)}
          </Button>
        ))}
        {value !== null && (
          <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
            None
          </Button>
        )}
      </div>
    </div>
  );
}

/** The EstimatePanel in a 236px popover; picking closes it. */
export function EstimatePopover({
  open,
  onOpenChange,
  trigger,
  anchor,
  value,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger?: PopoverProps["trigger"];
  anchor?: Anchor;
  value: number | null;
  onChange: (min: number | null) => void;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange} trigger={trigger} anchor={anchor} width={236} label="Estimate">
      <EstimatePanel
        value={value}
        onChange={(min) => {
          onOpenChange(false);
          if (min !== value) onChange(min);
        }}
      />
    </Popover>
  );
}
