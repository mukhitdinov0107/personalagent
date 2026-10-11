"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { BookBookmark, Check, ChevronDown, Ellipsis, PenLine, Search, Trash, X } from "lucide-react";
import { EntityForm, type Field } from "@/components/EntityForm";
import { usePageCommands } from "@/components/shell/CommandPalette";
import { openPanel } from "@/components/shell/Inspector";
import { Button, IconButton, type ButtonProps } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { AreaDot, Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/Menu";
import { HeaderBar, Readout } from "@/components/ui/PageHeader";
import { GroupHeader } from "@/components/ui/SectionHeader";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import { useShortcut } from "@/lib/keys";
import { alwaysIds } from "@/lib/memory-rules";
import { MEMORY_TYPES, type Course, type Memory, type MemoryType, type Project } from "@/lib/types";
import { usePhone } from "@/lib/usePhone";
import {
  confirmedDay,
  confirmMemory,
  forgetMemories,
  forgetMemory,
  groupMemories,
  memoryText,
  relinkMemories,
  SORT_LABEL,
  sortMemories,
  sourceLabel,
  TYPE_EMPTY,
  TYPE_LABEL,
  useMemoryData,
  useOpenMemory,
  weightOf,
  WEIGHT_LABEL,
  WEIGHT_OPTIONS,
  WEIGHT_VALUE,
  type MemoryGroup,
  type SortKey,
} from "./memory";

/** Rows a group shows before "Show N more" (all of them while searching or filtering). */
const GROUP_CAP = 5;

/** The words come first, so the form opens on the one field that has to be filled; type and weight have defaults. */
const ADD_FIELDS: Field[] = [
  {
    name: "content",
    label: "What should the assistant remember?",
    type: "textarea",
    required: true,
    placeholder: "I do my best deep work 08:00–11:00. Evenings are for light tasks.",
  },
  {
    name: "type",
    label: "Type",
    type: "select",
    required: true,
    half: true,
    options: MEMORY_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] })),
  },
  {
    name: "importance",
    label: "Weight",
    type: "select",
    required: true,
    half: true,
    options: WEIGHT_OPTIONS.map((o) => ({ value: WEIGHT_VALUE[o.value], label: o.label })),
  },
];

/** Defaults: a preference, useful, added by you. */
const ADD_INITIAL = { type: "preference", importance: WEIGHT_VALUE.useful, source: "user" };

// ---------- Rows ----------

const ROW_GRID = "grid grid-cols-[104px_minmax(0,1fr)_88px_132px_32px] gap-x-3 max-md:grid-cols-[minmax(0,1fr)_44px] max-md:gap-x-1";

/**
 * Weight as a graded word: Always carries a 6px dot and --fg-2, Useful and Minor recede to --fg-3.
 * Not a ProgressPie: that glyph means progress (§2.10), and a full one reads as a selected radio.
 * In the desktop column every word keeps the dot's slot, so the words line up; inline on a phone
 * only Always has one.
 */
function Weight({ m, always, column = false, className }: { m: Memory; always: boolean; column?: boolean; className?: string }) {
  const w = weightOf(m, always);
  return (
    <span className={cx("flex items-center gap-1.5", w === "always" ? "text-fg-2" : "text-fg-3", className)}>
      {(w === "always" || column) && (
        <span aria-hidden className={cx("size-1.5 shrink-0 rounded-full", w === "always" ? "bg-fg-2" : "bg-transparent")} />
      )}
      {WEIGHT_LABEL[w]}
    </span>
  );
}

function RowMenu({ m, openId }: { m: Memory; openId: number | null }) {
  return (
    <Menu
      label="Memory actions"
      placement="bottom-end"
      trigger={<IconButton icon={Ellipsis} label="Memory actions" />}
    >
      <MenuItem icon={PenLine} onSelect={() => openPanel("memory", m.id)}>
        Edit
      </MenuItem>
      <MenuItem icon={Check} onSelect={() => void confirmMemory(m)}>
        Still true
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={Trash} destructive onSelect={() => forgetMemory(m, openId)}>
        Forget
      </MenuItem>
    </Menu>
  );
}

/**
 * One memory (§5.13): type, content, weight, source and the day it was last confirmed, then ⋯.
 * The hairline belongs to the li, so it spans the text column exactly; the hover and selected
 * fill hang 12px out on the inner grid, as Review's tables do.
 */
function MemoryRow({ m, always, openId, now }: { m: Memory; always: boolean; openId: number | null; now: Date | null }) {
  const selected = openId === m.id;
  const meta = now ? `${sourceLabel(m.source)}, ${confirmedDay(m.last_confirmed, now)}` : sourceLabel(m.source);
  return (
    <li aria-current={selected || undefined} className="border-b border-line first:border-t">
      <div
        className={cx(
          ROW_GRID,
          "-mx-3 items-start rounded-md pr-1 pl-3 transition-colors duration-150 hover:duration-0",
          selected ? "bg-selected" : "hover:bg-hover",
        )}
      >
        <button
          type="button"
          onClick={() => openPanel("memory", m.id)}
          className={cx(
            "col-span-4 grid grid-cols-subgrid items-start py-2.5 text-left max-md:col-span-1 max-md:flex max-md:flex-col max-md:gap-0.5 max-md:py-3",
            // It reaches back over the row's 12px inset (its subgrid items stay put: the margin and
            // padding cancel), so the ring wraps the row's fill instead of the type label's text.
            "-ml-3 rounded-md pl-3 focus-ring-inset",
          )}
        >
          <span className="pt-px text-ui text-fg-3 max-md:hidden">{TYPE_LABEL[m.type] ?? m.type}</span>
          <span className="flex min-w-0 items-center gap-3 text-meta text-fg-3 md:hidden">
            <span>{TYPE_LABEL[m.type] ?? m.type}</span>
            <Weight m={m} always={always} />
            <span className="truncate">{meta}</span>
          </span>
          <span className="line-clamp-2 text-body text-fg max-md:text-touch">{memoryText(m)}</span>
          <span className="pt-px max-md:hidden">
            <Weight m={m} always={always} column className="text-ui" />
          </span>
          <span className="truncate pt-0.5 text-right text-meta text-fg-3 max-md:hidden">{meta}</span>
        </button>
        <span className="flex h-10 items-center justify-end max-md:h-auto max-md:self-stretch">
          <RowMenu m={m} openId={openId} />
        </span>
      </div>
    </li>
  );
}

// ---------- Groups ----------

function RelinkMenu({ group, courses, projects }: { group: MemoryGroup; courses: Course[] | null; projects: Project[] | null }) {
  return (
    <Menu label={`Re-link ${group.label}`} placement="bottom-end" trigger={<Button variant="ghost" size="sm">Re-link</Button>}>
      {courses && courses.length > 0 && <MenuLabel>Courses</MenuLabel>}
      {courses?.map((c) => (
        <MenuItem key={`c${c.id}`} onSelect={() => relinkMemories(group.memories, { course_id: c.id, project_id: null }, c.code ?? c.name)}>
          {c.code ?? c.name}
        </MenuItem>
      ))}
      {projects && projects.length > 0 && <MenuLabel>Projects</MenuLabel>}
      {projects?.map((p) => (
        <MenuItem key={`p${p.id}`} onSelect={() => relinkMemories(group.memories, { course_id: null, project_id: p.id }, p.name)}>
          {p.name}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onSelect={() => relinkMemories(group.memories, { course_id: null, project_id: null }, null)}>Not linked</MenuItem>
    </Menu>
  );
}

function Group({
  group,
  sorted,
  capped,
  always,
  openId,
  now,
  courses,
  projects,
}: {
  group: MemoryGroup;
  sorted: Memory[];
  capped: boolean;
  /** The memories read on every turn, marked Always. */
  always: ReadonlySet<number>;
  openId: number | null;
  now: Date | null;
  courses: Course[] | null;
  projects: Project[] | null;
}) {
  const [all, setAll] = useState(false);
  // An open memory is never hidden behind "Show more".
  const openIndex = sorted.findIndex((m) => m.id === openId);
  const limit = !capped || all ? sorted.length : Math.max(GROUP_CAP, openIndex + 1);
  const shown = sorted.slice(0, limit);
  const more = sorted.length - shown.length;
  const removed = group.orphan === "course" ? "Course removed" : group.orphan === "project" ? "Project removed" : null;
  return (
    <section aria-label={group.label} className="mt-6 first:mt-0">
      <GroupHeader
        title={group.label}
        count={sorted.length}
        // The dot starts on the content edge with the label after it, as area groups do on Tasks and Goals.
        leading={group.area ? <AreaDot area={group.area} size={8} /> : undefined}
        action={
          removed ? (
            <span className="flex items-center gap-1">
              <span className="mr-1 text-meta text-fg-3 max-md:hidden">{removed}</span>
              <RelinkMenu group={group} courses={courses} projects={projects} />
              <Button variant="ghost" size="sm" onClick={() => forgetMemories(group.memories, group.label, openId)}>
                Forget all {group.memories.length}
              </Button>
            </span>
          ) : undefined
        }
      />
      <ul className="flex flex-col">
        {shown.map((m) => (
          <MemoryRow key={m.id} m={m} always={always.has(m.id)} openId={openId} now={now} />
        ))}
      </ul>
      {more > 0 && (
        <Button variant="ghost" size="sm" className="mt-1 -ml-2.5" onClick={() => setAll(true)}>
          Show {more} more
        </Button>
      )}
    </section>
  );
}

function ListSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-6">
      {[3, 2].map((n, g) => (
        <div key={g}>
          <Skeleton className="mb-2 h-4 w-24" />
          <div className="border-t border-line">
            {Array.from({ length: n }, (_, i) => (
              <div key={i} className="border-b border-line">
                <div className={cx(ROW_GRID, "-mx-3 items-center py-3 pr-1 pl-3")}>
                  <Skeleton className="h-3.5 w-16 max-md:hidden" />
                  <Skeleton className="h-4 w-11/12" />
                  <Skeleton className="h-3.5 w-14 max-md:hidden" />
                  <Skeleton className="ml-auto h-3 w-20 max-md:hidden" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------- Filters ----------

/** "Type: All" as a Menu trigger; the Menu's ref, ARIA state and handlers pass through to the button. */
function FilterTrigger({ label, value, ...props }: { label: string; value: string } & Omit<ButtonProps, "children">) {
  return (
    <Button {...props} variant="ghost" size="sm">
      <span className="text-fg-3">{label}</span>
      <span className="text-fg">{value}</span>
      <Icon icon={ChevronDown} size={12} className="text-fg-3" />
    </Button>
  );
}

/**
 * `/memory` (§5.13): audit and correct what the assistant believes. Document width; memories in
 * a hairline table grouped by what they are about (You, each project, each course), with links
 * to removed courses called out. Rows open the Inspector; ⋯ has Edit, Still true and Forget.
 */
export function MemoryView() {
  const { memories, courses, projects } = useMemoryData();
  const data = memories.data;
  const openId = useOpenMemory();
  const now = useNow(60_000);
  const [type, setType] = useState<MemoryType | "all">("all");
  const [sort, setSort] = useState<SortKey>("important");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const phone = usePhone();
  const searchRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);

  // The palette's "Add memory" from another page arrives as ?new=memory. Read after the router has
  // settled the URL, then dropped so Back and a reload don't reopen the form.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("new") !== "memory") return;
      params.delete("new");
      const rest = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
      setAdding(true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const openSearch = () => {
    setSearching(true);
    requestAnimationFrame(() => searchRef.current?.focus());
  };
  useShortcut("page", "n", () => setAdding(true), { label: "Add memory" });
  useShortcut("page", "/", openSearch, { label: "Search memories", enabled: Boolean(data?.length) });
  usePageCommands([{ id: "create:memory", group: "Create", label: "Add memory", icon: BookBookmark, kbd: "n", run: () => setAdding(true) }]);

  const counts = useMemo(() => {
    const map = new Map<MemoryType, number>();
    for (const m of data ?? []) map.set(m.type, (map.get(m.type) ?? 0) + 1);
    return map;
  }, [data]);
  // What the assistant reads on every turn (lib/memory-rules): memories about you weighted Always, up
  // to the limit. The rows mark these and the readout counts them; course facts come in only when a
  // message or the coming days touch the course.
  const always = useMemo(() => alwaysIds(data ?? []), [data]);

  const q = query.trim().toLowerCase();
  const groups = useMemo(() => groupMemories(data ?? [], courses ?? null, projects ?? null), [data, courses, projects]);
  const visible = groups
    .map((g) => ({
      group: g,
      sorted: sortMemories(
        g.memories.filter(
          (m) =>
            (type === "all" || m.type === type) &&
            // The words as shown match ("you prefer"), and so do the stored ones.
            (!q ||
              memoryText(m).toLowerCase().includes(q) ||
              m.content.toLowerCase().includes(q) ||
              g.label.toLowerCase().includes(q) ||
              (TYPE_LABEL[m.type] ?? "").toLowerCase().includes(q)),
        ),
        sort,
      ),
    }))
    .filter((g) => g.sorted.length);
  const filtered = type !== "all" || Boolean(q);

  // Esc, the field's × and the no-match Clear search all remove the control that has focus, so
  // focus goes back to the Search button instead of falling to the page.
  const closeSearch = () => {
    setQuery("");
    setSearching(false);
    requestAnimationFrame(() => searchButtonRef.current?.focus());
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    if (query) setQuery("");
    else closeSearch();
  };

  let body;
  if (!data && memories.error) {
    body = <ErrorRow message="Couldn't load memories." detail={memories.error} onRetry={() => void memories.reload()} />;
  } else if (!data) {
    body = <ListSkeleton />;
  } else if (!data.length) {
    body = (
      <EmptyState
        icon={BookBookmark}
        title="Nothing remembered yet."
        body="The assistant saves preferences, decisions and lessons as you talk. You can add one too."
        action={
          <Button kbd="n" onClick={() => setAdding(true)}>
            Add memory
          </Button>
        }
      />
    );
  } else if (!visible.length) {
    body = q ? (
      <EmptyState
        size="section"
        title={`No memories match “${query.trim()}”.`}
        action={
          <Button variant="ghost" size="sm" onClick={closeSearch}>
            Clear search
          </Button>
        }
      />
    ) : (
      <EmptyState size="section" title={type === "all" ? "No memories." : TYPE_EMPTY[type]} />
    );
  } else {
    body = (
      <div>
        {visible.map(({ group, sorted }) => (
          <Group
            key={group.key}
            group={group}
            sorted={sorted}
            capped={!filtered}
            always={always}
            openId={openId}
            now={now}
            courses={courses ?? null}
            projects={projects ?? null}
          />
        ))}
      </div>
    );
  }

  const typeValue = type === "all" ? "All" : TYPE_LABEL[type];
  return (
    <>
      <HeaderBar
        title="Memory"
        // The title lines up with the 720px column below.
        width="document"
        readouts={
          data && data.length > 0 ? (
            <>
              <Readout value={data.length} label={data.length === 1 ? "memory" : "memories"} />
              <Readout value={always.size} label="always considered" />
            </>
          ) : undefined
        }
        // On a phone the bar collapses: Search moves to the filter row and Add memory to the top
        // bar's ⋯ (the create:memory command), so the filters start right under the top bar.
        phoneActions={false}
        actions={
          <>
            {data && data.length > 0 && <IconButton ref={searchButtonRef} icon={Search} label="Search" kbd="/" onClick={openSearch} />}
            <Button variant="primary" kbd="n" onClick={() => setAdding(true)}>
              Add memory
            </Button>
          </>
        }
      />
      <div className="px-8 pt-6 pb-16 max-lg:px-6 max-md:px-4 max-md:pt-4">
        <div className="mx-auto w-full max-w-180">
          {data && data.length > 0 && (
            <div className="mb-4 flex min-h-8 flex-wrap items-center gap-x-1 gap-y-2 max-md:mb-1">
              <Menu label="Filter by type" trigger={<FilterTrigger label="Type" value={typeValue} className="-ml-2.5" />}>
                <MenuItem checked={type === "all"} hint={String(data.length)} onSelect={() => setType("all")}>
                  All
                </MenuItem>
                <MenuSeparator />
                {MEMORY_TYPES.filter((t) => counts.get(t)).map((t) => (
                  <MenuItem key={t} checked={type === t} hint={String(counts.get(t))} onSelect={() => setType(t)}>
                    {TYPE_LABEL[t]}
                  </MenuItem>
                ))}
              </Menu>
              <Menu label="Sort" trigger={<FilterTrigger label="Sort" value={SORT_LABEL[sort]} />}>
                {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
                  <MenuItem key={k} checked={sort === k} onSelect={() => setSort(k)}>
                    {SORT_LABEL[k]}
                  </MenuItem>
                ))}
              </Menu>
              {(searching || query) && (
                <span className="ml-auto flex w-60 min-w-0 items-center gap-1 max-md:order-first max-md:w-full">
                  <Input
                    ref={searchRef}
                    type="search"
                    data-page-search=""
                    aria-label="Search memories"
                    placeholder="Search memories"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={onSearchKey}
                    onBlur={(e) => {
                      // Leaving an empty field folds it back to the header's Search button.
                      if (!e.currentTarget.value) setSearching(false);
                    }}
                    className="min-w-0 flex-1 [&::-webkit-search-cancel-button]:appearance-none"
                  />
                  {query && <IconButton icon={X} label="Clear search" onClick={closeSearch} />}
                </span>
              )}
              {phone && !(searching || query) && (
                <IconButton ref={searchButtonRef} icon={Search} label="Search" className="ml-auto -mr-2" onClick={openSearch} />
              )}
            </div>
          )}
          {body}
        </div>
      </div>
      {adding && (
        <EntityForm
          table="memories"
          title="Add memory"
          submitLabel="Add memory"
          fields={ADD_FIELDS}
          initial={ADD_INITIAL}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}
