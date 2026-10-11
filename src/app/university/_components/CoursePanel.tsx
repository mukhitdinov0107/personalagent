"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Ellipsis, ExternalLink, FileText, Info, PenLine, Plus, Trash, Undo2, Upload } from "lucide-react";
import { EntityForm } from "@/components/EntityForm";
import { InspectorBody, InspectorHeader, closePanel } from "@/components/shell/Inspector";
import { TaskList, TaskRow } from "@/components/task/TaskRow";
import { Button, IconButton, buttonClass } from "@/components/ui/Button";
import { Combobox } from "@/components/ui/Combobox";
import { HealthDot, Icon, KindGlyph } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { PropertyRow } from "@/components/ui/PropertyRow";
import { ErrorRow, Skeleton } from "@/components/ui/States";
import { Switch } from "@/components/ui/Switch";
import { cx, focusRing, quoted } from "@/components/ui/utils";
import { useAssistantContext } from "@/components/assistant/store";
import { deferCommit, useData, useNow } from "@/lib/client";
import type { CourseClasses } from "@/lib/classes";
import { formatDay } from "@/lib/format";
import { courseHealth, gradeWeightNote } from "@/lib/health";
import { chosenSection, meetingLabel, ownProfessor, ownSchedule, parseSchedule, sectionChoices } from "@/lib/timetable";
import type { Assessment, Course, DocumentRecord, Memory, Project, Task } from "@/lib/types";
import {
  COURSE_FIELDS,
  RULE_FIELDS,
  URLS,
  assessmentFields,
  assessmentTransform,
  chooseSection,
  classesFacts,
  coursePicture,
  courseLabel,
  courseName,
  deleteRule,
  docCourse,
  dueWindowText,
  gradeSentence,
  importCounts,
  importProblem,
  importResult,
  kindLabel,
  pct,
  projectedSentence,
  saveGrade,
  undoImport,
  useUniversity,
} from "./data";
import { GradeBar } from "./GradeBar";
import { useGradeCell } from "./GradeCell";
import { ImportDialog } from "./SyllabusUpload";
import { byDoOrder, CoursePrepNote, LaterSteps, useCoursePrep } from "./PrepPlan";

/*
 * The course Inspector (docs/DESIGN.md §5.4, ?panel=course:id): properties, the grade picture with
 * a what-if mode, every assessment with its grade typed in place (a grade marks it graded), prep
 * tasks by assessment, the course rules the assistant keeps, and the syllabus files with Undo.
 */

const RULES_SHOWN = 4;
const OPEN = new Set(["todo", "in_progress"]);

export default function CoursePanel({ id }: { id: number | null }) {
  const u = useUniversity();
  const course = u.courses?.find((c) => c.id === id) ?? null;
  if (u.error)
    return (
      <>
        <InspectorHeader breadcrumb="Course" />
        <InspectorBody>
          <ErrorRow message="Couldn't load this course." detail={u.error} onRetry={() => void u.reload()} />
        </InspectorBody>
      </>
    );
  if (!u.ready)
    return (
      <>
        <InspectorHeader breadcrumb="Course" />
        <InspectorBody>
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-6.5 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        </InspectorBody>
      </>
    );
  if (!course)
    return (
      <>
        <InspectorHeader breadcrumb="Course" />
        <InspectorBody>
          <p className="text-ui text-fg-3">This course was deleted.</p>
        </InspectorBody>
      </>
    );
  return (
    <CourseView
      key={course.id}
      course={course}
      courses={u.courses!}
      assessments={u.assessments!}
      tasks={u.tasks!}
      docs={u.docs ?? []}
      memories={u.memories ?? []}
      docsError={u.docsError}
      memoriesError={u.memoriesError}
      onReload={() => void u.reload()}
    />
  );
}

function CourseView({
  course,
  courses,
  assessments,
  tasks,
  docs,
  memories,
  docsError,
  memoriesError,
  onReload,
}: {
  course: Course;
  courses: Course[];
  assessments: Assessment[];
  tasks: Task[];
  docs: DocumentRecord[];
  memories: Memory[];
  /** The files or the rules couldn't load: say so instead of "nothing here". */
  docsError: string | null;
  memoriesError: string | null;
  onReload: () => void;
}) {
  const now = useNow(60_000);
  const projects = useData<Project[]>("/api/data/projects").data;
  const [editing, setEditing] = useState(false);
  const [assessForm, setAssessForm] = useState<Partial<Assessment> | null>(null);
  const [ruleForm, setRuleForm] = useState<Memory | null>(null);
  const [importing, setImporting] = useState(false);
  const [whatIf, setWhatIf] = useState(false);
  const [hyp, setHyp] = useState<ReadonlyMap<number, number>>(new Map());
  const [allRules, setAllRules] = useState(false);
  const label = courseLabel(course);
  useAssistantContext(label);

  const items = assessments
    .filter((a) => a.course_id === course.id)
    .sort((a, b) => (a.due_at ?? "9999").localeCompare(b.due_at ?? "9999"));
  const g = coursePicture(course, assessments);
  const projected = whatIf && hyp.size ? coursePicture(course, assessments, hyp) : null;
  const health = courseHealth(g);
  // Listed weights past 100% are scaled down in the math; the sentence is health.ts's, as the assistant gets it.
  const weightNote = gradeWeightNote(g);
  // A grade on an item with no weight can't count toward the course yet: say which, not "No grades yet" alone.
  const unweighted = items.filter((a) => a.grade !== null && !a.weight);
  const openTasks = tasks.filter((t) => t.course_id === course.id && OPEN.has(t.status));
  const project = course.project_id ? projects?.find((p) => p.id === course.project_id) : undefined;
  const rules = memories.filter((m) => m.course_id === course.id).sort((a, b) => b.importance - a.importance);
  const files = docs.filter((d) => d.status !== "undone" && docCourse(d, courses, assessments)?.id === course.id);
  const prep = useCoursePrep(course.id);

  const remove = () => {
    closePanel();
    deferCommit(`/api/data/courses/${course.id}`, "DELETE", undefined, {
      optimistic: (draft) => draft.update<Course[]>((u) => u === URLS.courses || u.startsWith(`${URLS.courses}?`), (list) => list.filter((c) => c.id !== course.id)),
      toast: `Deleted ${quoted(label)}`,
      error: `Couldn't delete ${quoted(label)}.`,
    });
  };

  // Prep: open course tasks grouped by the assessment they prepare for, each group in do order (Do
  // on day, then the order the plan made them, undated last), followed by the plan's steps still
  // waiting for their day.
  const laterFor = (id: number) => prep?.plans.find((p) => p.assessment_id === id)?.later ?? [];
  const prepGroups = [
    ...items.map((a) => ({ key: `a${a.id}`, title: a.title, tasks: openTasks.filter((t) => t.assessment_id === a.id).sort(byDoOrder), later: laterFor(a.id) })),
    {
      key: "other",
      title: "Other course tasks",
      tasks: openTasks.filter((t) => !t.assessment_id || !items.some((a) => a.id === t.assessment_id)).sort(byDoOrder),
      later: [],
    },
  ].filter((group) => group.tasks.length || group.later.length);

  return (
    <>
      <InspectorHeader
        breadcrumb={
          <span className="flex min-w-0 items-center gap-1.5">
            <Link href="/university" className={cx("truncate rounded-sm hover:text-fg-2", focusRing)}>
              University
            </Link>
            <span aria-hidden className="text-fg-4">
              /
            </span>
            <span>Course</span>
          </span>
        }
        actions={
          <>
            <Button variant="ghost" size="sm" icon={PenLine} onClick={() => setEditing(true)}>
              Edit course
            </Button>
            <Menu label="Course actions" placement="bottom-end" trigger={<IconButton icon={Ellipsis} label="Course actions" />}>
              <MenuItem icon={Upload} onSelect={() => setImporting(true)}>
                Import syllabus for this course
              </MenuItem>
              <MenuItem icon={Trash} destructive onSelect={remove}>
                Delete course
              </MenuItem>
            </Menu>
          </>
        }
      />
      <InspectorBody>
        <h2 className="text-title text-fg">{label}</h2>
        {courseName(course) && <p className="mt-0.5 text-body text-fg-2">{courseName(course)}</p>}

        {/* Read-only facts stay 32px on phones too; only the section pickers and the Classes and Project links are touch targets. */}
        <div className="mt-4 flex flex-col">
          {/* The student's own section's instructor and meetings: another section's are noise here (lib/timetable). */}
          <PropertyRow label="Professor">{ownProfessor(course) ?? "—"}</PropertyRow>
          <PropertyRow label="Schedule">{ownSchedule(course) ?? "—"}</PropertyRow>
          <ClassRows course={course} />
          <PropertyRow label="Location">{course.location ?? "—"}</PropertyRow>
          <PropertyRow label="Difficulty">{course.difficulty ? `${course.difficulty} of 5` : "—"}</PropertyRow>
          <PropertyRow label="Target">{course.target_grade !== null ? pct(course.target_grade) : "—"}</PropertyRow>
          <PropertyRow label="Open tasks">{String(openTasks.length)}</PropertyRow>
          <PropertyRow label="Project">
            {project ? (
              <Link href={`/projects/${project.id}`} className={cx("truncate rounded-sm px-2.5 text-ui text-fg hover:underline", focusRing)}>
                {project.name}
              </Link>
            ) : (
              "—"
            )}
          </PropertyRow>
        </div>

        {/* Grade, with the what-if switch pinned while the list scrolls (sticky in the phone sheet too). */}
        <section aria-labelledby="grade-heading" className="mt-6">
          <div className="sticky -top-4 z-5 -mx-5 flex h-10 items-center justify-between bg-[var(--ring-gap)] px-5 max-md:-mx-4 max-md:px-4">
            <h3 id="grade-heading" className="text-ui font-semibold text-fg">
              Grade
            </h3>
            <label className="flex items-center gap-2 text-ui text-fg-2">
              What if
              <Switch
                checked={whatIf}
                onChange={(on) => {
                  setWhatIf(on);
                  if (!on) setHyp(new Map());
                }}
              />
            </label>
          </div>
          <p className="text-ui text-fg-2">{gradeSentence(g)}</p>
          <GradeBar g={projected ?? g} className="mt-3" />
          <div className="mt-1.5 flex items-center justify-between gap-3 text-meta text-fg-3">
            {health ? <HealthDot health={health.tone} label={health.label} /> : <span>No target set</span>}
            <span className="tabular">{pct(g.gradedWeight)} graded</span>
          </div>
          {g.listedWeight < 100 && (
            <p className="mt-3 flex items-start gap-2 text-ui text-fg-2">
              <Icon icon={Info} size={14} className="mt-0.5 text-fg-3" />
              {pct(g.unlistedWeight)} of the grade isn’t listed yet. Import the syllabus or add the missing items.
            </p>
          )}
          {weightNote && (
            <p className="mt-3 flex items-start gap-2 text-ui text-fg-2">
              <Icon icon={Info} size={14} className="mt-0.5 text-fg-3" />
              {weightNote}
            </p>
          )}
          {unweighted.length > 0 && (
            <p className="mt-3 flex items-start gap-2 text-ui text-fg-2">
              <Icon icon={Info} size={14} className="mt-0.5 text-fg-3" />
              {unweighted.length === 1
                ? `${quoted(unweighted[0].title)} has a grade but no weight, so it doesn’t count yet. Add its weight.`
                : `${unweighted.length} graded items have no weight, so they don’t count yet. Add their weights.`}
            </p>
          )}
          {whatIf && (
            <div className="mt-3 flex min-h-8 items-center gap-3 rounded-lg bg-sunk px-3 py-1.5">
              <p className="min-w-0 flex-1 text-ui text-fg-2">
                {projected ? projectedSentence(projected) : "Type a score into an empty grade to see where it lands. Nothing is saved."}
              </p>
              {hyp.size > 0 && (
                <Button variant="ghost" size="sm" icon={Undo2} onClick={() => setHyp(new Map())}>
                  Revert
                </Button>
              )}
            </div>
          )}
        </section>

        <section aria-labelledby="items-heading" className="mt-6">
          <h3 id="items-heading" className="text-ui font-semibold text-fg">
            Assessments
          </h3>
          {items.length === 0 ? (
            <p className="mt-2 text-ui text-fg-3">No graded items yet.</p>
          ) : (
            <ul className="mt-1 flex flex-col">
              {items.map((a) => (
                <AssessmentRow
                  key={a.id}
                  a={a}
                  now={now}
                  whatIf={whatIf}
                  hypothetical={hyp.get(a.id)}
                  onHyp={(v) =>
                    setHyp((m) => {
                      const next = new Map(m);
                      if (v === null) next.delete(a.id);
                      else next.set(a.id, v);
                      return next;
                    })
                  }
                  onEdit={() => setAssessForm(a)}
                />
              ))}
            </ul>
          )}
          <div className="mt-1">
            <Button
              variant="ghost"
              size="sm"
              icon={Plus}
              flush="start"
              onClick={() => setAssessForm({ course_id: course.id, kind: "assignment", status: "upcoming" })}
            >
              Add assessment
            </Button>
          </div>
        </section>

        {(prepGroups.length > 0 || items.some((a) => a.status === "upcoming" && a.due_at)) && (
          <section aria-labelledby="prep-heading" className="mt-6">
            <h3 id="prep-heading" className="text-ui font-semibold text-fg">
              Prep
            </h3>
            <CoursePrepNote courseId={course.id} courseName={label} hasTasks={prepGroups.length > 0} />
            {prepGroups.map((group) => (
              <div key={group.key} className="mt-2">
                <p className="flex h-6 items-center text-meta font-medium text-fg-3">{group.title}</p>
                {group.tasks.length > 0 && (
                  <TaskList label={`Prep for ${group.title}`}>
                    {group.tasks.map((t) => (
                      // Each step shows the day it's planned for, so the plan reads in order.
                      <TaskRow key={t.id} task={t} density="comfortable" showContext={false} trailing="scheduled" />
                    ))}
                  </TaskList>
                )}
                <LaterSteps steps={group.later} label={`Later prep for ${group.title}`} />
              </div>
            ))}
          </section>
        )}

        <section aria-labelledby="rules-heading" className="mt-6">
          <h3 id="rules-heading" className="text-ui font-semibold text-fg">
            Course rules
          </h3>
          {memoriesError ? (
            <ErrorRow className="mt-1" message="Couldn't load the course rules." detail={memoriesError} onRetry={onReload} />
          ) : rules.length === 0 ? (
            <p className="mt-2 text-ui text-fg-3">The assistant keeps a course’s rules here once a syllabus is imported.</p>
          ) : (
            <>
              <ul className="mt-1 flex flex-col">
                {(allRules ? rules : rules.slice(0, RULES_SHOWN)).map((m) => (
                  <li key={m.id} className="group/rule relative -mx-2 flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-hover">
                    <p className="min-w-0 flex-1 text-ui text-fg-2">{m.content}</p>
                    <span className="-my-0.5 opacity-0 group-focus-within/rule:opacity-100 group-hover/rule:opacity-100 [@media(hover:none)]:opacity-100">
                      <Menu label="Rule actions" placement="bottom-end" trigger={<IconButton icon={Ellipsis} label="Rule actions" />}>
                        <MenuItem icon={PenLine} onSelect={() => setRuleForm(m)}>
                          Edit
                        </MenuItem>
                        <MenuItem icon={Trash} destructive onSelect={() => deleteRule(m)}>
                          Delete
                        </MenuItem>
                      </Menu>
                    </span>
                  </li>
                ))}
              </ul>
              {rules.length > RULES_SHOWN && (
                <Button variant="ghost" size="sm" flush="start" onClick={() => setAllRules((v) => !v)}>
                  {allRules ? "Show fewer" : `Show all ${rules.length}`}
                </Button>
              )}
            </>
          )}
        </section>

        <section aria-labelledby="files-heading" className="mt-6 pb-2">
          <h3 id="files-heading" className="text-ui font-semibold text-fg">
            Files
          </h3>
          {docsError ? (
            <ErrorRow className="mt-1" message="Couldn't load the syllabus files." detail={docsError} onRetry={onReload} />
          ) : files.length === 0 ? (
            <p className="mt-2 text-ui text-fg-3">No syllabus imported for this course.</p>
          ) : (
            <ul className="mt-1 flex flex-col">
              {files.map((d) => (
                <FileRow key={d.id} doc={d} now={now} label={label} onRetry={() => setImporting(true)} />
              ))}
            </ul>
          )}
          <div className="mt-1">
            <Button variant="ghost" size="sm" icon={Upload} flush="start" onClick={() => setImporting(true)}>
              Import syllabus for this course
            </Button>
          </div>
        </section>
      </InspectorBody>

      {editing && <EntityForm table="courses" title="Edit course" fields={COURSE_FIELDS} initial={course} onClose={() => setEditing(false)} />}
      {assessForm && (
        <EntityForm
          table="assessments"
          title={assessForm.id ? "Edit assessment" : "New assessment"}
          fields={assessmentFields(courses, assessForm)}
          initial={assessForm}
          onClose={() => setAssessForm(null)}
          transform={assessmentTransform}
        />
      )}
      {ruleForm && (
        <EntityForm table="memories" title="Edit rule" submitLabel="Save rule" fields={RULE_FIELDS} initial={ruleForm} onClose={() => setRuleForm(null)} />
      )}
      <ImportDialog open={importing} onClose={() => setImporting(false)} courses={courses} courseId={course.id} />
    </>
  );
}

const kindTitle = (kind: string) => kind.charAt(0).toUpperCase() + kind.slice(1);

/**
 * The course's classes (docs/DESIGN.md §5.4, classes): a row for each kind it offers several
 * sections of, holding the student's own (choosing one puts its classes on the calendar at once),
 * then where the classes stand: how many are on the calendar and from when to when, or why none
 * are, with what to do in a line under the rows.
 */
function ClassRows({ course }: { course: Course }) {
  const status = useData<CourseClasses[]>(URLS.classes).data?.find((s) => s.course_id === course.id);
  const [savedAt, setSavedAt] = useState<Record<string, number>>({});
  const choices = sectionChoices(parseSchedule(course.schedule));
  const { value, note } = classesFacts(course, status ?? null);
  const classes: ReactNode =
    value && status?.count ? (
      <Link href="/calendar" className={cx("truncate rounded-sm px-2.5 text-ui text-fg hover:underline", focusRing)}>
        {value}
      </Link>
    ) : (
      value
    );
  return (
    <>
      {choices.map((c) => {
        const current = chosenSection(c, course.section);
        return (
          <PropertyRow key={c.kind} label={kindTitle(c.kind)} savedAt={savedAt[c.kind]}>
            <Combobox<string | null>
              label={`${kindTitle(c.kind)} section`}
              value={current}
              placeholder="Choose a section"
              options={c.sections.map((s) => ({ value: s.code, label: [s.code, ...s.meetings.map((m) => meetingLabel(m, { kind: false }))].join(", "), keywords: s.code }))}
              onChange={(code) => {
                if (!code || code === current) return;
                chooseSection(course, code).then(
                  () => setSavedAt((m) => ({ ...m, [c.kind]: Date.now() })),
                  () => undefined,
                );
              }}
            />
          </PropertyRow>
        );
      })}
      {classes && <PropertyRow label="Classes">{classes}</PropertyRow>}
      {note && (
        <p className="my-1 flex items-start gap-2 text-ui text-fg-2">
          <Icon icon={Info} size={14} className="mt-0.5 shrink-0 text-fg-3" />
          {note}
        </p>
      )}
    </>
  );
}

function AssessmentRow({
  a,
  now,
  whatIf,
  hypothetical,
  onHyp,
  onEdit,
}: {
  a: Assessment;
  now: Date | null;
  whatIf: boolean;
  hypothetical: number | undefined;
  onHyp: (v: number | null) => void;
  onEdit: () => void;
}) {
  const shown = whatIf && hypothetical !== undefined ? hypothetical : a.grade;
  // "85", "85%" or "18/20"; over 100% or unreadable stays in the cell with the reason under it.
  const cell = useGradeCell({
    label: `Grade for ${a.title}${whatIf ? ", what if" : ""}`,
    value: shown,
    onCommit: (grade) => {
      if (whatIf) onHyp(grade === a.grade ? null : grade);
      else if (now) void saveGrade(a, grade, now);
    },
    className: cx(whatIf && hypothetical !== undefined && "text-fg-2"),
  });
  // A provisional date reads as its range: "Oct 19–23, not confirmed".
  const range = dueWindowText(a);
  const due = !a.due_at ? "Date TBA" : range ? `${range}, not confirmed` : formatDay(a.due_at, now);
  return (
    <li className="grid min-h-12 grid-cols-[minmax(0,1fr)_56px] items-center gap-x-3 py-1">
      <button type="button" onClick={onEdit} className={cx("min-w-0 rounded-sm text-left", focusRing)}>
        <span className="flex items-baseline gap-2">
          <span className="truncate text-body text-fg">{a.title}</span>
          {a.weight ? <span className="shrink-0 text-ui text-fg-3 tabular">{a.weight}%</span> : null}
        </span>
        <span className="flex items-center gap-1.5 text-meta text-fg-3">
          <KindGlyph kind={a.kind} />
          {kindLabel(a.kind)}, {due}
          {a.grade !== null && !a.weight ? ", no weight" : ""}
        </span>
      </button>
      {cell.input}
      {cell.message && <div className="col-span-2 -mt-0.5">{cell.message}</div>}
    </li>
  );
}

/**
 * One syllabus file: the name and date, then what the import added on its own line, then Open
 * (the original file, failed imports included) and Undo import. A failed import shows its error
 * with Import again. A file of a type the importer can't read isn't kept, so it has no Open.
 */
function FileRow({ doc, now, label, onRetry }: { doc: DocumentRecord; now: Date | null; label: string; onRetry: () => void }) {
  const r = importResult(doc);
  const open = (
    <a
      href={`/api/syllabus/${doc.id}/file`}
      target="_blank"
      rel="noopener noreferrer"
      data-touch=""
      className={buttonClass({ variant: "ghost", size: "sm", flush: "start" })}
    >
      <Icon icon={ExternalLink} size={14} />
      Open
    </a>
  );
  const counts = doc.status === "processing" ? "Reading…" : doc.status === "failed" ? null : importCounts(r);
  return (
    <li className="grid grid-cols-[16px_minmax(0,1fr)] gap-x-2.5 py-2">
      <Icon icon={FileText} className="mt-0.5 text-fg-3" />
      <span className="flex min-w-0 items-baseline gap-2.5">
        <span className="min-w-0 flex-1 truncate text-body text-fg" title={doc.filename}>
          {doc.filename}
        </span>
        <span className="shrink-0 text-meta text-fg-3 tabular">{now ? formatDay(doc.created_at, now) : ""}</span>
      </span>
      {doc.status === "failed" ? (
        <p className="col-start-2 mt-0.5 text-meta text-bad">{importProblem(doc.error)}</p>
      ) : (
        counts && <p className="col-start-2 mt-0.5 truncate text-meta whitespace-nowrap text-fg-3">{counts}</p>
      )}
      <span className="col-start-2 mt-1 flex items-center gap-1">
        {doc.path ? open : null}
        {doc.status === "failed" ? (
          <Button variant="ghost" size="sm" flush={doc.path ? undefined : "start"} onClick={onRetry}>
            Import again
          </Button>
        ) : (
          doc.status === "imported" && (
            <Button variant="ghost" size="sm" icon={Undo2} onClick={() => undoImport(doc, `${label} syllabus`)}>
              Undo import
            </Button>
          )
        )}
      </span>
    </li>
  );
}

