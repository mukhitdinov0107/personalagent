"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Ellipsis, Trash } from "lucide-react";
import { Button, IconButton } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/Menu";
import { Segmented } from "@/components/ui/Segmented";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { EmptyState } from "@/components/ui/States";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx } from "@/components/ui/utils";
import { useData } from "@/lib/client";
import { alwaysIds } from "@/lib/memory-rules";
import type { Memory, MemoryType, Project } from "@/lib/types";
import { levelOf, MEMORIES_URL, memoryText, WEIGHT_OPTIONS, WEIGHT_VALUE } from "@/app/memory/_components/memory";
import { updateProject } from "./actions";
import { InlineText } from "@/components/ui/InlineText";
import { ROW_ACTIONS } from "./layout";
import { monthDay } from "./OverviewTab";
import { DECISION_TYPES } from "./project";
import { createMemory, removeMemory, updateMemory } from "./workspace";

const TYPES = Object.keys(DECISION_TYPES) as MemoryType[];
const FILTERS = ["all", ...TYPES] as const;
type Filter = (typeof FILTERS)[number];

/**
 * Decisions (§5.6, renamed from Strategy): an inline composer, a type filter, a chronological log
 * edited in place, then the project's notes as one long-form field. The assistant reads all of it.
 */
export function DecisionsTab({ project: p, memories }: { project: Project; memories: Memory[] }) {
  const [text, setText] = useState("");
  const [type, setType] = useState<MemoryType>("decision");
  const [filter, setFilter] = useState<Filter>("all");
  const kept = memories.filter((m) => (TYPES as string[]).includes(m.type));
  const shown = kept.filter((m) => filter === "all" || m.type === filter);
  // Always is decided over every memory (lib/memory-rules), as on /memory; this project's rows,
  // with their unsaved edits, stand in for their copies in the full list.
  const all = useData<Memory[]>(MEMORIES_URL).data;
  const always = useMemo(() => {
    const rows = new Map((all ?? []).map((m) => [m.id, m]));
    for (const m of memories) rows.set(m.id, m);
    return alwaysIds([...rows.values()]);
  }, [all, memories]);

  const add = () => {
    const content = text.trim();
    if (!content) return;
    createMemory(p.id, { type, content });
    setText("");
  };

  return (
    <>
      <form
        className="flex items-center gap-2 max-md:flex-wrap"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Input
          aria-label="Record a decision or lesson"
          placeholder="Record a decision or lesson…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="flex-1 max-md:basis-full"
        />
        {/* "Type ▾" (§5.6): a ghost menu trigger with its chevron, so it reads as a choice, not a caption. */}
        <Menu
          label="Type"
          placement="bottom-end"
          trigger={
            <Button
              variant="ghost"
              aria-label={`Type: ${DECISION_TYPES[type].label}`}
              // On phones its label sits on the gutter, with Add at the far end of the row.
              className="max-md:mr-auto max-md:-ml-4"
            >
              {DECISION_TYPES[type].label}
              <Icon icon={ChevronDown} size={12} className="-mr-0.5 text-fg-3" />
            </Button>
          }
        >
          {TYPES.map((t) => (
            <MenuItem key={t} checked={type === t} onSelect={() => setType(t)}>
              {DECISION_TYPES[t].label}
            </MenuItem>
          ))}
        </Menu>
        <Button variant="primary" type="submit" disabled={!text.trim()}>
          Add
        </Button>
      </form>

      {kept.length === 0 ? (
        <EmptyState
          size="section"
          className="mt-4"
          title="Record key decisions and lessons. The assistant reads them when advising on this project."
        />
      ) : (
        <>
          <Segmented
            label="Show"
            size="sm"
            className="mt-6"
            fit="content"
            value={filter}
            onChange={setFilter}
            options={FILTERS.map((f) => ({
              value: f,
              label: f === "all" ? "All" : DECISION_TYPES[f].plural,
              // No zeros, as on every status switcher: an empty type reads as just its name.
              count: (f === "all" ? kept.length : kept.filter((m) => m.type === f).length) || undefined,
            }))}
          />
          {shown.length === 0 ? (
            <EmptyState size="section" className="mt-3" title="Nothing of this type yet." />
          ) : (
            <ul aria-label="Decisions and lessons" className="mt-3 flex flex-col">
              {shown.map((m) => (
                <DecisionRow key={m.id} memory={m} always={always.has(m.id)} />
              ))}
            </ul>
          )}
        </>
      )}

      <section aria-labelledby="project-notes" className="mt-10">
        <SectionHeader id="project-notes" title="Notes" />
        <InlineText
          key={`notes-${p.id}`}
          value={p.notes ?? ""}
          label="Project notes"
          placeholder="Strategy, hypotheses, anything the assistant should know…"
          onSave={(notes) => void updateProject(p, { notes: notes.trim() || null })}
          className="max-w-[68ch] text-reading text-fg max-md:text-input-touch"
        />
      </section>
    </>
  );
}

/**
 * The Always mark: a 6px --fg-2 dot (§5.6), never between words, where it would read as "·". It
 * marks the memories read on every turn (alwaysIds), so a decision is Always here exactly when
 * it is on /memory.
 */
function ImportantDot({ className }: { className?: string }) {
  return (
    <Tooltip label="Always considered">
      <span
        role="img"
        aria-label="Always considered"
        className={cx("size-1.5 shrink-0 rounded-full bg-fg-2 before:absolute before:-inset-2", className)}
      />
    </Tooltip>
  );
}

function DecisionRow({ memory: m, always: important }: { memory: Memory; always: boolean }) {
  const weight = levelOf(m.importance);
  return (
    <li className="group/row relative -mx-2 grid grid-cols-[56px_88px_minmax(0,1fr)_28px] items-start gap-x-3 rounded-md px-2 py-1.5 hover:bg-hover max-md:grid-cols-[minmax(0,1fr)_32px] max-md:py-2">
      {/* Desktop: a hanging marker in the left gutter, level with the first line. */}
      {important && <ImportantDot className="absolute top-[13px] -left-3 max-md:hidden" />}
      <time className="pt-0.5 text-meta text-fg-3 tabular max-md:hidden">{monthDay(m.created_at)}</time>
      <span className="pt-0.5 text-meta text-fg-3 max-md:hidden">{DECISION_TYPES[m.type]?.label}</span>
      <div className="min-w-0">
        {/* Phone: the marker leads the meta line, before the date. */}
        <p className="hidden items-center gap-1.5 text-meta text-fg-3 max-md:flex">
          {important && <ImportantDot className="relative" />}
          {monthDay(m.created_at)}
          <span>{DECISION_TYPES[m.type]?.label}</span>
        </p>
        {/* In the second person, as /memory shows it (memoryText); it saves only what the person edits. */}
        <InlineText
          key={`memory-${m.id}`}
          value={memoryText(m)}
          label={`${DECISION_TYPES[m.type]?.label ?? "Note"} from ${monthDay(m.created_at)}`}
          onSave={(content) => content.trim() && updateMemory(m, { content: content.trim() })}
          className="text-body text-fg max-md:text-input-touch"
        />
      </div>
      <span className={ROW_ACTIONS}>
        <Menu
          label="Decision actions"
          placement="bottom-end"
          trigger={<IconButton icon={Ellipsis} label="Decision actions" className="-mt-1 max-md:mt-0" />}
        >
          <MenuLabel>Type</MenuLabel>
          {TYPES.map((t) => (
            <MenuItem key={t} checked={m.type === t} onSelect={() => m.type !== t && updateMemory(m, { type: t })}>
              {DECISION_TYPES[t].label}
            </MenuItem>
          ))}
          <MenuSeparator />
          {/* Weight, in Memory's words and values, set here as it is on /memory. */}
          <MenuLabel>Weight</MenuLabel>
          {WEIGHT_OPTIONS.map((o) => (
            <MenuItem
              key={o.value}
              checked={weight === o.value}
              onSelect={() => weight !== o.value && updateMemory(m, { importance: WEIGHT_VALUE[o.value] })}
            >
              {o.label}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem icon={Trash} destructive onSelect={() => removeMemory(m)}>
            Delete
          </MenuItem>
        </Menu>
      </span>
    </li>
  );
}

