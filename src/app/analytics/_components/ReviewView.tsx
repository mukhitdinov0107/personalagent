"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CalendarClock, ChartColumn, Target } from "lucide-react";
import { BarList, type BarListItem } from "@/components/charts/BarList";
import { ChartFrame } from "@/components/charts/ChartFrame";
import { ColumnChart } from "@/components/charts/ColumnChart";
import { askAssistant } from "@/components/assistant/store";
import { usePageCommands } from "@/components/shell/CommandPalette";
import { taskActions } from "@/components/task/actions";
import { Button, buttonClass } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/glyphs";
import { HeaderBar, Readout } from "@/components/ui/PageHeader";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { KpiStrip, type Kpi } from "@/components/ui/Stats";
import { cx } from "@/components/ui/utils";
import { areaOf } from "@/lib/area";
import { preload, readCache, useData, useNow } from "@/lib/client";
import { fmtDuration, fmtTime } from "@/lib/format";
import type { Analytics } from "@/lib/analytics";
import type { Project, ScoredTask } from "@/lib/types";
import { Alignment } from "./Alignment";
import { AskMenu, type AskPrompt } from "@/components/assistant/AskMenu";
import { ReviewList } from "./ReviewList";
import { WorthALook } from "./WorthALook";
import { analyticsUrl, estimateSentence, monthDay, parseRange, previousPeriod, RANGES, windows, type Range } from "./review";

type AskItem = AskPrompt & { mode: string };

const RANKED_URL = "/api/tasks/ranked";

const RANGE_OPTIONS = RANGES.map((r) => ({ value: String(r) as `${Range}`, label: `${r} days` }));
/** "Sep 14" for a week's Monday ("YYYY-MM-DD"). */
const weekLabel = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return monthDay(new Date(y, m - 1, d));
};

const assess = (days: number): AskItem => ({
  label: `Assess last ${days} days`,
  message: `Look at my last ${days} days. Am I spending too much time on low-value tasks? What am I neglecting, what should I stop doing, and what's the single highest-leverage change for next week? Be honest and specific.`,
  mode: "chat",
  icon: ChartColumn,
});
const WEEKLY: AskItem = { label: "Weekly review", message: "Run my weekly review.", mode: "weekly", icon: CalendarClock };
const ALIGNMENT: AskItem = {
  label: "Check goal alignment",
  message:
    "Am I spending my time on the things I say matter to me? Compare my goals' priorities with what I completed and logged over the last two weeks. What am I neglecting, and what should I stop doing?",
  mode: "chat",
  icon: Target,
};

/** The range from ?range=, under the page's Suspense boundary. */
export function ReviewWithRange() {
  const search = useSearchParams();
  return <ReviewView range={parseRange(search.get("range"))} />;
}

function focusSentence(focus: Analytics["focus"]): string | null {
  if (!focus.sessions) return null;
  const finished = focus.completedRate === null ? "" : `, and ${focus.completedRate}% ran to the end`;
  return `Focus sessions added up to ${fmtDuration(focus.minutes, "sentence")}${finished}.`;
}

function Output({ a, prev, range }: { a: Analytics; prev: ReturnType<typeof previousPeriod>; range: Range }) {
  const t = a.totals;
  // Added has no delta (§5.12): more or fewer new tasks is neither good nor bad on its own.
  const items: Kpi[] = [
    { label: "Tracked", value: t.minutes, format: (min) => fmtDuration(min), previous: prev?.minutes, deltaStyle: "percent", goodDirection: "up" },
    { label: "Done", value: t.completed, previous: prev?.completed, goodDirection: "up" },
    { label: "Added", value: t.created },
    { label: "Deferred", value: t.deferred, previous: prev?.deferred, goodDirection: "down" },
    { label: "Focus", value: a.focus.sessions, unit: a.focus.sessions === 1 ? "session" : "sessions", previous: prev?.sessions, goodDirection: "up" },
  ];
  const lines = [focusSentence(a.focus), estimateSentence(a.estimateRatio, a.estimateCount)].filter(Boolean);
  return (
    <section aria-labelledby="review-output">
      <SectionHeader id="review-output" title="Output" action={<span className="text-ui text-fg-3">Compared with the previous {range} days</span>} />
      {/* The header names the comparison once, so no cell repeats "vs previous". */}
      <KpiStrip items={items} compareLabel="" />
      {lines.length > 0 && (
        <div className="mt-4 flex max-w-170 flex-col gap-1 text-ui text-fg-2">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
    </section>
  );
}

function WeeksTable({ weeks }: { weeks: Analytics["weeks"] }) {
  return (
    <table className="mt-3 w-full text-ui">
      <caption className="sr-only">Weekly output, last 8 weeks</caption>
      <thead>
        <tr className="h-8 border-b border-line text-meta font-medium text-fg-3">
          <th scope="col" className="text-left font-medium">
            Week of
          </th>
          <th scope="col" className="text-right font-medium">
            Done
          </th>
          <th scope="col" className="text-right font-medium">
            Added
          </th>
          <th scope="col" className="text-right font-medium">
            Deferred
          </th>
          <th scope="col" className="text-right font-medium">
            Tracked
          </th>
        </tr>
      </thead>
      <tbody>
        {weeks.map((w, i) => (
          <tr key={w.week} className="h-9 border-b border-line text-fg-2 tabular">
            <th scope="row" className="text-left font-normal text-fg">
              {weekLabel(w.week)}
              {i === weeks.length - 1 && <span className="text-fg-3"> so far</span>}
            </th>
            <td className="text-right">{w.completed}</td>
            <td className="text-right">{w.created}</td>
            <td className="text-right">{w.deferred}</td>
            <td className="text-right">{fmtDuration(w.minutes)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Charts({ a, range, projects }: { a: Analytics; range: Range; projects: Project[] | null }) {
  const [table, setTable] = useState(false);
  const byHour = a.byHour.map((value, h) => ({ x: String(h).padStart(2, "0"), value }));
  const top = Math.max(0, ...a.byHour);
  const peak = top > 0 ? a.byHour.indexOf(top) : null;
  const items: BarListItem[] = a.byProject.map((p) => {
    const project = projects?.find((x) => x.name === p.name);
    if (project) return { id: `p${project.id}`, label: p.name, value: p.minutes, area: areaOf(project.kind), href: `/projects/${project.id}` };
    if (p.name === "Fitness") return { id: "fitness", label: p.name, value: p.minutes, area: "moss", href: "/fitness" };
    return { id: p.name, label: p.name === "Unassigned" ? "No project" : p.name, value: p.minutes, area: "slate" };
  });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,22rem)] gap-x-12 gap-y-10 @max-4xl:grid-cols-1 max-md:gap-y-8">
      <div className="flex min-w-0 flex-col gap-10 max-md:gap-8">
        <div>
          <ChartFrame
            title="Tasks done each week"
            window="Last 8 weeks"
            size="featured"
            footnote={
              <Button variant="ghost" size="sm" flush="start" aria-expanded={table} onClick={() => setTable((s) => !s)}>
                {table ? "Hide table" : "Show table"}
              </Button>
            }
          >
            {/* One series on one axis; hours per week are in the table and the Tracked figure. */}
            <ColumnChart
              data={a.weeks.map((w) => ({ x: w.week, value: w.completed }))}
              label="Tasks done"
              period="week"
              partial
              goodDirection="up"
            />
          </ChartFrame>
          {table && <WeeksTable weeks={a.weeks} />}
        </div>
        <ChartFrame
          title="When you work"
          window={`Last ${range} days`}
          footnote={peak !== null ? `Most tasks get done around ${fmtTime(peak * 60)}.` : undefined}
          empty={top === 0 ? { message: "No tasks finished in this window." } : null}
        >
          <ColumnChart data={byHour} label="Tasks done" xTitle="Hour" />
        </ChartFrame>
      </div>
      <section aria-labelledby="review-projects" className="min-w-0">
        <SectionHeader id="review-projects" title="Time by project" action={<span className="text-ui text-fg-3">Last {range} days</span>} />
        {/* Durations everywhere on Review go through fmtDuration, never decimal hours (§5.12). */}
        {items.length ? (
          <BarList items={items} label="Time by project" format={(min) => fmtDuration(min)} />
        ) : (
          <EmptyState size="section" title="No time tracked in this window." />
        )}
      </section>
    </div>
  );
}

/** Nothing to mirror yet (§5.12): Review never claims a gap from zero data. */
function NotEnough() {
  const { data: ranked } = useData<ScoredTask[]>(RANKED_URL);
  const top = ranked?.find((t) => t.status === "todo" || t.status === "in_progress");
  return (
    <EmptyState
      icon={ChartColumn}
      title="Not enough activity yet."
      body="Review fills in as you finish tasks, run focus sessions and log time."
      action={
        <>
          <Button disabled={!top} onClick={() => top && void taskActions.startFocus(top)}>
            Start focus
          </Button>
          <Link href="/tasks" data-touch="" className={buttonClass({ variant: "ghost" })}>
            Tasks
          </Link>
        </>
      }
    />
  );
}

function BodySkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-10">
      <div>
        <Skeleton className="mb-3 h-5 w-56" />
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="mb-2 h-9 w-full" />
        ))}
      </div>
      <div>
        <Skeleton className="mb-3 h-5 w-24" />
        <Skeleton className="h-18 w-full" />
      </div>
      <Skeleton className="h-60 w-full" />
    </div>
  );
}

/**
 * `/analytics` Review (§5.12): a weekly mirror. Worth a look, time against what matters, output
 * with deltas against the period before, the weekly and hourly charts, time by project and the
 * stored reviews. The range lives in ?range=; switching dims the old numbers until the new ones land.
 */
export function ReviewView({ range }: { range: Range | null }) {
  const now = useNow(60_000);
  const [from, setFrom] = useState<Range | null>(null);
  const current = useData<Analytics>(range ? analyticsUrl(range) : null);
  const doubled = useData<Analytics>(range ? analyticsUrl(range * 2) : null);
  const { data: projects } = useData<Project[]>("/api/data/projects");
  // Worth a look reads its tasks' facts and actions from the ranked list: fetch it alongside the
  // figures, so those rows don't fill in a beat after the section appears.
  useEffect(() => {
    if (!readCache(RANKED_URL)) void preload(RANKED_URL);
  }, []);

  // While a new range loads, the last one stays on screen at 60%.
  const held = !current.data && from && from !== range ? (readCache<Analytics>(analyticsUrl(from)) ?? null) : null;
  const a = current.data ?? held;
  const stale = !current.data && Boolean(held);
  const prev = current.data ? previousPeriod(current.data, doubled.data) : null;
  const zero = a ? a.totals.minutes === 0 && a.totals.completed === 0 : false;
  // The range the figures on screen belong to: while the old ones are held, so are their labels,
  // and both change together when the new data lands. The Segmented already shows the new pick.
  const shown: Range | null = stale && from ? from : range;
  const win = shown && now ? windows(shown, now) : null;

  const setRange = (value: string) => {
    const next = Number(value) as Range;
    if (!range || next === range) return;
    setFrom(range);
    const params = new URLSearchParams(window.location.search);
    if (next === 30) params.delete("range");
    else params.set("range", String(next));
    const query = params.toString().replace(/(^|&)panel=([a-z]+)%3A/, "$1panel=$2:");
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  };

  const asks = [assess(range ?? 30), WEEKLY, ALIGNMENT];
  usePageCommands(
    asks.map((ask, i) => ({
      id: i === 0 ? "ask:assess" : i === 1 ? "ask:weekly" : "ask:alignment",
      group: "Ask the assistant" as const,
      label: ask.label,
      icon: ask.icon,
      run: () => askAssistant(ask),
    })),
  );

  const segmented = range ? (
    <Segmented label="Range" size="sm" value={String(range) as `${Range}`} options={RANGE_OPTIONS} onChange={setRange} />
  ) : null;

  let body;
  if (!a && current.error) {
    body = <ErrorRow message="Couldn't load Review." detail={current.error} onRetry={() => void current.reload()} />;
  } else if (!a) {
    body = <BodySkeleton />;
  } else {
    body = (
      <div className={cx("flex flex-col gap-10 transition-opacity duration-150 max-md:gap-8", stale && "opacity-60")}>
        {a.patterns.length > 0 && <WorthALook patterns={a.patterns} days={Math.min(shown ?? 30, 14)} />}
        {zero ? (
          <NotEnough />
        ) : (
          <>
            <Alignment a={a} days={shown ?? 30} />
            <Output a={a} prev={prev} range={shown ?? 30} />
            <Charts a={a} range={shown ?? 30} projects={projects} />
          </>
        )}
        <ReviewList reviews={a.reviews} />
      </div>
    );
  }

  return (
    <>
      <HeaderBar
        title="Review"
        readouts={
          win ? (
            <>
              <Readout value={win.current} />
              <span className="shrink-0 whitespace-nowrap text-fg-3 max-xl:hidden">compared with {win.previous}</span>
              {stale && <Spinner size={14} className="text-fg-3" />}
            </>
          ) : undefined
        }
        // On phones the range sits above the body and the asks are in the top bar's ⋯; the bar folds away.
        phoneActions={false}
        actions={
          <>
            {segmented}
            <AskMenu prompts={asks} />
          </>
        }
      />
      <div className="px-8 pt-6 pb-16 max-lg:px-6 max-md:px-4 max-md:pt-4">
        <div className="@container mx-auto w-full max-w-300">
          {segmented && <div className="mb-6 md:hidden">{segmented}</div>}
          {body}
        </div>
      </div>
    </>
  );
}

