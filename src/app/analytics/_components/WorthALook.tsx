"use client";

import { useRouter } from "next/navigation";
import { signalActions } from "@/components/assistant/signalActions";
import { SignalRow } from "@/components/assistant/SignalRow";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { useData, useNow } from "@/lib/client";
import { fmtDuration, monthDay } from "@/lib/format";
import type { Signal } from "@/lib/patterns";
import type { ScoredTask } from "@/lib/types";

/**
 * A task signal's facts, from the task itself (§6 rule 4: state facts and stop): "2 h estimate,
 * added Sep 29." The title already says how often it was deferred, or that it hasn't started.
 */
function taskFacts(p: Signal, task: ScoredTask | undefined, now: Date): string | undefined {
  if (!task) return undefined;
  const parts = [
    task.estimate_min
      ? `${fmtDuration(task.estimate_min, "sentence")} estimate`
      : task.difficulty
        ? `difficulty ${task.difficulty}`
        : null,
    `added ${monthDay(task.created_at, now)}`,
    p.kind === "rescheduling" && task.started_at ? `started ${monthDay(task.started_at, now)}` : null,
  ].filter(Boolean);
  const text = parts.join(", ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/**
 * Worth a look (§5.12, §4.19): the same SignalRows as Today, with the same actions, from
 * signalActions, so a signal does the same thing here as on Today and in the Inbox: a deferred
 * task is Start 10 min and Open, an untouched one Open and Break it down. A task's row states its
 * facts; a pattern across tasks carries the same next step Today shows.
 */
export function WorthALook({ patterns, days }: { patterns: Signal[]; days: number }) {
  const router = useRouter();
  const now = useNow(60_000);
  const linked = patterns.some((p) => p.task_id);
  const { data: ranked } = useData<ScoredTask[]>(linked ? "/api/tasks/ranked" : null);
  if (!patterns.length) return null;
  const taskOf = (p: Signal) => (p.task_id ? ranked?.find((t) => t.id === p.task_id) : undefined);

  return (
    <section aria-labelledby="review-signals">
      <SectionHeader
        id="review-signals"
        title="Worth a look"
        action={<span className="text-ui text-fg-3">Last {days} days</span>}
      />
      <div className="-mx-3 flex flex-col gap-0.5">
        {patterns.map((p, i) => (
          <SignalRow
            key={`${p.kind}-${p.task_id ?? i}`}
            kind={p.kind}
            title={p.title}
            detail={p.task_id ? (now ? taskFacts(p, taskOf(p), now) : undefined) : p.nudge}
            actions={signalActions(p.kind, {
              go: (href) => router.push(href),
              surface: "review",
              title: p.title,
              task: taskOf(p) ?? null,
              taskId: p.task_id ?? null,
            })}
          />
        ))}
      </div>
    </section>
  );
}
