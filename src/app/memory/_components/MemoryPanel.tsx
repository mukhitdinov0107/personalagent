"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Ellipsis, Trash } from "lucide-react";
import { InspectorBody, InspectorFooter, InspectorHeader } from "@/components/shell/Inspector";
import { Button, IconButton } from "@/components/ui/Button";
import { Combobox, type ComboboxOption } from "@/components/ui/Combobox";
import { AreaDot, Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { PropertyRow } from "@/components/ui/PropertyRow";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { areaOf } from "@/lib/area";
import { useNow } from "@/lib/client";
import { formatDay } from "@/lib/format";
import { aboutUser, ALWAYS_LIMIT, alwaysConsidered, alwaysIds } from "@/lib/memory-rules";
import { MEMORY_TYPES, type Course, type Memory, type MemoryType, type Project } from "@/lib/types";
import {
  confirmMemory,
  COURSE_WEIGHT_OPTIONS,
  forgetMemory,
  groupKeyOf,
  groupMemories,
  levelOf,
  memoryText,
  sourcePhrase,
  TYPE_LABEL,
  updateMemory,
  useMemoryData,
  weightOf,
  WEIGHT_LABEL,
  WEIGHT_OPTIONS,
  WEIGHT_VALUE,
  type Weight,
} from "./memory";

const SAVED_MS = 1500;
const TYPE_OPTIONS: ComboboxOption<MemoryType>[] = MEMORY_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }));

/** "c:2" for a course, "p:1" for a project, null for nothing (You). */
type LinkValue = `c:${number}` | `p:${number}` | null;

function linkOf(m: Pick<Memory, "course_id" | "project_id">): LinkValue {
  if (m.course_id != null) return `c:${m.course_id}`;
  if (m.project_id != null) return `p:${m.project_id}`;
  return null;
}

function linkOptions(courses: readonly Course[] | null, projects: readonly Project[] | null, current: LinkValue): ComboboxOption<LinkValue>[] {
  const out: ComboboxOption<LinkValue>[] = [{ value: null, label: "Not linked" }];
  for (const p of projects ?? [])
    if (p.status === "active" || current === `p:${p.id}`)
      out.push({ value: `p:${p.id}`, label: p.name, leading: <AreaDot area={areaOf(p.kind)} />, hint: "Project" });
  for (const c of courses ?? [])
    out.push({ value: `c:${c.id}`, label: c.code ?? c.name, leading: <AreaDot area="sea" />, hint: "Course", keywords: `${c.code ?? ""} ${c.name}` });
  return out;
}

/**
 * The memory's own words, edited in place and saved on blur (§5.13). Esc puts the saved text
 * back; an empty text is not saved (Forget removes a memory).
 */
function ContentText({ value, onSave }: { value: string; onSave: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() && draft.trim() !== value) onSave(draft.trim());
    setDraft(null);
  };
  return (
    <textarea
      aria-label="Memory"
      rows={2}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Escape" && draft !== null) {
          e.preventDefault();
          e.stopPropagation();
          setDraft(null);
        } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      className={cx(
        "field-sizing-content -mx-1 block w-[calc(100%+8px)] min-w-0 resize-none rounded-sm bg-transparent px-1 text-reading text-fg outline-none",
        "hover:bg-[var(--plane-hover,var(--hover))] focus-visible:bg-transparent max-md:text-input-touch",
        "focus-ring",
      )}
    />
  );
}

export function MemoryInspector({
  m,
  always,
  about,
  courses,
  projects,
}: {
  m: Memory;
  /** Among the memories read on every turn (`alwaysIds`), as the list marks it. */
  always: boolean;
  /** What it is about, as its group in the list reads ("CSC 373" for a removed course); null for You. */
  about: string | null;
  courses: Course[] | null;
  projects: Project[] | null;
}) {
  const now = useNow(60_000);
  const [saved, setSaved] = useState<Partial<Record<"content" | "type" | "importance" | "link", number>>>({});
  const [contentSaved, setContentSaved] = useState(false);
  const link = linkOf(m);
  const options = useMemo(() => linkOptions(courses, projects, link), [courses, projects, link]);
  const orphan = link !== null && !options.some((o) => o.value === link);

  useEffect(() => {
    if (!contentSaved) return;
    const t = window.setTimeout(() => setContentSaved(false), SAVED_MS);
    return () => window.clearTimeout(t);
  }, [contentSaved]);

  const save = (field: keyof typeof saved, patch: Partial<Memory>) =>
    void updateMemory(m, patch).then((ok) => {
      if (!ok) return;
      if (field === "content") setContentSaved(true);
      else setSaved((s) => ({ ...s, [field]: Date.now() }));
    });

  const course = !aboutUser(m);
  const weightHint = course
    ? "Read when its course, a day it mentions or its topic comes up, not on every turn."
    : alwaysConsidered(m) && !always
      ? `Only the ${ALWAYS_LIMIT} most important memories about you are always considered. This one is read when a message is about it.`
      : null;

  const added = formatDay(m.created_at, now);
  const confirmed = formatDay(m.last_confirmed, now);
  return (
    <>
      <InspectorHeader
        breadcrumb={
          <span className="flex min-w-0 items-center gap-1.5">
            {about && (
              <>
                <span className="truncate">{about}</span>
                <span aria-hidden className="text-fg-4">
                  /
                </span>
              </>
            )}
            <span>Memory</span>
          </span>
        }
        actions={
          <Menu label="Memory actions" placement="bottom-end" trigger={<IconButton icon={Ellipsis} label="Memory actions" />}>
            <MenuItem icon={Check} onSelect={() => void confirmMemory(m)}>
              Still true
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={Trash} destructive onSelect={() => forgetMemory(m, m.id)}>
              Forget
            </MenuItem>
          </Menu>
        }
      />
      <InspectorBody>
        {/* In the second person, as the list shows it (memoryText): a row stored as "User prefers…"
            reads "You prefer…" here too, and only an edit the person makes is saved. */}
        <ContentText key={`${m.id}-${m.content}`} value={memoryText(m)} onSave={(content) => save("content", { content })} />
        <p aria-live="polite" className="flex h-4 items-center gap-1 text-meta text-fg-3">
          {contentSaved && (
            <>
              <Icon icon={Check} size={12} />
              Saved
            </>
          )}
        </p>

        <div className="mt-2 flex flex-col">
          <PropertyRow label="Type" savedAt={saved.type}>
            <Combobox label="Type" value={m.type} options={TYPE_OPTIONS} onChange={(type) => save("type", { type })} />
          </PropertyRow>
          {/* The weight says what the assistant does with it (lib/memory-rules). A preference read on
              every turn is Always whatever its importance, so its weight is a fact, not a choice: the
              row says Always, as the list does, and the hint says why. A course memory is read when
              its course comes up, so its choices stop at Useful; past the limit, the hint says why an
              Always memory is not on every turn. */}
          {m.type === "preference" && always ? (
            <>
              <PropertyRow label="Weight">{WEIGHT_LABEL.always}</PropertyRow>
              <p className="pb-1 pl-26.5 text-meta text-fg-3 max-md:pl-0">Preferences are always considered.</p>
            </>
          ) : (
            <>
              <PropertyRow label="Weight" savedAt={saved.importance}>
                <Segmented<Weight>
                  size="sm"
                  label="Weight"
                  value={course ? weightOf(m, false) : levelOf(m.importance)}
                  options={course ? COURSE_WEIGHT_OPTIONS : WEIGHT_OPTIONS}
                  onChange={(weight) => save("importance", { importance: WEIGHT_VALUE[weight] })}
                  className="ml-2.5 max-md:ml-0"
                />
              </PropertyRow>
              {weightHint && <p className="pb-1 pl-26.5 text-meta text-fg-3 max-md:pl-0">{weightHint}</p>}
            </>
          )}
          <PropertyRow label="Linked to" savedAt={saved.link}>
            <Combobox
              label="Linked to"
              value={link}
              options={options}
              placeholder={orphan ? (m.course_id != null ? "Removed course" : "Removed project") : "Not linked"}
              searchPlaceholder="Find a course or project"
              onChange={(value) =>
                save("link", {
                  course_id: value?.startsWith("c:") ? Number(value.slice(2)) : null,
                  project_id: value?.startsWith("p:") ? Number(value.slice(2)) : null,
                })
              }
            />
          </PropertyRow>
        </div>

        <p className="mt-4 text-meta text-fg-3">
          Added {added} {sourcePhrase(m.source)}. Confirmed {confirmed === added ? "the same day" : confirmed}.
        </p>
      </InspectorBody>
      <InspectorFooter>
        <Button size="sm" icon={Check} onClick={() => void confirmMemory(m)}>
          Still true
        </Button>
        <Button variant="danger" size="sm" icon={Trash} className="ml-auto" onClick={() => forgetMemory(m, m.id)}>
          Forget
        </Button>
      </InspectorFooter>
    </>
  );
}

/** `?panel=memory:id` (§5.13): edit what the assistant believes, autosaved. */
export default function MemoryPanel({ id }: { id: number | null }) {
  const { memories, courses, projects } = useMemoryData();
  const m = id === null ? null : (memories.data?.find((x) => x.id === id) ?? null);
  if (m) {
    const group = groupMemories(memories.data ?? [], courses ?? null, projects ?? null).find((g) => g.key === groupKeyOf(m));
    const about = group && group.key !== "you" ? group.label : null;
    const always = alwaysIds(memories.data ?? []).has(m.id);
    return <MemoryInspector m={m} always={always} about={about} courses={courses ?? null} projects={projects ?? null} />;
  }
  return (
    <>
      <InspectorHeader breadcrumb="Memory" />
      <InspectorBody>
        {memories.error && !memories.data ? (
          <ErrorRow message="Couldn't load this memory." detail={memories.error} onRetry={() => void memories.reload()} />
        ) : !memories.data ? (
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-6 w-11/12" />
            <Skeleton className="h-6 w-2/3" />
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : (
          <EmptyState size="section" title="This memory was forgotten." />
        )}
      </InspectorBody>
    </>
  );
}
