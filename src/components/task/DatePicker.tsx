"use client";

import { Button } from "@/components/ui/Button";
import { DateInput, MiniMonth } from "@/components/ui/DateInput";
import { Dialog } from "@/components/ui/Dialog";
import { Popover, type PopoverProps } from "@/components/ui/Popover";
import { Slot } from "@/components/ui/utils";
import type { Anchor, Placement } from "@/lib/ui/position";
import { usePhone } from "@/lib/usePhone";

// One way to pick a day for a task: type it ("fri", "oct 19"), take a quick pick, or click the month.
// Used by the Inspector's Do on and Deadline rows, the composer and the row's S and Set deadline….

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromToday = (n: number) => {
  const d = new Date();
  return isoDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};
const nextMonday = () => {
  const d = new Date();
  return fromToday((8 - d.getDay()) % 7 || 7);
};

/** Keeps a deadline's time ("T23:59") when only its day changes. */
export function withTime(day: string | null, previous: string | null): string | null {
  if (!day) return null;
  return previous && previous.length > 10 && previous[10] === "T" ? day + previous.slice(10) : day;
}

export type DatePanelProps = {
  /** YYYY-MM-DD (a stored datetime is read by its day). */
  value: string | null;
  onChange: (value: string | null) => void;
  /** Names the text field ("Do on", "Deadline"). */
  label: string;
  /**
   * In a phone sheet: the month fills the width (44px days on a 44px pitch or more) and takes
   * focus, so the text field never raises the keyboard unasked.
   */
  fill?: boolean;
};

/** A day field, quick picks and a month, for the inside of a popover (228px wide) or a phone sheet. */
export function DatePanel({ value, onChange, label, fill = false }: DatePanelProps) {
  const day = value ? value.slice(0, 10) : null;
  const pick = (next: string | null) => {
    if (next !== day) onChange(next);
  };
  return (
    <div className="flex flex-col gap-2">
      <DateInput value={day} onChange={pick} aria-label={label} placeholder="Type a date" />
      <div className="flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" onClick={() => pick(fromToday(0))}>
          Today
        </Button>
        <Button variant="ghost" size="sm" onClick={() => pick(fromToday(1))}>
          Tomorrow
        </Button>
        <Button variant="ghost" size="sm" onClick={() => pick(nextMonday())}>
          Next week
        </Button>
        {day && (
          <Button variant="ghost" size="sm" onClick={() => pick(null)}>
            No date
          </Button>
        )}
      </div>
      <MiniMonth value={day} onChange={pick} fill={fill} autoFocus={fill} className={fill ? undefined : "max-md:mx-auto"} />
    </div>
  );
}

export type DatePopoverProps = DatePanelProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A trigger that toggles it, or an anchor (a row, a ⋯ button) when it opens from elsewhere. */
  trigger?: PopoverProps["trigger"];
  anchor?: Anchor;
  placement?: Placement;
};

/**
 * The DatePanel in a 228px popover; picking closes it. In the phone layout it is a bottom sheet
 * titled by `label` instead, with the month across the sheet's width (a 228px popover squeezes
 * 44px days onto a 29px pitch and, once a field raises the keyboard, loses most of the month).
 */
export function DatePopover({ open, onOpenChange, trigger, anchor, placement, value, onChange, label }: DatePopoverProps) {
  const phone = usePhone();
  if (phone)
    return (
      <>
        {trigger && (
          <Slot extra={{ "aria-haspopup": "dialog", "aria-expanded": open, onClick: () => onOpenChange(!open) }}>{trigger}</Slot>
        )}
        <Dialog open={open} onClose={() => onOpenChange(false)} title={label}>
          {/* The sheet opens on the month (MiniMonth autoFocus), never on the text field. */}
          <div data-autofocus tabIndex={-1} className="outline-none">
            <DatePanel
              value={value}
              label={label}
              fill
              onChange={(next) => {
                onOpenChange(false);
                onChange(next);
              }}
            />
          </div>
        </Dialog>
      </>
    );
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger}
      anchor={anchor}
      placement={placement}
      width={228}
      label={label}
    >
      <DatePanel
        value={value}
        label={label}
        onChange={(next) => {
          onOpenChange(false);
          onChange(next);
        }}
      />
    </Popover>
  );
}
