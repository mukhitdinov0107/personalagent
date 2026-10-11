"use client";

import { Info } from "lucide-react";
import { IconButton } from "@/components/ui/Button";
import { Popover } from "@/components/ui/Popover";
import { cx } from "@/components/ui/utils";
import { fmtDuration, pluralize } from "@/lib/format";
import type { LearningData } from "./learning";

/*
 * Building against consuming over the last 14 days (§5.8): one 8px ratio bar, building in --fg-2
 * and consuming in --line-strong, then a verdict sentence when there is one (the warning is --warn
 * text, never a box). Focus on a build task is building (lib/patterns learningBalance); consuming
 * is time logged on learning projects without a task, plus finished resources.
 */

const minutes = (n: number) => fmtDuration(n, "sentence");

export function Balance({ balance: b, className }: { balance: LearningData["balance"]; className?: string }) {
  const total = b.building + b.consuming;
  const share = total ? (b.building / total) * 100 : 0;
  const quiet = total === 0 && b.tasks_done === 0 && b.resources_done === 0;
  // Pure consumption: courses, reading or finished resources, and no time on anything built.
  const passive = b.building === 0 && b.tasks_done === 0 && (b.consuming >= 120 || b.resources_done >= 2);
  const consumed = [b.consuming ? `${minutes(b.consuming)} of learning` : "", b.resources_done ? `${pluralize(b.resources_done, "resource")} finished` : ""]
    .filter(Boolean)
    .join(" and ");

  // A sentence only when it says something the two readouts don't: nothing at all, or learning
  // with nothing built. Otherwise "Building 5 h, 4 tasks" already is the verdict.
  const verdict = quiet
    ? "No learning activity in the last 14 days."
    : passive
      ? `${consumed}, nothing built. Build something small with it next session.`
      : null;

  return (
    <section aria-labelledby="balance-title" className={className}>
      <div className="mb-3 flex h-6 items-center gap-1">
        <h2 id="balance-title" className="text-heading text-fg">
          Last 14 days
        </h2>
        <Popover
          label="How this is counted"
          width={300}
          placement="bottom-start"
          trigger={<IconButton icon={Info} size="sm" label="How this is counted" />}
        >
          <p className="text-ui text-fg-2">
            Building counts time on tasks in learning projects: focus sessions, time you reported, and a finished task&apos;s
            estimate when no time was tracked. Consuming counts time logged on learning projects without a task, and the
            resources you finished.
          </p>
        </Popover>
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 max-md:grid-cols-1">
        <p className="text-ui text-fg-3">
          <span className="text-fg-2">Building</span> <span className="font-medium text-fg tabular">{minutes(b.building)}</span>,{" "}
          <span className="tabular">{pluralize(b.tasks_done, "task")}</span>
        </p>
        <div
          role="img"
          aria-label={total ? `${Math.round(share)}% of the time went to building` : "No time logged"}
          className="flex h-2 overflow-hidden rounded-xs bg-line-strong"
        >
          <span className="h-full bg-fg-2" style={{ width: `${share}%` }} />
        </div>
        <p className="text-right text-ui text-fg-3 max-md:text-left">
          <span className="text-fg-2">Consuming</span> <span className="font-medium text-fg tabular">{minutes(b.consuming)}</span>,{" "}
          <span className="tabular">{pluralize(b.resources_done, "resource")}</span>
        </p>
      </div>
      {verdict && <p className={cx("mt-2 text-ui", passive ? "text-warn" : "text-fg-2")}>{verdict}</p>}
    </section>
  );
}
