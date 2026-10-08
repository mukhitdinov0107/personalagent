"use client";

import { useId, useState } from "react";
import { ChevronRight, SlidersHorizontal } from "lucide-react";
import { IconButton } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Popover } from "@/components/ui/Popover";
import { Segmented } from "@/components/ui/Segmented";
import { Switch } from "@/components/ui/Switch";
import { cx, focusRing } from "@/components/ui/utils";
import type { Display, Ordering } from "./useDisplay";

/*
 * Display (§5.2), 300px: the order within groups, whether blocked and cancelled tasks show, and
 * the "How ranking works" explainer that used to sit under the title.
 */

const ORDERINGS: { value: Ordering; label: string }[] = [
  { value: "rank", label: "Rank" },
  { value: "deadline", label: "Deadline" },
  { value: "created", label: "Created" },
];

const HEADING = "text-meta font-medium text-fg-2";

export function DisplayPopover({ display, onChange }: { display: Display; onChange: (patch: Partial<Display>) => void }) {
  const id = useId();
  const [explained, setExplained] = useState(false);
  return (
    <Popover
      label="Display options"
      width={300}
      placement="bottom-end"
      trigger={<IconButton icon={SlidersHorizontal} label="Display" />}
    >
      <div className="flex flex-col gap-4">
        <section aria-labelledby={`${id}-order`} className="flex flex-col gap-1.5">
          <h3 id={`${id}-order`} className={HEADING}>
            Ordering
          </h3>
          <Segmented label="Ordering" className="w-full" value={display.order} onChange={(order) => onChange({ order })} options={ORDERINGS} />
        </section>
        <div className="flex flex-col">
          <div className="flex h-8 items-center justify-between gap-3 max-md:h-11">
            <span id={`${id}-blocked`} className="text-ui text-fg-2">
              Show blocked
            </span>
            <Switch
              aria-labelledby={`${id}-blocked`}
              checked={display.showBlocked}
              onChange={(showBlocked) => onChange({ showBlocked })}
            />
          </div>
          <div className="flex h-8 items-center justify-between gap-3 max-md:h-11">
            <span id={`${id}-cancelled`} className="text-ui text-fg-2">
              Show cancelled
              <span className="text-fg-3"> in the Logbook</span>
            </span>
            <Switch
              aria-labelledby={`${id}-cancelled`}
              checked={display.showCancelled}
              onChange={(showCancelled) => onChange({ showCancelled })}
            />
          </div>
        </div>
        <div className="border-t border-line pt-3">
          <button
            type="button"
            aria-expanded={explained}
            aria-controls={`${id}-how`}
            onClick={() => setExplained((o) => !o)}
            className={cx("-mx-1 flex items-center gap-1 rounded-sm px-1 text-ui text-fg-2 hover:text-fg max-md:h-11", focusRing)}
          >
            <Icon icon={ChevronRight} size={12} className={cx("text-fg-3 transition-[rotate] duration-150", explained && "rotate-90")} />
            How ranking works
          </button>
          {explained && (
            <p id={`${id}-how`} className="mt-1.5 text-ui text-fg-3">
              Tasks are ranked by urgency, importance, goal alignment, grade weight, what each one unblocks, and your energy
              and free time right now, not by deadline alone. Set free time and energy from the ranking line.
            </p>
          )}
        </div>
      </div>
    </Popover>
  );
}
