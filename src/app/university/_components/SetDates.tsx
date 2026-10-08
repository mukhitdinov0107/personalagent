"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Dialog } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { quoted } from "@/components/ui/utils";
import type { Assessment, Course } from "@/lib/types";
import { courseLabel, setDueDate } from "./data";

/*
 * Set dates… (docs/DESIGN.md §5.4, the Date TBA group): steps through every undated item, one
 * dialog per item ("Set date for “Final exam”", "1 of 3"). Save date moves on to the next; Skip
 * leaves one undated. The due time is the end of the day; a row's own edit dialog sets a time.
 */

export function SetDatesDialog({ items, courses, onClose }: { items: readonly Assessment[]; courses: readonly Course[]; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [day, setDay] = useState<string | null>(null);
  const a = items[index];
  if (!a) return null;
  const last = index === items.length - 1;
  const course = courses.find((c) => c.id === a.course_id);
  const next = () => {
    setDay(null);
    if (last) onClose();
    else setIndex(index + 1);
  };

  return (
    <Dialog
      key={a.id}
      open
      onClose={onClose}
      title={`Set date for ${quoted(a.title)}`}
      submitLabel="Save date"
      submitDisabled={!day}
      dirty={Boolean(day)}
      onSubmit={() => {
        if (!day) return;
        void setDueDate(a, day);
        next();
      }}
      footerStart={
        <span className="flex items-center gap-3">
          <span className="text-ui text-fg-3 tabular">
            {index + 1} of {items.length}
          </span>
          {!last && (
            <Button variant="ghost" onClick={next}>
              Skip
            </Button>
          )}
        </span>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-ui text-fg-2">
          {[course ? courseLabel(course) : "No course", a.weight ? `${a.weight}% of the grade` : null].filter(Boolean).join(", ")}
        </p>
        <Field label="Due" hint="Type a day like “dec 14” or pick one. It counts as due by the end of that day.">
          <DateInput value={day} onChange={setDay} />
        </Field>
      </div>
    </Dialog>
  );
}

