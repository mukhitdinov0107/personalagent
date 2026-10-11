"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronDown, FileText, GraduationCap, Plus, Upload } from "lucide-react";
import { EntityForm } from "@/components/EntityForm";
import { usePageCommands, type PaletteCommand } from "@/components/shell/CommandPalette";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem, MenuLabel } from "@/components/ui/Menu";
import { HeaderBar, Readout } from "@/components/ui/PageHeader";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import { pluralize } from "@/lib/format";
import { useShortcut } from "@/lib/keys";
import { useMediaQuery } from "@/lib/usePhone";
import type { Assessment, Course, DocumentRecord, Memory } from "@/lib/types";
import { CoursesTable } from "./CoursesTable";
import {
  COURSE_FIELDS,
  assessmentFields,
  courseLabel,
  docCourse,
  importCounts,
  importResult,
  assessmentsLeft,
  pendingCreate,
  relink,
  relinkDoc,
  useUniversity,
  assessmentTransform,
} from "./data";
import { ImportDialog, ImportTray, usePageDrop } from "./SyllabusUpload";
import { PrepNotice } from "./PrepPlan";
import { TermStrip } from "./TermStrip";
import { UpNext } from "./UpNext";

/*
 * /university (docs/DESIGN.md §5.4): stay ahead of every graded item and on pace for each
 * course's target. The List template (1280 max, centered); a course opens in the Inspector
 * (?panel=course:id) and an import's review in ?panel=import:docId. Grades are computed here with
 * the pure grade math, so nothing waits on the dashboard.
 */

const GUTTER = "mx-auto w-full max-w-320 px-8 max-lg:px-6 max-md:px-4";

/** The page frame while the URL is read (prerender). */
export function UniversityFallback() {
  return (
    <>
      <HeaderBar title="University" />
      <div className={cx(GUTTER, "pt-6")}>
        <BodySkeleton />
      </div>
    </>
  );
}

/** The page at its final size while the lists load (cache miss only). */
function BodySkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="h-14 w-full max-md:hidden" />
      <Skeleton className="mt-6 h-6 w-24" />
      <div className="mt-3 flex flex-col gap-0.5">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-13 w-full" />
        ))}
      </div>
      <Skeleton className="mt-10 h-6 w-24" />
      <div className="mt-3 flex flex-col gap-1">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-15 w-full" />
        ))}
      </div>
    </div>
  );
}

export function UniversityView() {
  const params = useSearchParams();
  const now = useNow();
  const { courses, assessments, tasks, docs, memories, docsError, memoriesError, ready, error, reload } = useUniversity();
  const [importing, setImporting] = useState<{ courseId: number | null; files: File[] } | null>(null);
  const [courseForm, setCourseForm] = useState<Partial<Course> | null>(null);
  const [assessForm, setAssessForm] = useState<Partial<Assessment> | null>(null);

  const openImport = (files: File[] = [], courseId: number | null = null) => setImporting({ courseId, files });
  const newCourse = () => setCourseForm({ difficulty: 3 });
  const newAssessment = () => courses?.length && setAssessForm({ kind: "assignment", status: "upcoming", course_id: courses[0].id });
  const dropping = usePageDrop((files) => openImport(files));
  const canDrop = !useMediaQuery("(hover: none) and (pointer: coarse)");

  // Palette Create items land here as ?new=syllabus|course|assessment; links from elsewhere (Today's
  // first run) may say ?import=1, which is the same as ?new=syllabus.
  const pendingNew = pendingCreate(params);
  useEffect(() => {
    if (!pendingNew || !ready) return;
    const p = new URLSearchParams(window.location.search);
    p.delete("new");
    p.delete("import");
    const q = p.toString().replace(/(^|&)panel=([a-z]+)%3A/, "$1panel=$2:");
    window.history.replaceState(null, "", `${window.location.pathname}${q ? `?${q}` : ""}`);
    requestAnimationFrame(() => {
      if (pendingNew === "syllabus") setImporting({ courseId: null, files: [] });
      else if (pendingNew === "course") setCourseForm({ difficulty: 3 });
      else if (pendingNew === "assessment" && courses?.length)
        setAssessForm({ kind: "assignment", status: "upcoming", course_id: courses[0].id });
    });
  }, [pendingNew, ready, courses]);

  useShortcut("page", "n", () => openImport(), { label: "Import syllabus" });
  const commands: PaletteCommand[] = [
    { id: "create:syllabus", group: "Create", label: "Import syllabus", icon: Upload, kbd: "n", run: () => openImport() },
    { id: "create:course", group: "Create", label: "New course", icon: GraduationCap, run: newCourse },
    {
      id: "create:assessment",
      group: "Create",
      label: "New assessment",
      icon: Plus,
      run: () => void newAssessment(),
      disabled: !courses?.length,
      hint: courses?.length ? undefined : "Add a course first",
    },
  ];
  usePageCommands(commands);

  const upcoming = assessments?.filter((a) => a.status === "upcoming" && a.grade === null).length ?? 0;
  const left = assessments ? assessmentsLeft(assessments, now) : 0;
  const empty = ready && !courses!.length && !upcoming;
  // Items an Unassigned syllabus will move with its one Re-link, so Up next doesn't offer each its own.
  const relinkable = new Set<number>();
  if (ready && courses!.length && docs && !docsError)
    for (const d of docs) {
      if (d.status !== "imported" || docCourse(d, courses!, assessments!)) continue;
      const created = importResult(d)?.assessments_created ?? [];
      for (const a of assessments!) if (created.includes(a.id) || (d.course_id !== null && a.course_id === d.course_id)) relinkable.add(a.id);
    }

  return (
    <>
      <HeaderBar
        title="University"
        readouts={
          ready && !empty ? (
            <>
              <Readout value={courses!.length} label={courses!.length === 1 ? "course" : "courses"} />
              <Readout value={left} label={left === 1 ? "assessment left" : "assessments left"} />
            </>
          ) : undefined
        }
        // On phones the top bar's ⋯ holds Add and Import syllabus (page commands); the bar folds away.
        phoneActions={false}
        actions={
          <span className="flex items-center gap-2">
            <Menu
              label="Add"
              placement="bottom-end"
              trigger={
                <Button size="sm">
                  Add
                  <Icon icon={ChevronDown} size={12} className="text-fg-3" />
                </Button>
              }
            >
              <MenuItem icon={GraduationCap} onSelect={newCourse}>
                New course
              </MenuItem>
              <MenuItem icon={Plus} disabled={!courses?.length} hint={courses?.length ? undefined : "Add a course first"} onSelect={() => void newAssessment()}>
                New assessment
              </MenuItem>
            </Menu>
            <Button variant="primary" size="sm" kbd="n" onClick={() => openImport()}>
              Import syllabus
            </Button>
          </span>
        }
      />

      <div className={cx(GUTTER, "pt-6 pb-16")}>
        <ImportTray className="mb-6" />
        {error ? (
          <ErrorRow message="Couldn't load your courses." detail={error} onRetry={() => void reload()} />
        ) : !ready || !now ? (
          <BodySkeleton />
        ) : empty ? (
          <EmptyState
            icon={Upload}
            // Touch screens can't drop a file: there the heading names the button instead.
            title={canDrop ? "Drop your syllabus here." : "Import your syllabus."}
            body={canDrop ? "Every deadline, weight and course rule is pulled out for you." : "A PDF, Word file, photo or text. Every deadline, weight and course rule is pulled out for you."}
            action={
              <>
                <Button icon={Upload} kbd="n" onClick={() => openImport()}>
                  Import syllabus
                </Button>
                <Button variant="ghost" onClick={newCourse}>
                  Add a course manually
                </Button>
              </>
            }
          />
        ) : (
          <>
            <PrepNotice className="mb-6" />
            <TermStrip assessments={assessments!} courses={courses!} now={now} onOpen={setAssessForm} className="mb-8 max-md:hidden" />
            <UpNext assessments={assessments!} courses={courses!} tasks={tasks!} now={now} onEdit={setAssessForm} relinkable={relinkable} />
            <CoursesTable courses={courses!} assessments={assessments!} onAdd={newCourse} />
            {docsError || memoriesError ? (
              <ErrorRow
                className="mt-10 max-md:mt-8"
                message={
                  docsError && memoriesError
                    ? "Couldn't load your syllabus files and course rules."
                    : docsError
                      ? "Couldn't load your syllabus files."
                      : "Couldn't load your course rules."
                }
                detail={docsError ?? memoriesError ?? undefined}
                onRetry={() => void reload()}
              />
            ) : (
              <Unassigned courses={courses!} assessments={assessments!} docs={docs ?? []} memories={memories ?? []} />
            )}
          </>
        )}
      </div>

      {dropping && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 z-40 grid place-items-center bg-[var(--scrim)] transition-opacity duration-150 starting:opacity-0"
        >
          <div className="flex flex-col items-center gap-2 rounded-xl bg-raised px-10 py-8 shadow-dialog">
            <Icon icon={Upload} size={24} className="text-fg-3" />
            <p className="text-heading text-fg">Drop to import</p>
            <p className="text-ui text-fg-3">Each syllabus is read and filed into its course.</p>
          </div>
        </div>
      )}

      <ImportDialog
        open={Boolean(importing)}
        onClose={() => setImporting(null)}
        courses={courses ?? []}
        courseId={importing?.courseId ?? null}
        initialFiles={importing?.files}
      />
      {courseForm && (
        <EntityForm
          table="courses"
          title={courseForm.id ? "Edit course" : "New course"}
          fields={COURSE_FIELDS}
          initial={courseForm}
          onClose={() => setCourseForm(null)}
        />
      )}
      {assessForm && (
        <EntityForm
          table="assessments"
          title={assessForm.id ? "Edit assessment" : "New assessment"}
          fields={assessmentFields(courses ?? [], assessForm)}
          initial={assessForm}
          onClose={() => setAssessForm(null)}
          transform={assessmentTransform}
        />
      )}
    </>
  );
}

/**
 * Orphans (§5.4): syllabus imports and course rules whose course was removed. Re-link moves the
 * document's items and rules to a course.
 */
function Unassigned({
  courses,
  assessments,
  docs,
  memories,
}: {
  courses: readonly Course[];
  assessments: readonly Assessment[];
  docs: readonly DocumentRecord[];
  memories: readonly Memory[];
}) {
  const known = new Set(courses.map((c) => c.id));
  const orphanDocs = docs.filter((d) => d.status === "imported" && !docCourse(d, courses, assessments));
  const claimed = new Set(orphanDocs.flatMap((d) => importResult(d)?.memories_created ?? []));
  const looseRules = memories.filter((m) => m.course_id !== null && !known.has(m.course_id) && !claimed.has(m.id));
  if ((!orphanDocs.length && !looseRules.length) || !courses.length) return null;

  const relinkMenu = (label: string, onPick: (c: Course) => void) => (
    <Menu
      label={label}
      placement="bottom-end"
      trigger={
        <Button variant="ghost" size="sm" flush="end">
          Re-link
        </Button>
      }
    >
      <MenuLabel>Move to</MenuLabel>
      {courses.map((c) => (
        <MenuItem key={c.id} onSelect={() => onPick(c)}>
          {courseLabel(c)}
        </MenuItem>
      ))}
    </Menu>
  );

  return (
    <section aria-labelledby="unassigned-heading" className="mt-10 max-md:mt-8">
      <SectionHeader id="unassigned-heading" title="Unassigned" />
      <ul className="flex flex-col">
        {orphanDocs.map((d) => (
          <li key={d.id} className="flex min-h-9 items-center gap-3 border-b border-line py-1 max-md:flex-wrap">
            <Icon icon={FileText} className="text-fg-3" />
            <span className="min-w-0 flex-1 truncate text-body text-fg">{d.filename}</span>
            <span className="text-meta text-fg-3 tabular max-md:hidden">{importCounts(importResult(d))}</span>
            <span className="text-meta text-fg-3">Course removed</span>
            {relinkMenu(`Re-link ${d.filename}`, (c) => void relinkDoc(d, c, assessments, memories))}
          </li>
        ))}
        {looseRules.length > 0 && (
          <li className="flex min-h-9 items-center gap-3 border-b border-line py-1">
            <span className="min-w-0 flex-1 truncate text-ui text-fg-2">{pluralize(looseRules.length, "course rule")} from a removed course</span>
            <span className="text-meta text-fg-3">Course removed</span>
            {relinkMenu("Re-link course rules", (c) => void relink([], looseRules, c))}
          </li>
        )}
      </ul>
    </section>
  );
}

