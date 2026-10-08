"use client";

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { AreaDot, Icon, KindGlyph } from "@/components/ui/glyphs";
import { LevelPips } from "@/components/ui/Progress";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx, focusRing } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { dueLabel } from "@/lib/format";
import type { Assessment, Course, Resource, Skill } from "@/lib/types";
import { capitalize } from "./project";

const ROW =
  "-mx-3 grid min-h-13 items-center gap-x-3 rounded-md px-3 py-2 transition-colors duration-150 hover:bg-hover hover:duration-0";
const LINK = cx("text-ui text-fg-2 hover:text-fg hover:underline rounded-sm", focusRing);

function Loading() {
  return (
    <div aria-hidden className="flex flex-col gap-3">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

/** Courses (§5.6, university projects): linked courses, each with its next assessment. */
export function CoursesTab({ projectId }: { projectId: number }) {
  const now = useNow(60_000);
  const courses = useData<Course[]>(`/api/data/courses?project_id=${projectId}`);
  const assessments = useData<Assessment[]>("/api/data/assessments").data;
  if (courses.error && !courses.data)
    return <ErrorRow message="Couldn't load courses." detail={courses.error} onRetry={() => void courses.reload()} />;
  if (!courses.data) return <Loading />;
  if (!courses.data.length)
    return (
      <EmptyState
        size="section"
        title="No courses linked to this project."
        action={
          <Link href="/university" className={LINK}>
            Open University
          </Link>
        }
      />
    );
  return (
    <ul aria-label="Courses" className="flex flex-col gap-0.5">
      {courses.data.map((c) => {
        const next = (assessments ?? [])
          .filter((a) => a.course_id === c.id && a.grade == null && a.status !== "done" && a.due_at)
          .sort((a, b) => a.due_at!.localeCompare(b.due_at!))
          .find((a) => !now || new Date(a.due_at!.length > 10 ? a.due_at! : `${a.due_at}T23:59`) >= now);
        const due = next?.due_at && now ? dueLabel(next.due_at, now) : null;
        return (
          <li key={c.id}>
            <Link
              href={`/university?panel=course:${c.id}`}
              className={cx(ROW, "grid-cols-[minmax(0,1fr)_minmax(0,1fr)] max-md:grid-cols-1", focusRing)}
            >
              <span className="flex min-w-0 items-center gap-2">
                <AreaDot area="sea" size={8} />
                <span className="truncate text-body font-medium text-fg">{c.code ?? c.name}</span>
                {c.code && <span className="truncate text-ui text-fg-3">{c.name}</span>}
              </span>
              <span className="flex min-w-0 items-center gap-2 text-ui max-md:pl-4">
                {next ? (
                  <>
                    <KindGlyph kind={next.kind} />
                    <span className="truncate text-fg-2">{next.title}</span>
                    {due && (
                      <span
                        className={cx(
                          "ml-auto shrink-0 text-meta tabular",
                          due.tone === "bad" ? "text-bad" : due.tone === "warn" ? "text-warn" : "text-fg-3",
                        )}
                      >
                        {due.text}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-fg-3">Nothing due</span>
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Skills (§5.6, learning projects): its skills with their levels, and its resources. */
export function SkillsTab({ projectId }: { projectId: number }) {
  const skills = useData<Skill[]>(`/api/data/skills?project_id=${projectId}`);
  const resources = useData<Resource[]>(`/api/data/resources?project_id=${projectId}`);
  if ((skills.error && !skills.data) || (resources.error && !resources.data))
    return (
      <ErrorRow
        message="Couldn't load skills."
        detail={skills.error ?? resources.error ?? undefined}
        onRetry={() => void Promise.all([skills.reload(), resources.reload()])}
      />
    );
  if (!skills.data || !resources.data) return <Loading />;
  if (!skills.data.length && !resources.data.length)
    return (
      <EmptyState
        size="section"
        title="No skills or resources linked yet."
        action={
          <Link href="/learning" className={LINK}>
            Open Learning
          </Link>
        }
      />
    );
  return (
    <div className="flex flex-col gap-10">
      {skills.data.length > 0 && (
        <section aria-labelledby="skills">
          <SectionHeader id="skills" title="Skills" count={skills.data.length} link={{ label: "Learning", href: "/learning" }} />
          <ul className="flex flex-col gap-0.5">
            {skills.data.map((s) => (
              <li key={s.id} className="-mx-3 grid h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 rounded-md px-3">
                <span className="min-w-0">
                  <span className="block truncate text-body text-fg">{s.name}</span>
                  {s.area && <span className="block truncate text-meta text-fg-3">{s.area}</span>}
                </span>
                <LevelPips level={s.level} target={s.target_level} showText />
              </li>
            ))}
          </ul>
        </section>
      )}
      {resources.data.length > 0 && (
        <section aria-labelledby="resources">
          <SectionHeader id="resources" title="Resources" count={resources.data.length} />
          <ul className="flex flex-col gap-0.5">
            {resources.data.map((r) => (
              <li
                key={r.id}
                className="-mx-3 grid min-h-11 grid-cols-[minmax(0,1fr)_96px_96px] items-center gap-x-3 rounded-md px-3 max-md:grid-cols-[minmax(0,1fr)_auto]"
              >
                {r.url ? (
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cx("flex min-w-0 items-center gap-1.5 text-body text-fg hover:underline", focusRing)}
                  >
                    <span className="truncate">{r.title}</span>
                    <Icon icon={ExternalLink} size={12} className="shrink-0 text-fg-3" />
                  </a>
                ) : (
                  <span className="truncate text-body text-fg">{r.title}</span>
                )}
                <span className="text-meta text-fg-3 max-md:hidden">{capitalize(r.kind)}</span>
                <span className="text-right text-meta text-fg-3">{capitalize(r.status.replace(/_/g, " "))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
