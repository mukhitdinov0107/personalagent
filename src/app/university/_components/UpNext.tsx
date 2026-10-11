"use client";

import { useState } from "react";
import { Check, Ellipsis, ListChecks, MessageSquare, PenLine } from "lucide-react";
import { AskButton } from "@/components/assistant/AskButton";
import { askAssistant, OFFLINE_REASON, useAssistantOffline } from "@/components/assistant/store";
import { openPanel } from "@/components/shell/Inspector";
import { Button, IconButton } from "@/components/ui/Button";
import { Menu, MenuItem, MenuLabel } from "@/components/ui/Menu";
import { GroupHeader, SectionHeader } from "@/components/ui/SectionHeader";
import { cx, focusRing, quoted } from "@/components/ui/utils";
import { daysAway, formatDay } from "@/lib/format";
import type { Assessment, Course, Task } from "@/lib/types";
import { assignCourse, courseLabel, diffDays, dueDay, dueWindowText, groupUpNext, kindLabel, markDone, saveGrade, studyPlanAsk, upNextAction } from "./data";
import { useGradeCell } from "./GradeCell";
import { SetDatesDialog } from "./SetDates";

/*
 * Up next (docs/DESIGN.md §5.4): every graded item still to come, grouped Past due, This week,
 * Next week, Later (three rows until Show all) and Date TBA, then Waiting for a grade. Fixed
 * columns: date, how far, course, title with topics, kind, weight, prep and one reserved action:
 * Study plan for an exam or quiz of 5% or more and anything of 10% or more, Open plan once it has
 * one (no assistant call), Assign course for an item whose course is gone (unless its syllabus
 * waits under Unassigned, whose one Re-link moves them all). Past due asks whether it was done
 * (Done moves it to Waiting for a grade), and Waiting for a grade takes the mark in place. A date
 * the syllabus only gave as a range reads "Oct 19–23, not confirmed" under the title. A row opens
 * its edit dialog. Trailing actions sit flush right.
 */

const OPEN = new Set(["todo", "in_progress"]);
const LATER_ROWS = 3;
/** Groups that fold to three rows until Show all: the long tail, and the asks that can pile up. */
const FOLDED = new Set(["overdue", "later", "waiting"]);
type Mode = "upcoming" | "past" | "waiting";
// The list is a container: as it narrows (the Inspector pushed beside it, a tablet), Kind, then
// Relative (its tone moves to the date), then Prep give their width to the title.
const COLS = cx(
  "grid-cols-[72px_72px_80px_minmax(0,1fr)_88px_48px_96px_96px]",
  "@max-[900px]:grid-cols-[72px_72px_80px_minmax(0,1fr)_48px_96px_96px]",
  "@max-[760px]:grid-cols-[72px_80px_minmax(0,1fr)_48px_96px_96px]",
  "@max-[660px]:grid-cols-[72px_80px_minmax(0,1fr)_48px_96px]",
);

export type UpNextProps = {
  assessments: readonly Assessment[];
  courses: readonly Course[];
  tasks: readonly Task[];
  now: Date;
  onEdit: (a: Assessment) => void;
  /** Items whose removed course's syllabus is listed under Unassigned: its Re-link moves them. */
  relinkable?: ReadonlySet<number>;
};

export function UpNext({ assessments, courses, tasks, now, onEdit, relinkable }: UpNextProps) {
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [dating, setDating] = useState<readonly Assessment[] | null>(null);
  const course = (a: Assessment) => courses.find((c) => c.id === a.course_id) ?? null;
  const label = (a: Assessment) => {
    const c = course(a);
    return c ? courseLabel(c) : "No course";
  };
  const grouped = groupUpNext(assessments, now);
  const groups = grouped.waiting.length ? [...grouped.groups, { key: "waiting", title: "Waiting for a grade", items: grouped.waiting }] : grouped.groups;
  // Date TBA reads as runs by course: each course is named once, before its first item.
  const undated = [...grouped.undated].sort((a, b) => label(a).localeCompare(label(b)));
  const prepOf = (a: Assessment) => tasks.filter((t) => t.assessment_id === a.id && t.status !== "cancelled");
  const toggle = (key: string) =>
    setUnfolded((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const group = (g: (typeof groups)[number]) => {
    const folds = FOLDED.has(g.key) && g.items.length > LATER_ROWS;
    const open = unfolded.has(g.key);
    const shown = folds && !open ? g.items.slice(0, LATER_ROWS) : g.items;
    const mode: Mode = g.key === "overdue" ? "past" : g.key === "waiting" ? "waiting" : "upcoming";
    return (
      <div key={g.key}>
        <GroupHeader
          title={g.title}
          count={g.items.length}
          action={
            folds ? (
              <Button variant="ghost" size="sm" flush="end" onClick={() => toggle(g.key)}>
                {open ? "Show less" : "Show all"}
              </Button>
            ) : undefined
          }
        />
        {/* The question Past due asks of each row, said once: its Done answers it. */}
        {mode === "past" && <p className="mb-1 text-meta text-fg-3">Handed in or sat already? Mark it done, then add the grade once it’s back.</p>}
        <ul role="list" className="@container flex flex-col gap-0.5">
          {shown.map((a) => (
            <Row
              key={a.id}
              a={a}
              mode={mode}
              course={course(a)}
              courses={courses}
              prep={prepOf(a)}
              now={now}
              onEdit={onEdit}
              relink={Boolean(relinkable?.has(a.id))}
            />
          ))}
        </ul>
      </div>
    );
  };
  const waiting = groups.find((g) => g.key === "waiting");

  return (
    <section aria-labelledby="up-next-heading">
      <SectionHeader id="up-next-heading" title="Up next" />
      {!groups.length && !undated.length ? (
        <p className="flex min-h-9 items-center text-ui text-fg-3">Nothing graded coming up.</p>
      ) : (
        <div className="flex flex-col gap-6">
          {groups.filter((g) => g !== waiting).map(group)}
          {undated.length > 0 && (
            <div>
              <GroupHeader
                title="Date TBA"
                count={undated.length}
                action={
                  <Button variant="ghost" size="sm" flush="end" onClick={() => setDating(undated)}>
                    Set dates…
                  </Button>
                }
              />
              {/* Desktop: one run of course, title, weight. Phone: rows like the ones above. */}
              <ul role="list" className="-mx-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1 max-md:mx-0 max-md:flex-col max-md:items-stretch">
                {undated.map((a, i) => {
                  const c = course(a);
                  const runStart = i === 0 || label(undated[i - 1]) !== label(a);
                  const heavy = (a.weight ?? 0) >= 20;
                  const weight = a.weight ? <span className={cx("text-ui text-fg tabular", heavy && "font-semibold")}>{a.weight}%</span> : null;
                  return (
                    <li key={a.id}>
                      <button
                        type="button"
                        onClick={() => onEdit(a)}
                        data-touch=""
                        className={cx(
                          "flex h-7 items-baseline gap-2 rounded-md px-2 py-1 text-left transition-colors duration-150 hover:bg-hover hover:duration-0",
                          "max-md:-mx-2 max-md:grid max-md:h-auto max-md:min-h-13 max-md:w-[calc(100%+16px)] max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-start max-md:gap-x-2 max-md:py-2",
                          focusRing,
                        )}
                      >
                        {runStart && <span className="text-meta text-fg-3 max-md:hidden">{label(a)}</span>}
                        <span className="text-body text-fg max-md:text-touch">
                          {a.title}
                          <span className="hidden text-meta text-fg-3 max-md:block">Date TBA, {c ? courseLabel(c) : "no course"}</span>
                        </span>
                        {weight && <span className="max-md:pt-0.5">{weight}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {waiting && group(waiting)}
        </div>
      )}
      {dating && <SetDatesDialog items={dating} courses={courses} onClose={() => setDating(null)} />}
    </section>
  );
}

function Row({
  a,
  mode,
  course,
  courses,
  prep,
  now,
  onEdit,
  relink,
}: {
  a: Assessment;
  /** Past due asks whether it was done; Waiting for a grade takes the mark. */
  mode: Mode;
  course: Course | null;
  courses: readonly Course[];
  prep: Task[];
  now: Date;
  onEdit: (a: Assessment) => void;
  /** Its syllabus is under Unassigned, whose Re-link fixes the lot: no button of its own here. */
  relink: boolean;
}) {
  const offline = useAssistantOffline();
  // A provisional date already passed inside a still-open range reads as the range's last day.
  const due = dueDay(a, now)!;
  const days = diffDays(due, now);
  const rel = daysAway(due.slice(0, 10), now);
  // Waiting for a grade is finished work: its age isn't a warning.
  const relTone = mode === "waiting" ? "text-fg-3" : days <= 0 ? "text-bad" : days <= 3 ? "text-warn" : "text-fg-3";
  // "Sat 10" within two weeks; "Nov 13" further out, where a weekday alone is ambiguous.
  const date = formatDay(due, now).replace(/^(\w+), (\w+) (\d+)/, days >= 0 && days <= 14 ? "$1 $3" : "$2 $3");
  // A date the syllabus gave only as a range is provisional until someone sets it.
  const range = dueWindowText(a);
  const openPrep = prep.filter((t) => OPEN.has(t.status));
  const donePrep = prep.length - openPrep.length;
  // Once it has a plan (prep tasks, or steps still waiting for their days) the action opens that
  // plan instead of asking the assistant again (upNextAction).
  const action = upNextAction(a, { group: mode, hasCourse: Boolean(course), prepTasks: prep.length });
  const studyable = action === "study";
  // "No prep yet" only where it is actionable: within 7 days. Further out the cell stays empty, and
  // so does an item the assistant planned and judged to need no prep (a small in-class lab), and an
  // item whose date has passed: prep can't help it now.
  const prepText = mode !== "upcoming" ? null : prep.length ? `${donePrep} of ${prep.length} prep` : days <= 7 && !a.prep_planned_at ? "No prep yet" : null;
  const openPrepTasks = () => (prep.length === 1 ? openPanel("task", prep[0].id) : course && openPanel("course", course.id));
  const heavy = (a.weight ?? 0) >= 20;
  const grade = (label: string) => ({ label, value: a.grade, onCommit: (g: number | null) => void saveGrade(a, g, now) });
  // Two cells (desktop and phone layouts), each with its own draft; only one is ever shown.
  const desktopGrade = useGradeCell(grade(`Grade for ${a.title}`));
  const phoneGrade = useGradeCell(grade(`Grade for ${a.title}`));
  const done = (
    <Button variant="ghost" size="sm" flush="end" icon={Check} aria-label={`Mark ${quoted(a.title)} done`} onClick={() => void markDone(a)}>
      Done
    </Button>
  );
  const phoneMenu = (
    <Menu label={`${a.title} actions`} placement="bottom-end" trigger={<IconButton icon={Ellipsis} label={`${a.title} actions`} />}>
      <MenuItem icon={PenLine} onSelect={() => onEdit(a)}>
        Edit
      </MenuItem>
      {action === "done" && (
        <MenuItem icon={Check} onSelect={() => void markDone(a)}>
          Mark done
        </MenuItem>
      )}
      {studyable && (
        <MenuItem
          icon={MessageSquare}
          data-ask=""
          disabled={offline}
          hint={offline ? OFFLINE_REASON : undefined}
          onSelect={() => askAssistant(studyPlanAsk(a, course))}
        >
          Study plan
        </MenuItem>
      )}
      {course && mode === "upcoming" && (action === "open" || prep.length > 0) && (
        <MenuItem icon={ListChecks} onSelect={openPrepTasks}>
          Open plan
        </MenuItem>
      )}
      {!course && (
        <>
          <MenuLabel>Assign course</MenuLabel>
          {courses.map((c) => (
            <MenuItem key={c.id} onSelect={() => void assignCourse(a, c)}>
              {courseLabel(c)}
            </MenuItem>
          ))}
        </>
      )}
    </Menu>
  );

  const assign = (
    <Menu
      label={`Assign ${a.title} to a course`}
      placement="bottom-end"
      trigger={
        <Button variant="ghost" size="sm" flush="end">
          Assign course
        </Button>
      }
    >
      <MenuLabel>Move to</MenuLabel>
      {courses.map((c) => (
        <MenuItem key={c.id} onSelect={() => void assignCourse(a, c)}>
          {courseLabel(c)}
        </MenuItem>
      ))}
    </Menu>
  );

  return (
    <li className="group relative -mx-3 rounded-md px-3 transition-colors duration-150 hover:bg-hover hover:duration-0 max-md:-mx-2 max-md:px-2">
      {/* Desktop: fixed columns. */}
      {/* Every cell sits on the title's first baseline; the topics line hangs below it. */}
      <div className={cx("grid content-center items-baseline gap-x-3 py-1.5 max-md:hidden", a.topics || range ? "min-h-13" : "min-h-11", COLS)}>
        <span className={cx("text-ui font-medium tabular", days <= 3 ? cx(relTone, "@min-[760px]:text-fg") : "text-fg")} title={rel}>
          {date}
        </span>
        <span className={cx("text-meta @max-[760px]:hidden", relTone)}>{rel}</span>
        <span className="truncate text-meta text-fg-3">{course ? courseLabel(course) : "No course"}</span>
        <button
          type="button"
          onClick={() => onEdit(a)}
          className="min-w-0 text-left outline-none before:absolute before:inset-0 before:rounded-md focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-accent"
        >
          <span className="block truncate text-body font-medium text-fg">{a.title}</span>
          {range ? (
            <span className="block truncate text-meta text-fg-3">{range}, not confirmed</span>
          ) : (
            a.topics && <span className="block truncate text-meta text-fg-3">{a.topics}</span>
          )}
        </button>
        <span className="text-ui text-fg-2 @max-[900px]:hidden">{kindLabel(a.kind)}</span>
        <span className={cx("text-right text-ui text-fg tabular", heavy && "font-semibold")}>{a.weight ? `${a.weight}%` : ""}</span>
        <span className="relative z-1 min-w-0 @max-[660px]:hidden">
          {prep.length ? (
            <button
              type="button"
              onClick={openPrepTasks}
              className="truncate rounded-sm text-meta text-fg-2 hover:text-fg hover:underline focus-ring"
            >
              {prepText}
            </button>
          ) : (
            prepText && <span className="text-meta text-fg-3">{prepText}</span>
          )}
        </span>
        <span className="relative z-1 flex justify-end">
          {action === "assign" ? (
            relink ? null : assign
          ) : action === "done" ? (
            done
          ) : action === "grade" ? (
            // The 64px cell: the field fills its box (w-full), so the box sets the width.
            <span className="w-16">{desktopGrade.input}</span>
          ) : action === "study" ? (
            <AskButton variant="ghost" size="sm" flush="end" ask={studyPlanAsk(a, course)}>
              Study plan
            </AskButton>
          ) : action === "open" ? (
            <Button variant="ghost" size="sm" flush="end" onClick={openPrepTasks}>
              Open plan
            </Button>
          ) : null}
        </span>
        {desktopGrade.message && <div className="relative z-1 col-span-full flex justify-end">{desktopGrade.message}</div>}
      </div>

      {/* Phone: title and weight, then one line of facts; actions in the row's ⋯. */}
      <div className="hidden min-h-13 grid-cols-[minmax(0,1fr)_auto_auto] items-start gap-x-2 py-2 max-md:grid">
        <button
          type="button"
          onClick={() => onEdit(a)}
          className="min-w-0 text-left outline-none before:absolute before:inset-0 before:rounded-md focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-accent"
        >
          <span className="block text-touch text-fg">{a.title}</span>
          <span className="block text-meta text-fg-3">
            {range ? `${range}, not confirmed` : date}, <span className={relTone}>{rel}</span>, {course ? courseLabel(course) : "no course"}
            {prepText && `, ${prep.length ? prepText : "no prep"}`}
          </span>
        </button>
        <span className={cx("pt-0.5 text-ui text-fg tabular", heavy && "font-semibold")}>{a.weight ? `${a.weight}%` : ""}</span>
        {/* Waiting for a grade takes the mark right in the row; the row itself opens Edit. */}
        <span className={cx("relative z-1 -my-1", action === "grade" && "w-16")}>{action === "grade" ? phoneGrade.input : phoneMenu}</span>
        {phoneGrade.message && <div className="relative z-1 col-span-full">{phoneGrade.message}</div>}
      </div>
    </li>
  );
}

