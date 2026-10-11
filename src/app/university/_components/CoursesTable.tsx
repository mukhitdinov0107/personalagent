"use client";

import { Plus } from "lucide-react";
import { openPanel, usePanel } from "@/components/shell/Inspector";
import { Button } from "@/components/ui/Button";
import { HealthDot } from "@/components/ui/glyphs";
import { ProgressPie } from "@/components/ui/Progress";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { cx } from "@/components/ui/utils";
import { courseHealth, gradeCoverage } from "@/lib/health";
import { ownProfessor, ownSchedule } from "@/lib/timetable";
import type { Assessment, Course } from "@/lib/types";
import { coursePicture, courseLabel, courseName, courseTitle, pct, toReach } from "./data";
import { GradeBar } from "./GradeBar";

/*
 * Courses (docs/DESIGN.md §5.4): a table, one row per course. So far, target, what it takes to
 * reach the target as a sentence, and health in a fixed column; under it the professor and
 * schedule, the grade bar and how much of the grade is listed. A row opens the course Inspector.
 */

const COLS = "grid-cols-[minmax(0,1.3fr)_64px_64px_minmax(0,1fr)_112px]";

export function CoursesTable({
  courses,
  assessments,
  onAdd,
}: {
  courses: readonly Course[];
  assessments: readonly Assessment[];
  onAdd: () => void;
}) {
  const panel = usePanel();
  return (
    <section aria-labelledby="courses-heading" className="mt-10 max-md:mt-8">
      <SectionHeader id="courses-heading" title="Courses" count={courses.length || undefined} />
      {courses.length > 0 && (
        <div>
          <div aria-hidden className={cx("grid h-8 items-center gap-x-4 border-b border-line text-meta font-medium text-fg-3 max-md:hidden", COLS)}>
            <span>Course</span>
            <span className="text-right">
              So far
            </span>
            <span className="text-right">
              Target
            </span>
            <span>To reach target</span>
            <span>Health</span>
          </div>
          {courses.map((c) => {
            const g = coursePicture(c, assessments);
            const health = courseHealth(g);
            const reach = toReach(g);
            // The student's own section's instructor and meetings, never every section's (lib/timetable).
            const meta = [ownProfessor(c), ownSchedule(c)].filter(Boolean).join(", ");
            const open = panel.kind === "course" && panel.id === c.id;
            // A course filed from its code alone shows the code once.
            const name = courseName(c);
            return (
              <div key={c.id} className="border-b border-line">
                <button
                  type="button"
                  aria-current={open || undefined}
                  aria-label={[
                    courseTitle(c),
                    g.current === null ? "no grades yet" : `${pct(g.current)} so far`,
                    c.target_grade === null ? null : `target ${pct(c.target_grade)}`,
                    reach.text === "—" ? null : reach.text,
                    health && health.label !== "No grades yet" ? health.label : null,
                    gradeCoverage(g),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  onClick={() => openPanel("course", c.id)}
                  className={cx(
                    "-mx-3 block w-[calc(100%+24px)] rounded-md px-3 py-2.5 text-left transition-colors duration-150 hover:bg-hover hover:duration-0 max-md:-mx-2 max-md:w-[calc(100%+16px)] max-md:px-2",
                    open && "bg-selected hover:bg-selected",
                    "focus-ring-inset",
                  )}
                >
                  {/* Desktop columns */}
                  <span className={cx("grid items-center gap-x-4 max-md:hidden", COLS)}>
                    <span className="flex min-w-0 items-center gap-2">
                      <ProgressPie value={g.gradedWeight} label={`${pct(g.gradedWeight)} graded`} />
                      <span className="shrink-0 text-body font-medium text-fg">{courseLabel(c)}</span>
                      {name && <span className="truncate text-body text-fg-2">{name}</span>}
                    </span>
                    <span className={cx("text-right text-ui tabular", g.current === null ? "text-fg-3" : "text-fg")}>
                      {g.current === null ? "—" : pct(g.current)}
                    </span>
                    <span className={cx("text-right text-ui tabular", c.target_grade === null ? "text-fg-3" : "text-fg")}>
                      {c.target_grade === null ? "—" : pct(c.target_grade)}
                    </span>
                    <span className={cx("truncate text-ui tabular", reach.bad ? "text-bad" : reach.text === "—" ? "text-fg-3" : "text-fg-2")}>
                      {reach.text}
                    </span>
                    <span className="min-w-0 text-ui text-fg-2">
                      {health ? <HealthDot health={health.tone} label={health.label} /> : <span className="text-fg-3">No target</span>}
                    </span>
                  </span>
                  {/* Line 2: who and when under the course; the bar and coverage under "To reach target". */}
                  <span className={cx("mt-1.5 grid items-center gap-x-4 max-md:hidden", COLS)}>
                    <span className="truncate pl-5.5 text-meta text-fg-3">{meta}</span>
                    {/* With the Inspector open the column narrows: the bar stays, the coverage (also in the row's label) goes.
                        Otherwise coverage is always stated in full (§5.4): beside the bar when it fits, else on its own
                        line under it ("24.4% graded, weights add up to 102.3%" is wider than the room beside the
                        bar at 1440), never cut short. */}
                    <span className="@container col-start-4 min-w-0">
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <GradeBar g={g} className="w-40 shrink-0" />
                        <span data-coverage="" className="min-w-0 text-meta text-fg-3 tabular @max-[16rem]:hidden">
                          {gradeCoverage(g)}
                        </span>
                      </span>
                    </span>
                  </span>

                  {/* Phone: stacked, the bar full width. */}
                  <span className="hidden flex-col gap-1.5 max-md:flex">
                    <span className="flex items-center gap-2">
                      <ProgressPie value={g.gradedWeight} />
                      <span className="min-w-0 flex-1 truncate text-touch text-fg">
                        <span className="font-medium">{courseLabel(c)}</span>
                        {name && <span className="text-fg-2"> {name}</span>}
                      </span>
                      <span className="shrink-0 text-ui text-fg tabular">{g.current === null ? "—" : pct(g.current)}</span>
                    </span>
                    <GradeBar g={g} />
                    <span className="flex items-center justify-between gap-3 text-meta">
                      <span className={cx("min-w-0", reach.bad ? "text-bad" : "text-fg-3")}>{reach.text === "—" ? gradeCoverage(g) : reach.text}</span>
                      {health && <HealthDot health={health.tone} label={health.label} className="shrink-0 text-fg-2" />}
                    </span>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div className={cx("mt-2", courses.length === 0 && "flex min-h-9 items-center gap-3")}>
        {courses.length === 0 && <p className="text-ui text-fg-3">No courses yet.</p>}
        {/* The icon sits on the content edge, under the course glyphs. */}
        <Button variant="ghost" size="sm" icon={Plus} onClick={onAdd} flush={courses.length ? "start" : undefined}>
          Add course
        </Button>
      </div>
    </section>
  );
}
