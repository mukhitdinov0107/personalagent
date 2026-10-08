"use client";

import { useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  CalendarDays,
  CircleCheck,
  Copy,
  Ellipsis,
  Flag,
  Info,
  MessageSquare,
  PenLine,
  Play,
  Plus,
  RotateCw,
  Search,
  SlidersHorizontal,
  SquarePen,
  Trash,
} from "lucide-react";
import { ChartsKit } from "@/components/charts/ChartsKit";
import { useShell } from "@/components/shell/useShell";
import { ApprovalBanner } from "@/components/today/ApprovalBanner";
import { DaySpine } from "@/components/today/DaySpine";
import { NowBlock, NowBlockSkeleton, useNowTaskId } from "@/components/today/NowBlock";
import { Badge } from "@/components/ui/Badge";
import { Button, IconButton, SplitButton } from "@/components/ui/Button";
import { Combobox } from "@/components/ui/Combobox";
import { DateInput, MiniMonth } from "@/components/ui/DateInput";
import { ConfirmDialog, Dialog } from "@/components/ui/Dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/Field";
import {
  AreaDot,
  HealthDot,
  Icon,
  KindGlyph,
  Mark,
  StagePie,
  StatusCircle,
  stageLabel,
  type ContentStage,
} from "@/components/ui/glyphs";
import { AREAS } from "@/lib/area";
import { useData } from "@/lib/client";
import { useShortcut } from "@/lib/keys";
import type { Snapshot } from "@/lib/snapshot";
import { HeatGrid, type HeatCell, type HeatLevel } from "@/components/ui/HeatGrid";
import { Kbd, KbdSequence } from "@/components/ui/Kbd";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/Menu";
import { HeaderBar, Readout, SubBar } from "@/components/ui/PageHeader";
import { Popover } from "@/components/ui/Popover";
import { BulletBar, LevelPips, ProgressBar, ProgressPie } from "@/components/ui/Progress";
import { PropertyRow } from "@/components/ui/PropertyRow";
import { GroupHeader, SectionHeader, useCollapsed } from "@/components/ui/SectionHeader";
import { Segmented } from "@/components/ui/Segmented";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { KpiStrip, StatLine } from "@/components/ui/Stats";
import { Switch } from "@/components/ui/Switch";
import { Tabs } from "@/components/ui/Tabs";
import { toast } from "@/components/ui/Toast";
import { Tooltip } from "@/components/ui/Tooltip";

// Fixed sample data so server and client render the same thing.
const TODAY = "2026-10-08";

type Part = "all" | "controls" | "overlays" | "data" | "charts" | "glyphs" | "live";
const PARTS: { value: Part; label: string }[] = [
  { value: "all", label: "All" },
  { value: "controls", label: "Controls" },
  { value: "overlays", label: "Overlays" },
  { value: "data", label: "Data" },
  { value: "charts", label: "Charts" },
  { value: "glyphs", label: "Glyphs" },
  { value: "live", label: "Live" },
];

/** A labelled specimen. */
function Spec({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <p className="mb-2 text-meta text-fg-3">{label}</p>
      {children}
    </div>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="mt-10 first:mt-6">
      <SectionHeader title={title} count={count} />
      <div className="flex flex-col gap-6">{children}</div>
    </section>
  );
}

const Row = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-3">{children}</div>
);

// ---------- Controls ----------

function Buttons() {
  const [loading, setLoading] = useState(false);
  const variants = ["primary", "secondary", "ghost", "danger", "danger-solid"] as const;
  const sizes = ["sm", "md", "lg", "xl"] as const;
  return (
    <Section title="Buttons">
      <Spec label="Variants by size: sm 28, md 32, lg 44, xl 48. Below 768px every size is at least 44 tall.">
        <div className="grid grid-cols-[repeat(4,max-content)] items-center gap-3 max-md:grid-cols-2">
          {variants.flatMap((v) =>
            sizes.map((s) => (
              <Button key={`${v}-${s}`} variant={v} size={s}>
                {v === "danger" || v === "danger-solid" ? "Delete task" : "Start 50 min"}
              </Button>
            )),
          )}
        </div>
      </Spec>
      <Spec label="Default size (md on desktop, 44px on touch), icon, kbd, loading, disabled">
        <Row>
          <Button variant="primary" icon={Play} kbd="f">
            Start 45 min
          </Button>
          <Button icon={SquarePen} kbd="c">
            New task
          </Button>
          <Button variant="ghost" icon={ArrowRight} kbd="t">
            Not today
          </Button>
          <Button
            variant="primary"
            loading={loading}
            onClick={() => {
              setLoading(true);
              window.setTimeout(() => setLoading(false), 2000);
            }}
          >
            Save event
          </Button>
          <Button disabled>Import syllabus</Button>
        </Row>
      </Spec>
      <Spec label="IconButton: sm, md, lg, secondary; hover for the tooltip">
        <Row>
          <IconButton icon={Search} label="Search" kbd="/" size="sm" />
          <IconButton icon={SlidersHorizontal} label="Display" size="md" />
          <IconButton icon={Plus} label="New task" kbd="c" size="lg" />
          <IconButton icon={Ellipsis} label="More" variant="secondary" />
          <IconButton icon={Trash} label="Delete" disabled />
        </Row>
      </Spec>
      <Spec label="SplitButton">
        <Row>
          <SplitButton
            variant="primary"
            kbd="n"
            menuLabel="More ways to log"
            onClick={() => toast("Logged workout")}
            menu={
              <>
                <MenuItem onSelect={() => toast("Weigh-in")}>Weigh-in</MenuItem>
                <MenuItem onSelect={() => toast("Log meals")}>Log meals</MenuItem>
              </>
            }
          >
            Log workout
          </SplitButton>
          <SplitButton
            kbd="t"
            menuLabel="More ways to defer"
            onClick={() => toast("Not today. Deferred 5× now.")}
            menu={
              <>
                <MenuItem>This weekend</MenuItem>
                <MenuItem>Next week</MenuItem>
                <MenuItem icon={CalendarDays}>Pick a date…</MenuItem>
              </>
            }
          >
            Not today
          </SplitButton>
        </Row>
      </Spec>
    </Section>
  );
}

function Keys() {
  return (
    <Section title="Kbd">
      <Row>
        <Kbd combo="c" />
        <Kbd combo="mod+k" />
        <Kbd combo="mod+shift+enter" />
        <Kbd combo="mod+backspace" />
        <Kbd combo="escape" />
        <Kbd combo="up" />
        <Kbd combo="g t" />
        <KbdSequence combos={["g", "h"]} />
        <span className="rounded-md bg-primary px-2 py-1 text-on-primary">
          <Kbd combo="mod+enter" tone="solid" />
        </span>
      </Row>
    </Section>
  );
}

const PROJECTS = [
  { value: 1, label: "ZamonPrep", leading: <AreaDot area="copper" />, keywords: "startup" },
  { value: 2, label: "AI Engineering", leading: <AreaDot area="violet" /> },
  { value: 3, label: "University", leading: <AreaDot area="sea" /> },
  { value: 4, label: "YouTube", leading: <AreaDot area="rose" /> },
  { value: 5, label: "Fitness", leading: <AreaDot area="moss" /> },
  { value: 6, label: "Personal", leading: <AreaDot area="slate" /> },
  { value: 7, label: "CSC 263", leading: <AreaDot area="sea" />, keywords: "csc263" },
  { value: 8, label: "MAT 223", leading: <AreaDot area="sea" />, keywords: "mat223" },
];
const PRIORITIES = [
  { value: 1, label: "Critical" },
  { value: 2, label: "High" },
  { value: 3, label: "Medium" },
  { value: 4, label: "Low" },
  { value: 5, label: "Someday" },
];

function Fields() {
  const [title, setTitle] = useState("Email Prof. Lee");
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState("in_progress");
  const [due, setDue] = useState<string | null>("2026-10-12");
  const [project, setProject] = useState<number | null>(1);
  const [priority, setPriority] = useState(2);
  return (
    <Section title="Fields">
      <div className="grid grid-cols-2 gap-x-6 gap-y-5 max-md:grid-cols-1">
        <Field label="Title" hint="What you'll see in lists.">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="ICS URL" error="Use an https or webcal link.">
          <Input defaultValue="ftp://calendar" />
        </Field>
        <Field label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Add a description…" />
        </Field>
        <div className="flex flex-col gap-5">
          <Field label="Status">
            <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="todo">To do</option>
              <option value="in_progress">In progress</option>
              <option value="done">Done</option>
            </NativeSelect>
          </Field>
          <Field label="Deadline" hint="Try “fri”, “in 3 days” or “oct 19”.">
            <DateInput value={due} onChange={setDue} />
          </Field>
        </div>
        <Field label="Disabled">
          <Input disabled placeholder="Assistant offline" />
        </Field>
      </div>
      <Spec label="Combobox: 5 options; 8 options add search">
        <Row>
          <Combobox label="Priority" value={priority} options={PRIORITIES} onChange={setPriority} />
          <Combobox
            label="Project"
            value={project}
            options={PROJECTS}
            onChange={setProject}
            searchPlaceholder="Find a project"
          />
          <Combobox label="Course" value={null as number | null} options={PROJECTS.slice(6)} onChange={() => {}} />
        </Row>
      </Spec>
      <Spec label="MiniMonth: neutral today, and the Calendar rail's accent today">
        <Row>
          <MiniMonth value={due} onChange={setDue} />
          <MiniMonth value={null} onChange={() => {}} accentToday />
        </Row>
      </Spec>
    </Section>
  );
}

function Choices() {
  const [range, setRange] = useState<"7" | "30" | "90">("30");
  const [free, setFree] = useState<"cal" | "30" | "60" | "120" | "240">("cal");
  const [energy, setEnergy] = useState<"low" | "medium" | "high" | null>(null);
  const [view, setView] = useState<"next" | "today" | "upcoming" | "projects" | "logbook">("next");
  const [tab, setTab] = useState("overview");
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  return (
    <Section title="Segmented, Tabs, Switch">
      <Spec label="Segmented md with counts, sm, fit content with a hint, allowUnset (click the selected option to clear it)">
        <div className="flex flex-col items-start gap-3">
          <Segmented
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: "next", label: "Up next", count: 10 },
              { value: "today", label: "Today", count: 3 },
              { value: "upcoming", label: "Upcoming" },
              { value: "projects", label: "Projects" },
              { value: "logbook", label: "Logbook" },
            ]}
          />
          <Segmented
            label="Range"
            size="sm"
            value={range}
            onChange={setRange}
            options={[
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
              { value: "90", label: "90 days" },
            ]}
          />
          <Segmented
            label="Free time"
            fit="content"
            value={free}
            onChange={setFree}
            options={[
              { value: "cal", label: "Calendar", hint: "47m" },
              { value: "30", label: "30m" },
              { value: "60", label: "1h" },
              { value: "120", label: "2h" },
              { value: "240", label: "4h" },
            ]}
          />
          <div className="flex items-center gap-3">
            <Segmented
              label="Energy"
              allowUnset
              value={energy}
              onChange={setEnergy}
              options={[
                { value: "low", label: "Low" },
                { value: "medium", label: "Medium" },
                { value: "high", label: "High" },
              ]}
            />
            <span className="text-ui text-fg-3">{energy ? `Energy ${energy}` : "Not set"}</span>
          </div>
        </div>
      </Spec>
      <Spec label="Tabs (inside a SubBar on pages)">
        <div className="border-b border-line">
          <Tabs
            label="Project sections"
            value={tab}
            onChange={setTab}
            items={[
              { value: "overview", label: "Overview" },
              { value: "tasks", label: "Tasks", count: 12 },
              { value: "metrics", label: "Metrics" },
              { value: "experiments", label: "Experiments", count: 2 },
              { value: "decisions", label: "Decisions" },
            ]}
          />
        </div>
      </Spec>
      <Spec label="Switch: on, off, disabled">
        <Row>
          <Switch checked={on} onChange={setOn} label="Create more" />
          <Switch checked={off} onChange={setOff} label="All day" />
          <Switch checked disabled onChange={() => {}} label="Locked" />
          <label className="flex items-center gap-2 text-ui text-fg-2">
            <Switch checked={off} onChange={setOff} aria-labelledby="kit-switch-label" />
            <span id="kit-switch-label">Desktop notifications</span>
          </label>
        </Row>
      </Spec>
    </Section>
  );
}

// ---------- Overlays ----------

function Overlays() {
  const [form, setForm] = useState(false);
  const [weighIn, setWeighIn] = useState(false);
  const [day, setDay] = useState<string | null>(TODAY);
  const [weight, setWeight] = useState("");
  const [wide, setWide] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const clearAttempts = useRef(0);
  const [name, setName] = useState("");
  const [more, setMore] = useState(false);
  const [checked, setChecked] = useState(true);
  return (
    <Section title="Menu, Popover, Tooltip, Dialog">
      <Spec label="Menu: arrows, type-ahead, item letters, Esc">
        <Row>
          <Menu label="Task actions" trigger={<IconButton icon={Ellipsis} label="Task actions" variant="secondary" />}>
            <MenuItem icon={PenLine} onSelect={() => toast("Opened")}>
              Open
            </MenuItem>
            <MenuItem icon={Play} kbd="f" onSelect={() => toast("Focus started")}>
              Start focus
            </MenuItem>
            <MenuItem icon={ArrowRight} kbd="t" onSelect={() => toast("Not today. Deferred 5× now.")}>
              Not today
            </MenuItem>
            <MenuItem icon={CalendarDays} kbd="s">
              Schedule…
            </MenuItem>
            <MenuSeparator />
            <MenuLabel>Display</MenuLabel>
            <MenuItem checked={checked} keepOpen onSelect={() => setChecked((c) => !c)}>
              Show estimates
            </MenuItem>
            <MenuItem disabled>Break it down</MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={Trash}
              kbd="mod+backspace"
              destructive
              onSelect={() => toast("Deleted “Email TA”", { actions: [{ label: "Undo", onClick: () => {} }] })}
            >
              Delete
            </MenuItem>
          </Menu>
          <Popover
            label="Ranking"
            width={300}
            trigger={
              <Button variant="ghost" size="sm">
                Ranked for 47 min free
              </Button>
            }
          >
            <RankingDemo />
          </Popover>
          <Tooltip label="Assistant offline. Add your API key in Settings." whenDisabled>
            <Button icon={MessageSquare} disabled>
              Ask
            </Button>
          </Tooltip>
          <Tooltip label="Shown on hover after 500ms, then instantly" kbd="w">
            <Button variant="ghost" icon={Info}>
              Hover me
            </Button>
          </Tooltip>
        </Row>
      </Spec>
      <Spec label="Combobox without a trigger: Priority… and Move to project… in the row's menu, or P and M, which act on this row as they act on the Now task on Today">
        <RowPickers />
      </Spec>
      <Spec label="Dialog: form (dirty edits ask before closing), weigh-in (opens on its second field), wide, confirm (fails once, then the button retries)">
        <Row>
          <Button onClick={() => setForm(true)}>New event</Button>
          <Button onClick={() => setWeighIn(true)}>Weigh-in</Button>
          <Button onClick={() => setWide(true)}>Wide dialog</Button>
          <Button variant="danger" onClick={() => setConfirm(true)}>
            Clear history…
          </Button>
        </Row>
      </Spec>
      <Dialog
        open={form}
        onClose={() => {
          setForm(false);
          setName("");
        }}
        title="New event"
        submitLabel="Save event"
        dirty={name !== ""}
        onSubmit={() =>
          new Promise<void>((resolve) =>
            window.setTimeout(() => {
              toast(`Added “${name || "Untitled"}”`, { detail: "on Thu, Oct 8" });
              setForm(false);
              setName("");
              resolve();
            }, 600),
          )
        }
        footerStart={
          <label className="flex items-center gap-2 text-ui text-fg-2">
            <Switch checked={more} onChange={setMore} aria-labelledby="kit-create-more" />
            <span id="kit-create-more">Create more</span>
          </label>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="Title">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="CSC 263 lecture" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Start">
              <Input defaultValue="10:00" className="tabular" />
            </Field>
            <Field label="End">
              <Input defaultValue="11:30" className="tabular" />
            </Field>
          </div>
          <Field label="Type">
            <NativeSelect defaultValue="class">
              <option value="event">Event</option>
              <option value="class">Class</option>
              <option value="meeting">Meeting</option>
              <option value="block">Focus block</option>
            </NativeSelect>
          </Field>
        </div>
      </Dialog>
      <Dialog
        open={weighIn}
        onClose={() => setWeighIn(false)}
        title="Weigh-in"
        submitLabel="Save weigh-in"
        onSubmit={() => {
          toast(`Logged ${weight || "73.3"}\u00a0kg`);
          setWeighIn(false);
          setWeight("");
        }}
      >
        <div className="flex flex-col gap-4">
          <Field label="Date">
            <DateInput value={day} onChange={setDay} />
          </Field>
          <Field label="Weight" hint="In kg.">
            <Input
              data-autofocus
              inputMode="decimal"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              placeholder="73.3"
              className="tabular"
            />
          </Field>
          <Field label="Note">
            <Input placeholder="After the gym" />
          </Field>
        </div>
      </Dialog>
      <Dialog open={wide} onClose={() => setWide(false)} title="Subscribe in Apple Calendar" width="wide">
        <p className="max-w-[68ch] text-reading text-fg-2">
          Copy the feed URL into Apple Calendar with File, New Calendar Subscription. Changes you make here appear there
          within an hour.
        </p>
        <Button
          variant="ghost"
          icon={Copy}
          className="mt-3"
          onClick={() => toast("Copied the feed URL", { actions: [{ label: "Undo", onClick: () => {} }] })}
        >
          Copy feed URL
        </Button>
      </Dialog>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Clear 142 messages?"
        body="Memories are kept."
        confirmLabel="Clear history"
        onConfirm={() =>
          new Promise<void>((resolve, reject) =>
            window.setTimeout(() => {
              if (clearAttempts.current++ % 2 === 0) {
                reject(new Error("The server didn't answer in time."));
              } else {
                toast("Cleared 142 messages");
                resolve();
              }
            }, 600),
          )
        }
      />
    </Section>
  );
}

const RANKS = ["Critical", "High", "Medium", "Low", "Someday"];

/** A row whose ⋯ menu and P and M shortcuts open triggerless Comboboxes anchored to the ⋯ or the row. */
function RowPickers() {
  const rowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [picker, setPicker] = useState<{ field: "priority" | "project"; from: "row" | "menu" } | null>(null);
  const [priority, setPriority] = useState(2);
  const [project, setProject] = useState<number | null>(3);
  useShortcut("list", "p", () => setPicker({ field: "priority", from: "row" }), { label: "Priority…" });
  useShortcut("list", "m", () => setPicker({ field: "project", from: "row" }), { label: "Move to project…" });

  const fromMenu = picker?.from === "menu";
  const shared = {
    anchor: fromMenu ? moreRef : rowRef,
    placement: fromMenu ? ("bottom-end" as const) : ("bottom-start" as const),
    onOpenChange: (open: boolean) => {
      if (!open) setPicker(null);
    },
  };
  const area = PROJECTS.find((p) => p.value === project);
  return (
    <div role="list" className="max-w-160">
      <div
        ref={rowRef}
        role="listitem"
        tabIndex={0}
        className="-mx-3 grid h-9 grid-cols-[minmax(0,1fr)_72px_120px_auto] items-center gap-x-3 rounded-md px-3 hover:bg-hover focus-ring-inset max-md:min-h-13 max-md:grid-cols-[minmax(0,1fr)_96px_auto]"
      >
        <span className="truncate text-body text-fg">Email Prof. Lee about midterm coverage</span>
        <span className="text-ui text-fg-2 max-md:hidden">{priority <= 2 ? RANKS[priority - 1] : ""}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-meta text-fg-3">
          {area?.leading}
          <span className="truncate">{area?.label}</span>
        </span>
        <Menu label="Task actions" trigger={<IconButton ref={moreRef} icon={Ellipsis} label="Task actions" />}>
          <MenuItem kbd="p" onSelect={() => setPicker({ field: "priority", from: "menu" })}>
            Priority…
          </MenuItem>
          <MenuItem kbd="m" onSelect={() => setPicker({ field: "project", from: "menu" })}>
            Move to project…
          </MenuItem>
        </Menu>
      </div>
      <Combobox
        {...shared}
        label="Priority"
        open={picker?.field === "priority"}
        value={priority}
        options={PRIORITIES}
        onChange={setPriority}
      />
      <Combobox
        {...shared}
        label="Move to project"
        open={picker?.field === "project"}
        value={project}
        options={PROJECTS}
        onChange={(v) => {
          setProject(v);
          toast(`Moved to ${PROJECTS.find((p) => p.value === v)?.label}`);
        }}
        searchPlaceholder="Find a project"
      />
    </div>
  );
}

function RankingDemo() {
  const [free, setFree] = useState<"cal" | "30" | "60" | "120">("cal");
  const [energy, setEnergy] = useState<"low" | "medium" | "high" | null>("low");
  return (
    <div className="flex flex-col gap-3">
      <Spec label="Free time">
        <Segmented
          label="Free time"
          size="sm"
          value={free}
          onChange={setFree}
          className="w-full"
          options={[
            { value: "cal", label: "47m" },
            { value: "30", label: "30m" },
            { value: "60", label: "1h" },
            { value: "120", label: "2h" },
          ]}
        />
      </Spec>
      <Spec label="Energy">
        <Segmented
          label="Energy"
          size="sm"
          allowUnset
          value={energy}
          onChange={setEnergy}
          className="w-full"
          options={[
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
          ]}
        />
      </Spec>
      <p className="text-meta text-fg-3">You usually do deep work in the morning.</p>
    </div>
  );
}

function Toasts() {
  return (
    <Section title="Toast">
      <Row>
        <Button
          onClick={() =>
            toast("Completed “Gym — upper body”", { actions: [{ label: "Undo", onClick: () => toast("Reopened") }] })
          }
        >
          Complete with undo
        </Button>
        <Button
          onClick={() =>
            toast("Added “Email TA”", {
              detail: "for tomorrow in CSC 263",
              actions: [
                { label: "Open", onClick: () => {} },
                { label: "Undo", onClick: () => {} },
              ],
            })
          }
        >
          Two actions
        </Button>
        <Button
          onClick={() => toast.error("Couldn't save the task.", { actions: [{ label: "Retry", onClick: () => {} }] })}
        >
          Error
        </Button>
        <Button
          onClick={() =>
            void toast
              .promise(new Promise((resolve) => window.setTimeout(resolve, 1800)), {
                loading: "Filing with the assistant…",
                success: {
                  message: "Added deadline “Exam”",
                  detail: "on Oct 19 in CSC 263",
                  actions: [{ label: "Open in Assistant", onClick: () => {} }],
                },
                error: "Couldn't reach the assistant.",
              })
              .catch(() => {})
          }
        >
          Loading then done
        </Button>
        <Button onClick={() => toast("Not today. Deferred 5× now.", { tone: "plain" })}>Plain</Button>
      </Row>
    </Section>
  );
}

// ---------- Data ----------

function Headers() {
  const [collapsed, toggle] = useCollapsed("kit-overdue");
  const [savedAt, setSavedAt] = useState<number>();
  const [priority, setPriority] = useState(2);
  const [project, setProject] = useState<number | null>(3);
  return (
    <Section title="Headers, lists, properties">
      <Spec label="SectionHeader with a count and a link">
        <SectionHeader title="Up next" count={10} link={{ label: "All 10 tasks", href: "/tasks" }} />
      </Spec>
      <Spec label="GroupHeader: hover for the chevron in the gutter; collapse is remembered">
        <div className="pl-4">
          <GroupHeader
            title="Overdue"
            count={2}
            collapsed={collapsed}
            onToggle={toggle}
            action={
              <Button variant="ghost" size="sm">
                Reschedule
              </Button>
            }
          />
          {!collapsed && (
            <p className="flex h-9 items-center text-body text-fg">Email Prof. Lee about midterm coverage</p>
          )}
          <GroupHeader title="ZamonPrep" leading={<AreaDot area="copper" size={8} />} count={3} />
        </div>
      </Spec>
      <Spec label="PropertyRow: changing a value flashes Saved">
        <div className="max-w-100">
          <PropertyRow label="Priority" savedAt={savedAt}>
            <Combobox
              label="Priority"
              value={priority}
              options={PRIORITIES}
              onChange={(v) => {
                setPriority(v);
                setSavedAt(Date.now());
              }}
            />
          </PropertyRow>
          <PropertyRow label="Project">
            <Combobox label="Project" value={project} options={PROJECTS} onChange={setProject} />
          </PropertyRow>
          <PropertyRow label="Estimate">50m</PropertyRow>
          <PropertyRow label="Goal">
            <span className="truncate px-2.5 text-ui text-fg-3">Graduate successfully (from project)</span>
          </PropertyRow>
        </div>
      </Spec>
      <Spec label="Badges: the only four">
        <Row>
          <Badge variant="approval" />
          <Badge variant="failed" />
          <Badge variant="proposed" />
          <Badge variant="inactive">Paused</Badge>
          <Badge variant="inactive">Archived</Badge>
        </Row>
      </Spec>
    </Section>
  );
}

function States() {
  return (
    <Section title="Empty, loading, error">
      <Spec label="Skeleton at final row size (compact TaskRow)">
        <div className="flex flex-col gap-0.5">
          {[0.62, 0.48, 0.71].map((w, i) => (
            <div key={i} className="grid h-9 grid-cols-[20px_minmax(0,1fr)_120px_48px_88px] items-center gap-x-3">
              <Skeleton className="size-4 rounded-full" />
              <Skeleton className="h-3.5" style={{ width: `${w * 100}%` }} />
              <Skeleton className="h-3 w-20" />
              <Skeleton className="ml-auto h-3 w-8" />
              <Skeleton className="ml-auto h-3 w-14" />
            </div>
          ))}
        </div>
      </Spec>
      <Spec label="Section empty and ErrorRow">
        <EmptyState
          size="section"
          title="Nothing due today."
          action={
            <Button variant="ghost" size="sm" icon={Plus}>
              Add task
            </Button>
          }
        />
        <ErrorRow message="Couldn't load tasks." onRetry={() => toast("Retrying")} />
      </Spec>
      <Spec label="Page empty (64px below the header)">
        <EmptyState
          icon={CircleCheck}
          title="No open tasks"
          body="Capture what's on your mind and it gets ranked against your goals."
          action={
            <Button icon={SquarePen} kbd="c">
              New task
            </Button>
          }
        />
      </Spec>
    </Section>
  );
}

function heat(days: number, end: string, seed: number): HeatCell[] {
  const [y, m, d] = end.split("-").map(Number);
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(y, m - 1, d - (days - 1 - i));
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const level = (((i * 7 + seed) % 11) % 5) as HeatLevel;
    const day = date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    return { date: iso, level, label: `${day}, ${level ? `${level * 15} min` : "missed"}` };
  });
}

function Data() {
  const [metric, setMetric] = useState(1);
  const [habit, setHabit] = useState(() => heat(7, TODAY, 3));
  const weeks = [
    ...heat(80, TODAY, 1),
    ...[9, 10, 11].map((d) => ({ date: `2026-10-${d}`, level: 0 as HeatLevel, label: "", future: true })),
  ];
  return (
    <Section title="Progress, heat, stats">
      <div className="grid grid-cols-2 gap-x-10 gap-y-6 max-md:grid-cols-1">
        <Spec label="ProgressBar 60% with an 80% target; 2px in rows">
          <div className="flex flex-col gap-4">
            <ProgressBar label="Graduate successfully" value={60} target={80} valueText="60%, target 80%" />
            <ProgressBar label="Ship onboarding" value={35} size="row" />
          </div>
        </Spec>
        <Spec label="BulletBar: actual against target">
          <div className="grid grid-cols-[minmax(0,1fr)_48px] items-center gap-x-3 gap-y-3 text-ui tabular">
            <BulletBar label="Become an AI engineer" value={22} target={40} max={60} />
            <span className="text-right text-fg-2">4.1 h</span>
            <BulletBar label="Graduate successfully" value={43} target={26} max={60} />
            <span className="text-right text-fg-2">7.9 h</span>
          </div>
        </Spec>
        <Spec label="ProgressPie 0, 25, 50, 75, 100">
          <Row>
            {[0, 25, 50, 75, 100].map((v) => (
              <ProgressPie key={v} value={v} label={`${v}%`} />
            ))}
          </Row>
        </Spec>
        <Spec label="LevelPips: 1 to 4, 3, 5, 0 to 2">
          <div className="flex flex-col gap-2">
            <LevelPips level={1} target={4} showText />
            <LevelPips level={3} showText />
            <LevelPips level={5} target={5} showText />
            <LevelPips level={0} target={2} showText />
          </div>
        </Spec>
        <Spec label="HeatGrid row: 7 days, sm and lg (touch); click to backfill">
          <div className="flex flex-col gap-4">
            <HeatGrid label="Read 20 pages, last 7 days" cells={habit} today={TODAY} />
            <HeatGrid
              label="Read 20 pages, last 7 days"
              cells={habit}
              size="lg"
              today={TODAY}
              onCellClick={(c) =>
                setHabit((cells) => cells.map((x) => (x.date === c.date ? { ...x, level: x.level ? 0 : 4 } : x)))
              }
            />
          </div>
        </Spec>
        <Spec label="HeatGrid weeks: 12 weeks, md (Fitness) and sm">
          <div className="flex flex-col gap-4">
            <HeatGrid label="Training, last 12 weeks" layout="weeks" size="md" cells={weeks} today={TODAY} />
            <HeatGrid label="Training, last 12 weeks" layout="weeks" cells={weeks} today={TODAY} />
          </div>
        </Spec>
      </div>
      <Spec label="StatLine">
        <StatLine
          label="This week"
          items={[
            { value: 0, label: "done" },
            { value: 11, label: "added" },
            { value: 1, label: "workout" },
          ]}
        />
      </Spec>
      <Spec label="KpiStrip">
        <KpiStrip
          compareLabel="vs previous 30 days"
          items={[
            { label: "Tracked", value: 18.4, unit: "h", previous: 16.4, deltaStyle: "percent", goodDirection: "up" },
            { label: "Done", value: 23, previous: 19, goodDirection: "up" },
            { label: "Added", value: 31, previous: 0 },
            { label: "Deferred", value: 6, previous: 8, goodDirection: "down" },
            { label: "Focus", value: 0, unit: "sessions", previous: 0 },
            { label: "Weight", value: null, unit: "kg" },
          ]}
        />
      </Spec>
      <Spec label="KpiStrip as chart picker (radios)">
        <KpiStrip
          label="Chart metric"
          selected={metric}
          onSelect={setMetric}
          items={[
            { label: "Published", value: 4, previous: 3, goodDirection: "up" },
            { label: "Total views", value: 12840, previous: 15100, deltaStyle: "percent", goodDirection: "up" },
            { label: "Best performer", value: 5210 },
          ]}
        />
      </Spec>
    </Section>
  );
}

// ---------- Glyphs ----------

const STAGES: ContentStage[] = ["idea", "scripting", "filming", "editing", "scheduled", "published"];

function Glyphs() {
  const [done, setDone] = useState<Record<string, boolean>>({});
  const circles = [
    { key: "todo", label: "To do", status: "todo" },
    { key: "p1", label: "P1", status: "todo", priority: 1 },
    { key: "p2", label: "P2", status: "todo", priority: 2 },
    { key: "progress", label: "In progress", status: "in_progress" },
    { key: "focus", label: "Focusing", status: "in_progress", focusing: true },
    { key: "done", label: "Done", status: "done" },
    { key: "blocked", label: "Blocked", status: "todo", blocked: true },
    { key: "cancelled", label: "Cancelled", status: "cancelled" },
  ];
  return (
    <Section title="Glyphs">
      <Spec label="StatusCircle: click to complete (16px, 20px on touch; 32 and 44px hit areas)">
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          {circles.map((c) => {
            const flipped = done[c.key];
            const status = flipped ? (c.status === "done" ? "todo" : "done") : c.status;
            return (
              <span key={c.key} className="flex items-center gap-2 text-ui text-fg-2">
                <StatusCircle
                  title={c.label}
                  status={status}
                  priority={c.priority}
                  focusing={c.focusing}
                  blocked={c.blocked && status !== "done"}
                  onToggle={() => setDone((d) => ({ ...d, [c.key]: !d[c.key] }))}
                />
                {c.label}
              </span>
            );
          })}
        </div>
      </Spec>
      <Spec label="StatusCircle sm (calendar blocks), static">
        <Row>
          <StatusCircle title="Deep work" status="todo" size="sm" />
          <StatusCircle title="Deep work" status="in_progress" size="sm" />
          <StatusCircle title="Deep work" status="done" size="sm" />
        </Row>
      </Spec>
      <Spec label="StagePie">
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {STAGES.map((s) => (
            <span key={s} className="flex items-center gap-1.5 text-ui text-fg-2">
              <StagePie stage={s} />
              {stageLabel[s]}
            </span>
          ))}
        </div>
      </Spec>
      <Spec label="KindGlyph">
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-meta text-fg-2">
          {(["exam", "quiz", "assignment", "project", "presentation"] as const).map((k) => (
            <span key={k} className="flex items-center gap-1.5">
              <KindGlyph kind={k} />
              {k[0].toUpperCase() + k.slice(1)}
            </span>
          ))}
        </div>
      </Spec>
      <Spec label="HealthDot">
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-ui text-fg-2">
          <HealthDot health="good" label="On track" />
          <HealthDot health="warn" label="At risk" />
          <HealthDot health="bad" label="Off track" />
          <HealthDot health="none" label="Stalled" />
        </div>
      </Spec>
      <Spec label="AreaDot 6 and 8; Mark">
        <Row>
          {AREAS.map((a) => (
            <span key={a} className="flex items-center gap-1.5 text-meta text-fg-3">
              <AreaDot area={a} />
              <AreaDot area={a} size={8} />
              {a}
            </span>
          ))}
          <Mark />
        </Row>
      </Spec>
      <Spec label="Context line (icons at 12px in 12px text)">
        <p className="flex items-center gap-3 text-meta text-fg-3">
          <span className="flex items-center gap-1.5">
            <AreaDot area="copper" />
            ZamonPrep
          </span>
          <span className="flex items-center gap-1">
            <Icon icon={RotateCw} size={12} />
            Deferred 4×
          </span>
          <span className="flex items-center gap-1 text-warn">
            <Icon icon={Flag} size={12} />
            Tomorrow
          </span>
        </p>
      </Spec>
    </Section>
  );
}

// ---------- Live ----------

/**
 * The Today composites on the server's real data (Show > Live only): real actions, real
 * shortcuts. Wave 3 builds the Today page itself; this checks the data wiring before then.
 */
function TodayLive() {
  const { data: s, error } = useData<Snapshot>("/api/dashboard");
  const shell = useShell();
  return (
    <Section title="Today on live data">
      {error ? (
        <ErrorRow message="Couldn't load the dashboard." detail={error} />
      ) : s ? (
        <LiveSpine snapshot={s} doneToday={shell?.doneToday ?? 0} pending={shell?.inbox.pending ?? s.pending.length} />
      ) : (
        <NowBlockSkeleton className="max-w-176 md:ml-21" />
      )}
    </Section>
  );
}

function LiveSpine({ snapshot: s, doneToday, pending }: { snapshot: Snapshot; doneToday: number; pending: number }) {
  const nowTaskId = useNowTaskId(s);
  return (
    <div className="w-full max-w-197">
      <DaySpine
        events={s.events}
        plan={s.plan}
        tasks={s.topTasks}
        hours={s.profile}
        doneToday={doneToday}
        nowTaskId={nowTaskId}
        banner={<ApprovalBanner count={pending} />}
      >
        <NowBlock snapshot={s} />
      </DaySpine>
    </div>
  );
}

export function Kit() {
  const [part, setPart] = useState<Part>("all");
  const show = (p: Part) => part === "all" || part === p;
  return (
    <div className="pb-16">
      <HeaderBar
        title="Kit"
        breadcrumb={[{ label: "Dev" }]}
        info={<IconButton icon={Info} label="Every ui primitive in every state. Follows the system theme." size="sm" />}
        readouts={
          <>
            <Readout value={22} label="primitives" />
            <Readout value="Oct 8" />
          </>
        }
        actions={
          <>
            <IconButton icon={Search} label="Search" kbd="/" />
            <Button icon={MessageSquare} size="sm">
              Ask
            </Button>
            <Button variant="primary" kbd="c" onClick={() => toast("New task")}>
              New task
            </Button>
          </>
        }
      />
      <SubBar end={<span className="text-ui text-fg-3 max-md:hidden">Light and dark follow the system</span>}>
        <Segmented label="Show" size="sm" value={part} onChange={setPart} options={PARTS} />
      </SubBar>
      <div className="px-8 max-lg:px-6 max-md:px-4">
        {show("controls") && (
          <>
            <Buttons />
            <Keys />
            <Fields />
            <Choices />
          </>
        )}
        {show("overlays") && (
          <>
            <Overlays />
            <Toasts />
          </>
        )}
        {show("data") && (
          <>
            <Headers />
            <States />
            <Data />
          </>
        )}
        {show("charts") && (
          <Section title="Charts">
            <ChartsKit />
          </Section>
        )}
        {show("glyphs") && <Glyphs />}
        {part === "live" && <TodayLive />}
      </div>
    </div>
  );
}

