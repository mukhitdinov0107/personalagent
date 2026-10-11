"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Clapperboard, Flag } from "lucide-react";
import { openPanel } from "@/components/shell/Inspector";
import { Icon, KindGlyph, stageLabel, type ContentStage } from "@/components/ui/glyphs";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState } from "@/components/ui/States";
import { cx, hoverFill } from "@/components/ui/utils";
import type { Snapshot } from "@/lib/snapshot";
import { dayFrom, dayOf, daysFromToday, shortDay } from "./days";

/*
 * Coming up (§5.1 rail): hard dates in the next 14 days, deduplicated against Up next, the spine
 * and the Now block. A 52px date column toned by urgency, a kind glyph, the title, the weight on the right, and
 * one quiet line: the course and the average still needed, or a video's stage when it is behind.
 */

export type ComingRowData = {
  key: string;
  /** Set on a video's row, so Worth a look doesn't repeat it. */
  contentId?: number;
  /** Set on the assessment row that carries its course's "need 75.4% average", so Worth a look doesn't repeat it. */
  needCourseId?: number;
  day: string;
  title: string;
  glyph: ReactNode;
  weight: number | null;
  line2: ReactNode;
  open: { href: string } | { run: () => void };
};

const KINDS = ["exam", "quiz", "assignment", "project", "presentation"] as const;
const PREFIX = /^(Exam|Quiz|Assignment|Project|Presentation|Lab|Test|Midterm|Final):\s*/i;

const PLATFORMS: Record<string, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  x: "X",
  linkedin: "LinkedIn",
  blog: "Blog",
};
const platformName = (p: string | null) => (p ? (PLATFORMS[p.toLowerCase()] ?? p.charAt(0).toUpperCase() + p.slice(1)) : "Content");
const BEHIND = new Set(["idea", "scripting", "filming", "editing"]);

const percent = (n: number) => `${Math.round(n * 10) / 10}%`;

/** Every mark in the glyph column is a 10px mark in fg-2, like KindGlyph. */
const Glyph = ({ children }: { children: ReactNode }) => (
  <span aria-hidden className="flex size-3 shrink-0 items-center justify-center text-fg-2">
    {children}
  </span>
);

/**
 * The Coming up rows for a snapshot, soonest first, without the tasks shown elsewhere on the page
 * (Up next, the spine, the Now block): at most `cap` (6 on desktop, 5 on a phone). A task linked to
 * an assessment in range gives way to the assessment's row, which carries the weight, the course
 * and the average still needed: one deadline, one row. `leadId` is the assessment the Now block
 * leads with (its item variant), which is its row there.
 */
export function comingUpRows(s: Snapshot, shownTaskIds: ReadonlySet<number>, now: Date, cap: number, leadId: number | null = null): ComingRowData[] {
  const today = dayFrom(now, 0);
  const horizon = dayFrom(now, 14);
  const inRange = (day: string | null): day is string => !!day && day >= today && day <= horizon;
  const grades = new Map(s.grades.map((g) => [g.course.code ?? g.course.name, g]));
  const needShown = new Set<string>();
  const rows: ComingRowData[] = [];
  const assessmentsInRange = new Set(s.deadlines.filter((d) => d.kind === "assessment" && inRange(dayOf(d.due))).map((d) => d.id));

  for (const d of s.deadlines) {
    const day = dayOf(d.due);
    if (!inRange(day)) continue;
    if (d.kind === "task") {
      if (shownTaskIds.has(d.id)) continue;
      if (d.assessment_id != null && assessmentsInRange.has(d.assessment_id)) continue;
      rows.push({
        key: `t${d.id}`,
        day,
        title: d.title,
        glyph: (
          <Glyph>
            <Icon icon={Flag} size={10} />
          </Glyph>
        ),
        weight: null,
        line2: d.context,
        open: { run: () => openPanel("task", d.id) },
      });
      continue;
    }
    if (d.id === leadId) continue;
    const kind = PREFIX.exec(d.title)?.[1]?.toLowerCase() ?? "assignment";
    const course = d.context;
    const grade = course ? grades.get(course) : undefined;
    // "need 80.2% average" once per course, on its soonest assessment.
    const need =
      grade && course && !needShown.has(course) && grade.remainingWeight > 0 && grade.neededForTarget != null
        ? grade.neededForTarget
        : null;
    if (need != null && course) needShown.add(course);
    const behind = need != null && grade?.current != null && need > grade.current;
    rows.push({
      key: `a${d.id}`,
      needCourseId: need != null ? grade?.course.id : undefined,
      day,
      title: d.title.replace(PREFIX, ""),
      glyph: (
        <Glyph>
          <KindGlyph kind={(KINDS as readonly string[]).includes(kind) ? kind : "assignment"} />
        </Glyph>
      ),
      weight: d.weight ?? null,
      line2: (
        <>
          <span className="truncate">{course ?? "No course"}</span>
          {need != null && <span className={cx("shrink-0 tabular", behind && "text-warn")}>need {percent(need)} average</span>}
        </>
      ),
      open: { href: grade ? `/university?panel=course:${grade.course.id}` : "/university" },
    });
  }

  for (const c of s.content.upcoming) {
    const day = dayOf(c.publish_date);
    if (!inRange(day)) continue;
    rows.push({
      key: `c${c.id}`,
      contentId: c.id,
      day,
      title: c.title,
      glyph: (
        <Glyph>
          <Icon icon={Clapperboard} size={10} />
        </Glyph>
      ),
      weight: null,
      line2: (
        <>
          <span className="truncate">{platformName(c.platform)}</span>
          {BEHIND.has(c.status) && <span className="shrink-0">still in {stageLabel[c.status as ContentStage]}</span>}
        </>
      ),
      open: { href: `/content?panel=content:${c.id}` },
    });
  }

  return rows.sort((a, b) => a.day.localeCompare(b.day)).slice(0, cap);
}

export type ComingUpProps = {
  /** From comingUpRows. */
  rows: readonly ComingRowData[];
  now: Date;
  className?: string;
};

/** The rail's hard dates. */
export function ComingUp({ rows, now, className }: ComingUpProps) {
  return (
    <section aria-labelledby="coming-up-title" className={className}>
      <SectionHeader id="coming-up-title" title="Coming up" link={{ label: "Calendar", href: "/calendar" }} />
      {rows.length === 0 ? (
        <EmptyState size="section" title="Nothing in the next two weeks." />
      ) : (
        <ul className="flex flex-col gap-0.5">
          {rows.map((row) => (
            <li key={row.key}>
              <ComingRow row={row} now={now} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ComingRow({ row, now }: { row: ComingRowData; now: Date }) {
  const days = daysFromToday(row.day, now);
  const tone = days <= 0 ? "text-bad" : days <= 2 ? "text-warn" : "text-fg-2";
  const body = (
    <>
      <span className={cx("text-ui tabular", tone)}>{shortDay(row.day)}</span>
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-2">
          {row.glyph}
          <span className="truncate text-body text-fg">{row.title}</span>
        </span>
        {row.line2 && <span className="mt-0.5 flex min-w-0 gap-3 pl-5 text-meta text-fg-3">{row.line2}</span>}
      </span>
      <span className={cx("text-right text-ui tabular", row.weight != null && row.weight >= 20 ? "font-semibold text-fg" : "text-fg-2")}>
        {row.weight != null ? `${row.weight}%` : ""}
      </span>
    </>
  );
  const className = cx(
    "-mx-2 grid w-[calc(100%+16px)] grid-cols-[52px_minmax(0,1fr)_auto] items-start gap-x-2 rounded-md px-2 py-1.5 text-left",
    "transition-colors duration-150 hover:duration-0 focus-ring-inset max-md:py-2.5",
    hoverFill,
  );
  return "href" in row.open ? (
    <Link href={row.open.href} className={className}>
      {body}
    </Link>
  ) : (
    <button type="button" onClick={row.open.run} className={className}>
      {body}
    </button>
  );
}

