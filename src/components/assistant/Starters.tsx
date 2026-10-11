"use client";

import { useId, useMemo } from "react";
import { CircleCheck, Clock, Flag, RotateCw, type LucideIcon } from "lucide-react";
import { Icon } from "@/components/ui/glyphs";
import { EmptyState, Skeleton } from "@/components/ui/States";
import { cx, focusRing, hoverFill } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { daysAway, fmtDuration, fmtTime, pluralize } from "@/lib/format";
import { parseDate } from "@/lib/time";
import { useAssistantOffline, useAssistantStore } from "./store";

/** The snapshot fields the starters read (GET /api/dashboard); a Snapshot satisfies it. */
export type StarterSource = {
  deadlines?: readonly { kind: "task" | "assessment"; id: number; title: string; due: string; context: string | null }[];
  avoided?: readonly { id: number; title: string; reschedule_count: number }[];
  freeWindow?: { start: string; end: string; minutes: number; nextEvent: { title: string } | null } | null;
  next?: { id: number; title: string } | null;
};

/**
 * The fact as three runs, so only the name truncates and the row stays 52px. The quotes stay
 * outside the name: before "You've deferred “", name "Validate startup idea", after "” 4 times".
 */
export type StarterLabel = { before?: string; name?: string; after?: string };

export type Starter = {
  id: string;
  icon: LucideIcon;
  /** The fact: "“PS2” is due in 2 days". */
  label: string;
  /** The same fact in runs for display. */
  parts: StarterLabel;
  /** What to ask about it: "Plan the first session". */
  detail: string;
  /** What lands in the composer, unsent. */
  prompt: string;
};

/** Short free windows aren't worth a starter. */
const MIN_FREE = 10;

/** "Assignment: PS2" from the snapshot reads "PS2" (§6). */
const assessmentTitle = (title: string) => title.replace(/^[^:]+: /, "");

const fact = (parts: StarterLabel) => ({ parts, label: `${parts.before ?? ""}${parts.name ?? ""}${parts.after ?? ""}` });

type Deadline = NonNullable<StarterSource["deadlines"]>[number];

/** "“PS2” is due in 2 days": plan an assessment's first session; get a task started. */
function deadlineStarter(d: Deadline, now: Date): Starter {
  const assessment = d.kind === "assessment";
  const title = assessment ? assessmentTitle(d.title) : d.title;
  const when = daysAway(d.due, now);
  const about = `“${title}”${d.context ? ` (${d.context})` : ""}`;
  return {
    id: `deadline-${d.kind}-${d.id}`,
    icon: Flag,
    ...fact({ before: "“", name: title, after: `” is due ${when}` }),
    detail: assessment ? "Plan the first session" : "Help me start",
    prompt: assessment ? `Plan the first session for ${about}, due ${when}.` : `Help me start ${about}. It's due ${when}.`,
  };
}

/**
 * The contextual starters (§5.11), most pressing first: the next deadline, the most deferred
 * task, the free window and what is up next, then later deadlines to fill any slot left. Each
 * task appears once. Pure, for the kit and tests; callers show the first three or four.
 */
export function buildStarters(src: StarterSource, now: Date): Starter[] {
  const out: Starter[] = [];
  const tasks = new Set<number>();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const upcoming = (src.deadlines ?? []).filter((d) => {
    const due = parseDate(d.due);
    return due !== null && due >= today;
  });

  const deadline = upcoming[0];
  if (deadline) {
    if (deadline.kind === "task") tasks.add(deadline.id);
    out.push(deadlineStarter(deadline, now));
  }

  const deferred = src.avoided?.find((t) => !tasks.has(t.id));
  if (deferred) {
    tasks.add(deferred.id);
    const times = pluralize(deferred.reschedule_count, "time");
    out.push({
      id: `deferred-${deferred.id}`,
      icon: RotateCw,
      ...fact({ before: "You've deferred “", name: deferred.title, after: `” ${times}` }),
      detail: "Make it 10 minutes",
      prompt: `I've deferred “${deferred.title}” ${times}. Make it a 10-minute first step I can start now.`,
    });
  }

  const fw = src.freeWindow;
  const opens = parseDate(fw?.start);
  const closes = parseDate(fw?.end);
  if (fw && opens && closes) {
    const later = opens.getTime() - now.getTime() > 60_000;
    const minutes = Math.round((closes.getTime() - Math.max(now.getTime(), opens.getTime())) / 60_000);
    if (minutes >= MIN_FREE) {
      const span = fmtDuration(minutes, "sentence");
      const end = fmtTime(closes);
      const event = fw.nextEvent?.title;
      const until = event ? `until ${event} at ${end}` : null;
      const from = later ? `${span} free from ${fmtTime(opens)}` : null;
      out.push({
        id: "free",
        icon: Clock,
        ...fact(
          event
            ? { before: from ? `${from}, until ` : `${span} until `, name: event, after: ` at ${end}` }
            : { before: from ?? `Free until ${end}, when your workday ends` },
        ),
        detail: "What should I do?",
        prompt: later
          ? `I have ${span} free from ${fmtTime(opens)}${until ? `, ${until}` : ""}. What should I do with it?`
          : until
            ? `I have ${span} ${until}. What should I do?`
            : `I'm free until ${end}, when my workday ends. What should I do?`,
      });
    }
  }

  const next = src.next;
  if (next && !tasks.has(next.id)) {
    out.push({
      id: `next-${next.id}`,
      icon: CircleCheck,
      ...fact({ before: "“", name: next.title, after: "” is up next" }),
      detail: "Help me start",
      prompt: `Help me start “${next.title}”.`,
    });
  }

  for (const d of upcoming.slice(1)) {
    if (out.length >= 4) break;
    if (d.kind === "task" && tasks.has(d.id)) continue;
    if (d.kind === "task") tasks.add(d.id);
    out.push(deadlineStarter(d, now));
  }
  return out;
}

export type StartersProps = {
  /** panel: three rows under a quiet lead line. page (/ai): up to four under a heading. */
  variant?: "panel" | "page";
  /** Fixed data (kit specimens). Omit to read /api/dashboard. */
  source?: StarterSource;
  /**
   * The page beside the panel already lays out the day the starters come from (Today: the Now
   * task and its deferrals, the fit line, Up next, Coming up), so only the one line shows (law 5).
   */
  dayOnPage?: boolean;
  className?: string;
};

/** The empty thread's one line, when there are no starters to show. */
const ONE_LINE = "Ask for a decision, or say what changed.";

/**
 * The empty thread (§5.11): "Here's what's on your plate", then 52px starter rows built from
 * the day. A click puts the starter's prompt in the composer, unsent, and focuses it. Offline it
 * renders nothing, since the composer already says the assistant isn't connected. Beside Today
 * (dayOnPage) it is the one line: every starter would repeat something the page shows.
 */
export function Starters({ variant = "panel", source, dayOnPage = false, className }: StartersProps) {
  const store = useAssistantStore();
  const offline = useAssistantOffline();
  const headingId = useId();
  const { data, error } = useData<StarterSource>(source || offline || dayOnPage ? null : "/api/dashboard");
  const now = useNow();
  const src = source ?? data;
  const limit = variant === "page" ? 4 : 3;
  const starters = useMemo(() => (src && now ? buildStarters(src, now).slice(0, limit) : null), [src, now, limit]);

  if (offline) return null;
  if (dayOnPage) return <EmptyState size="section" title={ONE_LINE} className={className} />;
  if (!starters?.length) {
    if (!starters && !error) {
      return (
        <div aria-hidden className={cx("flex flex-col gap-0.5", className)}>
          <Skeleton className={variant === "page" ? "mb-3 h-5 w-56" : "mb-2 h-4.5 w-44"} />
          {Array.from({ length: limit }, (_, i) => (
            <div key={i} className="flex h-13 items-center gap-3">
              <Skeleton className="size-4" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3 w-3/5" />
                <Skeleton className="h-2.5 w-2/5" />
              </div>
            </div>
          ))}
        </div>
      );
    }
    // Nothing on the day to start from (or the snapshot failed): the one line is enough.
    return <EmptyState size="section" title={ONE_LINE} className={className} />;
  }

  const Heading = variant === "page" ? "h2" : "h3";
  return (
    <section aria-labelledby={headingId} className={className}>
      <Heading id={headingId} className={variant === "page" ? "mb-3 text-heading text-fg" : "mb-2 text-ui text-fg-3"}>
        {"Here's what's on your plate"}
      </Heading>
      <ul className="flex flex-col gap-0.5">
        {starters.map((s) => (
          <li key={s.id} className="-mx-3 flex flex-col">
            <button
              type="button"
              // The runs are flex items, which would put stray spaces in the computed name.
              aria-label={`${s.label}. ${s.detail}`}
              onClick={() => store.placeDraft(s.prompt)}
              className={cx(
                "flex min-h-13 flex-col justify-center rounded-md px-3 py-2 text-left",
                "transition-colors duration-150 hover:duration-0",
                hoverFill,
                focusRing,
              )}
            >
              <span className="flex items-start gap-3">
                <Icon icon={s.icon} className="mt-px text-fg-3" />
                <span className="min-w-0 flex-1">
                  <StarterText parts={s.parts} />
                  <span className="block truncate text-meta text-fg-3">{s.detail}</span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One starter's text as runs: the name truncates, the words around it never do. A quoted name keeps
 * both quotes inside the truncating run ("“co…"), and the words after it start one 4px space later,
 * so a cut name never leaves a gap before a stray closing quote.
 */
function StarterText({ parts }: { parts: StarterLabel }) {
  const quoted = Boolean(parts.name && parts.before?.endsWith("“") && parts.after?.startsWith("”"));
  const before = quoted ? parts.before!.slice(0, -1) : parts.before;
  const name = quoted ? `“${parts.name}”` : parts.name;
  const after = (quoted ? parts.after!.slice(1) : parts.after)?.trimStart();
  return (
    <span className="flex text-ui text-fg">
      {before && <span className="shrink-0 whitespace-pre">{before}</span>}
      {name && <span className="min-w-0 truncate">{name}</span>}
      {after && <span className={cx("shrink-0 whitespace-pre", name && "ml-1")}>{after}</span>}
    </span>
  );
}
