"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { CircleAlert, ExternalLink, RotateCw, Undo2 } from "lucide-react";
import { EntityForm } from "@/components/EntityForm";
import { InspectorBody, InspectorFooter, InspectorHeader, openPanel } from "@/components/shell/Inspector";
import { Button, buttonClass } from "@/components/ui/Button";
import { Icon, KindGlyph, Spinner } from "@/components/ui/glyphs";
import { ErrorRow, Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { tasksUrl } from "@/lib/task-cache";
import { formatDay, pluralize } from "@/lib/format";
import type { Assessment, Course, Task } from "@/lib/types";
import {
  assessmentFields,
  assessmentTransform,
  classesSentence,
  courseLabel,
  courseName,
  docCourse,
  dueWindowText,
  importProblem,
  importResult,
  kindLabel,
  undoImport,
  useUniversity,
} from "./data";
import { ImportDialog } from "./SyllabusUpload";

/*
 * Review of one syllabus import (docs/DESIGN.md §5.4, ?panel=import:docId): what changed on the
 * course (new or filled in), the items added (undated ones tagged Date TBA with Set date), the
 * rules the assistant now remembers, and the warnings it raised. Undo import works at any time.
 */

const FIELD_WORDS: Record<string, string> = {
  code: "code",
  professor: "professor",
  schedule: "schedule",
  location: "location",
  difficulty: "difficulty",
  notes: "syllabus notes",
  section: "section",
};

export default function ImportPanel({ id }: { id: number | null }) {
  const now = useNow(60_000);
  const u = useUniversity();
  const [form, setForm] = useState<Partial<Assessment> | null>(null);
  // Import again: the import dialog, holding the stored file so one press reads it again. A file
  // that wasn't kept (path '') opens the dialog empty, to choose the file again.
  const [again, setAgain] = useState<File[] | null>(null);
  const doc = u.docs?.find((d) => d.id === id) ?? null;
  // The syllabus's dated to-dos, read by id: one finished months ago isn't in the page's course work.
  const todoIds = (doc && importResult(doc)?.tasks_created) || [];
  const todoTasks = useData<Task[]>(todoIds.length ? tasksUrl({ ids: todoIds, status: ["todo", "in_progress", "done"] }) : null).data;
  const importAgain = async () => {
    if (!doc) return;
    if (!doc.path) return setAgain([]);
    const file = await fetch(`/api/syllabus/${doc.id}/file`).then(
      async (res) => (res.ok ? new File([await res.blob()], doc.filename, { type: doc.mime || undefined }) : null),
      () => null,
    );
    setAgain(file ? [file] : []);
  };

  if (u.error)
    return (
      <>
        <InspectorHeader breadcrumb="Syllabus import" />
        <InspectorBody>
          <ErrorRow message="Couldn't load this import." detail={u.error} onRetry={() => void u.reload()} />
        </InspectorBody>
      </>
    );
  if (!u.ready || !u.docs)
    return (
      <>
        <InspectorHeader breadcrumb="Syllabus import" />
        <InspectorBody>
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-6.5 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        </InspectorBody>
      </>
    );
  if (!doc)
    return (
      <>
        <InspectorHeader breadcrumb="Syllabus import" />
        <InspectorBody>
          <p className="text-ui text-fg-3">This import is gone.</p>
        </InspectorBody>
      </>
    );

  const courses = u.courses!;
  const assessments = u.assessments!;
  const memories = u.memories ?? [];
  const r = importResult(doc);
  const course = docCourse(doc, courses, assessments);
  const added = (r?.assessments_created ?? []).map((aid) => assessments.find((a) => a.id === aid)).filter((a): a is Assessment => Boolean(a));
  const updated = (r?.assessments_updated ?? [])
    .map((u2) => ({ a: assessments.find((a) => a.id === u2.id), fields: Object.keys(u2.before) }))
    .filter((x): x is { a: Assessment; fields: string[] } => Boolean(x.a));
  const rules = (r?.memories_created ?? []).map((mid) => memories.find((m) => m.id === mid)).filter((m) => m !== undefined);
  const filled = Object.keys(r?.course_before ?? {}).map((k) => FIELD_WORDS[k] ?? k);
  // The syllabus's dated to-dos it added as tasks, as they are now.
  const todos = (r?.tasks_created ?? []).map((tid) => todoTasks?.find((t) => t.id === tid)).filter((t): t is Task => Boolean(t));
  const classLine = r?.classes ? classesSentence(r.classes) : "";
  const name = course ? courseLabel(course) : "Unassigned";

  return (
    <>
      <InspectorHeader
        breadcrumb={
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{name}</span>
            <span aria-hidden className="text-fg-4">
              /
            </span>
            <span>Syllabus import</span>
          </span>
        }
      />
      <InspectorBody>
        <h2 className="text-title break-words text-fg">{doc.filename}</h2>
        <p className="mt-1 text-ui text-fg-3">
          {doc.status === "undone" ? "Import undone." : doc.status === "failed" ? "Import failed." : doc.status === "processing" ? "Reading…" : "Imported"}
          {doc.status !== "processing" && now ? ` ${formatDay(doc.created_at, now)}` : ""}
        </p>

        {doc.status === "processing" && (
          <p className="mt-4 flex items-center gap-2 text-ui text-fg-2">
            <Spinner className="text-fg-3" />
            Reading the syllabus. This usually takes under a minute.
          </p>
        )}
        {doc.status === "failed" && (
          <p className="mt-4 flex items-start gap-2 text-ui text-fg">
            <Icon icon={CircleAlert} className="mt-px shrink-0 text-bad" />
            <span className="min-w-0 break-words">
              Couldn&apos;t import {doc.filename}. <span className="text-fg-3">{importProblem(doc.error)}</span>
            </span>
          </p>
        )}
        {doc.status === "undone" && <p className="mt-4 text-ui text-fg-2">Everything this import added has been removed, and the course is as it was before.</p>}

        {doc.status === "imported" && r && (
          <>
            <Section title="Course">
              <p className="text-ui text-fg-2">
                {r.course_created
                  ? `Created ${course ? `${courseLabel(course)}${courseName(course) ? `, ${courseName(course)}` : ""}` : "a new course, since removed"}.`
                  : filled.length
                    ? `Filled in ${course ? courseLabel(course) : "the course"}: ${filled.join(", ")}. Nothing you had set was changed.`
                    : `Matched ${course ? courseLabel(course) : "the course"}. Nothing you had set was changed.`}
              </p>
            </Section>

            <Section title="Items added" count={added.length}>
              {added.length === 0 ? (
                <p className="text-ui text-fg-3">{r.assessments_created.length ? "The items it added have since been removed." : "No new graded items."}</p>
              ) : (
                <ul className="flex flex-col">
                  {added.map((a) => {
                    // A date from a range ("in-class quiz in week 6") is provisional until it's set.
                    const range = dueWindowText(a);
                    return (
                      <li key={a.id} className="grid min-h-9 grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-x-2.5 py-1">
                        <KindGlyph kind={a.kind} />
                        <span className="min-w-0">
                          <span className="block truncate text-body text-fg">{a.title}</span>
                          <span className="block text-meta text-fg-3">
                            {kindLabel(a.kind)}
                            {a.weight ? `, ${a.weight}%` : ""}
                            {a.due_at && now && !range ? `, ${formatDay(a.due_at, now)}` : ""}
                          </span>
                        </span>
                        {a.due_at && !range ? null : (
                          <span className="flex items-center gap-2">
                            <span className="text-meta text-fg-3">{range ? `${range}, not confirmed` : "Date TBA"}</span>
                            <Button variant="ghost" size="sm" onClick={() => setForm(a)}>
                              Set date
                            </Button>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {updated.length > 0 && (
                <p className="mt-2 text-ui text-fg-2">
                  Also filled in {pluralize(updated.length, "existing item")}: {updated.map((x) => x.a.title).join(", ")}.
                </p>
              )}
            </Section>

            <Section title="Rules remembered" count={rules.length}>
              {rules.length === 0 ? (
                <p className="text-ui text-fg-3">{r.memories_created.length ? "These rules have since been removed." : "No course rules found."}</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {rules.map((m) => (
                    <li key={m!.id} className="text-ui text-fg-2">
                      {m!.content}
                    </li>
                  ))}
                </ul>
              )}
              {(r.memories_removed?.length ?? 0) > 0 && (
                <p className="mt-2 text-ui text-fg-3">
                  Removed {pluralize(r.memories_removed!.length, "earlier rule")} that only repeated an item’s date or weight. Undo import brings{" "}
                  {r.memories_removed!.length === 1 ? "it" : "them"} back.
                </p>
              )}
            </Section>

            {(classLine || todos.length > 0) && (
              <Section title="Classes and to-dos">
                {classLine && <p className="text-ui text-fg-2">{classLine}</p>}
                {todos.length > 0 && (
                  <ul className={cx("flex flex-col", classLine && "mt-2")}>
                    {todos.map((t) => (
                      <li key={t.id} className="flex min-h-8 items-baseline gap-2.5 py-1">
                        <span className="min-w-0 flex-1 truncate text-body text-fg">{t.title}</span>
                        {t.deadline && <span className="shrink-0 text-meta text-fg-3 tabular">{formatDay(t.deadline, now)}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            )}

            {r.warnings.length > 0 && (
              <Section title="Warnings" count={r.warnings.length}>
                <ul className="flex flex-col gap-1.5">
                  {r.warnings.map((w, i) => (
                    <li key={i} className="text-ui text-warn">
                      {w}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </>
        )}
      </InspectorBody>
      {doc.status !== "processing" && (
        <InspectorFooter>
          {doc.status === "imported" && (
            <Button variant="ghost" icon={Undo2} onClick={() => undoImport(doc, doc.filename)}>
              Undo import
            </Button>
          )}
          {doc.status === "failed" && (
            <Button variant="ghost" icon={RotateCw} onClick={() => void importAgain()}>
              Import again
            </Button>
          )}
          {/* A file of a type the importer can't read isn't kept (path ''), so there's nothing to open. */}
          {doc.path ? (
            <a
              href={`/api/syllabus/${doc.id}/file`}
              target="_blank"
              rel="noopener noreferrer"
              data-touch=""
              className={buttonClass({ variant: "ghost" })}
            >
              <Icon icon={ExternalLink} size={16} />
              Open file
            </a>
          ) : null}
          <span className="ml-auto">
            {course ? (
              <Button onClick={() => openPanel("course", course.id)}>Open course</Button>
            ) : (
              <Link href="/university" data-touch="" className={buttonClass()}>
                Open University
              </Link>
            )}
          </span>
        </InspectorFooter>
      )}
      <ImportDialog
        open={again !== null}
        onClose={() => setAgain(null)}
        courses={u.courses ?? []}
        courseId={doc.course_id}
        initialFiles={again ?? []}
      />
      {form && (
        <EntityForm
          table="assessments"
          title="Set date"
          fields={assessmentFields(courses as Course[], form)}
          initial={form}
          onClose={() => setForm(null)}
          transform={assessmentTransform}
        />
      )}
    </>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="mb-2 flex items-baseline gap-1.5 text-ui font-semibold text-fg">
        {title}
        {count !== undefined && <span className="font-normal text-fg-3 tabular">{count}</span>}
      </h3>
      {children}
    </section>
  );
}

