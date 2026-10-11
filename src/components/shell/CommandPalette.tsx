"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useRouter } from "next/navigation";
import {
  BookBookmark,
  Calendar,
  CalendarClock,
  Check,
  Clapperboard,
  Clock,
  Dumbbell,
  FlaskConical,
  FolderKanban,
  GraduationCap,
  Inbox,
  Keyboard,
  ListChecks,
  MessageSquare,
  PenLine,
  Play,
  Plus,
  Scale,
  Search,
  SquarePen,
  Target,
  Upload,
  Utensils,
  type LucideIcon,
} from "lucide-react";
import { areaOf } from "@/lib/area";
import { mutate, readCache, useData, type CacheDraft } from "@/lib/client";
import { courseTitle } from "@/lib/course-name";
import { fmtDuration, pluralize } from "@/lib/format";
import { fuzzySearch } from "@/lib/fuzzy";
import { useScopeLayer } from "@/lib/keys";
import { usePhone } from "@/lib/usePhone";
import type { ContentItem, ScoredTask, Task } from "@/lib/types";
import { FIND_WORKOUT_SLOT } from "@/components/assistant/prompts";
import { askAssistant } from "@/components/assistant/store";
import { taskActions } from "@/components/task/actions";
import { CaptureInput, ParseReadout, useCapture } from "@/components/task/CaptureInput";
import { useTaskLookups } from "@/components/task/options";
import { openTaskComposer } from "@/components/task/TaskComposer";
import { Button } from "@/components/ui/Button";
import { toast } from "@/components/ui/Toast";
import { SheetGrabber, useSheetDrag } from "@/components/ui/useSheetDrag";
import { AreaDot, Icon, StatusCircle } from "@/components/ui/glyphs";
import { Kbd } from "@/components/ui/Kbd";
import { cx, quoted } from "@/components/ui/utils";
import { completeFocus, StopFilled, stopFocus } from "./FocusPlayer";
import { openPanel } from "./Inspector";
import { ALL_NAV, ASSISTANT_SETTINGS_HREF, INBOX } from "./nav";
import { openShortcutSheet } from "./ShortcutSheet";
import { OFFLINE_HINT, useShell, type ShellData } from "./useShell";

/*
 * The command palette and capture, one surface (docs/DESIGN.md §3.5). ⌘K searches commands,
 * places, tasks and assistant prompts; C, the sidebar New button, the mobile + and the no-match
 * row open it in New task mode, which parses as you type. ↵ adds the task (deterministic,
 * optimistic, with Undo), ⇧↵ opens the full composer, ⌘↵ lets the assistant file it and Tab
 * hands the text to the Assistant panel unsent. It opens with no animation.
 */

/**
 * "Suggested" also holds a page's own header actions; the phone ⋯ labels that group "This page".
 * "View" holds a page's display choices (Board, Schedule, Published) as checked items.
 */
export type PaletteGroup = "Suggested" | "View" | "This task" | "This project" | "This course" | "Create" | "Ask the assistant";

export type PaletteCommand = {
  id: string;
  group: PaletteGroup;
  label: string;
  icon?: LucideIcon;
  /** Shortcut in keys.ts syntax, shown on the right. */
  kbd?: string;
  keywords?: string[];
  run: () => void;
  disabled?: boolean;
  /** Shown on the right instead of the kbd ("Assistant offline"). */
  hint?: string;
  /**
   * The command hands work to the assistant (Break it down, Study plan). With no API key it shows
   * disabled with "Assistant offline" in every group, here and in the mobile ⋯ menu (§3.12).
   */
  ask?: boolean;
  /** A View option: true for the current one, false for the others (a check in the palette and ⋯). */
  checked?: boolean;
  /** Clear history… and other destructive actions: --bad in the phone ⋯ menu. */
  destructive?: boolean;
};

export type PaletteMode = "search" | "new-task";
export type OpenPaletteOptions = { mode?: PaletteMode; text?: string; defaults?: Partial<Task> };

// ---------- Store ----------

type PaletteState = { open: boolean; mode: PaletteMode; text: string; defaults?: Partial<Task>; seq: number };

let state: PaletteState = { open: false, mode: "search", text: "", seq: 0 };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
let paletteOpener: HTMLElement | null = null;

/** Opens the palette from anywhere: search (⌘K) or New task mode (C, New, +), optionally prefilled. */
export function openPalette(opts: OpenPaletteOptions = {}) {
  if (!state.open) {
    const active = document.activeElement;
    paletteOpener = active instanceof HTMLElement && active !== document.body ? active : null;
  }
  state = { open: true, mode: opts.mode ?? "search", text: opts.text ?? "", defaults: opts.defaults, seq: state.seq + 1 };
  emit();
}

export function closePalette() {
  if (!state.open) return;
  state = { ...state, open: false };
  emit();
}

/** ⌘K. */
export function togglePalette() {
  if (state.open) closePalette();
  else openPalette();
}

const CLOSED = state;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};


// ---------- Page commands ----------

type PageEntry = RefObject<{ cmds: PaletteCommand[]; context?: string }>;
const pageEntries = new Set<PageEntry>();

/**
 * A page or composite contributes contextual commands while mounted ("This task": Start focus,
 * Complete, Not today…). A command whose id matches a built-in one ("create:event") replaces it.
 * `context` labels the chip above the input ("Task: Study CSC — Chapter 5").
 */
export function usePageCommands(cmds: PaletteCommand[], opts: { context?: string } = {}): void {
  const entry = useRef({ cmds, context: opts.context });
  useLayoutEffect(() => {
    entry.current = { cmds, context: opts.context };
    createsChanged();
  });
  useEffect(() => {
    const e = entry;
    pageEntries.add(e);
    createsChanged();
    return () => {
      pageEntries.delete(e);
      createsChanged();
    };
  }, []);
}

/** Every command the mounted page contributes right now (the mobile top bar's ⋯ lists them too). */
export const getPageCommands = (): PaletteCommand[] => [...pageEntries].flatMap((e) => e.current.cmds);

/** The page's enabled Create commands, read fresh (their `run` closes over the page's latest state). */
export const getPageCreates = (): PaletteCommand[] => getPageCommands().filter((c) => c.group === "Create" && !c.disabled);

// The page's Create commands, kept as one array until their ids, labels or keys change, so the
// phone top bar's + can follow them (§3.9) without re-rendering on every page render.
let creates: PaletteCommand[] = [];
let createsSignature = "";
const createsListeners = new Set<() => void>();
function createsChanged() {
  const next = getPageCreates();
  const signature = next.map((c) => [c.id, c.label, c.kbd ?? ""].join("\t")).join("\n");
  if (signature === createsSignature) return;
  createsSignature = signature;
  creates = next;
  createsListeners.forEach((l) => l());
}
const subscribeCreates = (l: () => void) => {
  createsListeners.add(l);
  return () => {
    createsListeners.delete(l);
  };
};
const NO_CREATES: PaletteCommand[] = [];

/**
 * The mounted page's Create commands (New goal, New habit…), for display. To act on one later,
 * run the matching fresh entry from getPageCreates(), whose `run` sees the page's latest state.
 */
export function usePageCreates(): PaletteCommand[] {
  return useSyncExternalStore(subscribeCreates, () => creates, () => NO_CREATES);
}
const pageContext = () =>
  [...pageEntries]
    .map((e) => e.current.context)
    .filter(Boolean)
    .at(-1);

// ---------- Recency (localStorage, never throws) ----------

const USED_KEY = "pos:palette:used";

function readUsed(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(USED_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

function markUsed(id: string) {
  const used = readUsed();
  used[id] = Date.now();
  const recent = Object.entries(used)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 200);
  try {
    localStorage.setItem(USED_KEY, JSON.stringify(Object.fromEntries(recent)));
  } catch {
    // Storage blocked: ranking just skips the recency boost.
  }
}

// ---------- Built-in commands ----------

type GroupName = PaletteGroup | "New task" | "Go to" | "Tasks" | "Focus" | "Today" | "General";

type Item = {
  id: string;
  group: GroupName;
  label: string;
  /** What the query is matched against, when it differs from the label ("New task" for the echo row). */
  matchText?: string;
  icon?: LucideIcon;
  leading?: ReactNode;
  kbd?: string;
  hint?: string;
  keywords?: readonly (string | null | undefined)[];
  disabled?: boolean;
  /** A View option's state: a trailing check marks the current one. */
  checked?: boolean;
  run: () => void;
};
/** One palette row, as searchRows ranks it. */
export type PaletteRow = Item;

const GROUP_ORDER: GroupName[] = [
  "New task",
  "Suggested",
  "View",
  "This task",
  "This project",
  "This course",
  "Focus",
  "Go to",
  "Create",
  "Tasks",
  "Ask the assistant",
  "Today",
  "General",
];
/** Rows per group while searching; the rest stay one more letter away. */
const LIMIT: Partial<Record<GroupName, number>> = { Suggested: 3, "Go to": 6, Create: 5, Tasks: 6, "Ask the assistant": 5, Today: 4 };
/** Groups that only show once something is typed. */
const NEEDS_QUERY: GroupName[] = ["Tasks", "Today", "General"];

type Ask = { id: string; label: string; message: string; mode: string; route: string; icon?: LucideIcon };

const ASKS: Ask[] = [
  { id: "ask:plan", label: "Plan my day", message: "Plan my day.", mode: "plan", route: "/", icon: CalendarClock },
  { id: "ask:replan", label: "Re-plan from now", message: "Re-plan the rest of my day from now.", mode: "plan", route: "/", icon: CalendarClock },
  { id: "ask:next", label: "What should I do now", message: "What should I do right now?", mode: "next", route: "/" },
  {
    id: "ask:review-today",
    label: "Review today",
    message: "Review my day: what got done, what slipped, and what to carry to tomorrow.",
    mode: "review",
    route: "/",
  },
  { id: "ask:weekly", label: "Weekly review", message: "Run my weekly review.", mode: "weekly", route: "/analytics" },
  {
    id: "ask:alignment",
    label: "Check goal alignment",
    message:
      "Am I spending my time on the things I say matter to me? Compare my goals' priorities with what I completed and logged over the last two weeks. What am I neglecting, and what should I stop doing?",
    mode: "chat",
    route: "/goals",
  },
  {
    id: "ask:assess",
    label: "Assess last 30 days",
    message:
      "Look at my last 30 days. Am I spending too much time on low-value tasks? What am I neglecting, what should I stop doing, and what's the single highest-leverage change for next week? Be honest and specific.",
    mode: "chat",
    route: "/analytics",
  },
  {
    id: "ask:training",
    label: "Plan my training week",
    message:
      "Plan my training for the next 7 days around my calendar, deadlines and energy. Be realistic for my workload this week. Create the workouts as tasks scheduled on specific days.",
    mode: "chat",
    route: "/fitness",
    icon: CalendarClock,
  },
  // The workout gap's prompt (§4.19); only the label says what the slot is for, as no page does here.
  { ...FIND_WORKOUT_SLOT, id: "ask:slot", label: "Find a 45-min workout slot", route: "/fitness" },
  {
    id: "ask:ideas",
    label: "Suggest content ideas",
    message:
      "Generate 6 content ideas that fit my goals, projects and what I'm learning right now, each with a strong hook and the best platform. Add them to my content pipeline as ideas.",
    mode: "chat",
    route: "/content",
  },
  {
    id: "ask:content-week",
    label: "Plan content this week",
    message:
      "Make a realistic content plan for this week given my schedule and workload: pick which items to move forward or publish, set publish dates, and create the tasks needed (scripting, filming, editing) scheduled on specific days.",
    mode: "chat",
    route: "/content",
    icon: CalendarClock,
  },
  {
    id: "ask:build",
    label: "Turn learning into a build",
    message:
      "Look at my learning goals, skills and resources. Turn the most important learning goal into one small, practical build project with 3 to 5 concrete tasks (not passive consumption), create them, and tell me the first step.",
    mode: "chat",
    route: "/learning",
  },
];

type Create = { id: string; label: string; icon: LucideIcon; route: string; kind: string; keywords?: string[] };

/** The second echo row while typing: the text as a content idea. */
const IDEA_ECHO = "create:idea-text";

const CONTENT_URL = "/api/data/content_items";
const holdsContent = (url: string) => url === CONTENT_URL || url.startsWith(`${CONTENT_URL}?`);

/**
 * The idea echo row's ↵: the text is filed as a content idea where they are, as ↵ files a task,
 * with "Added idea “…”", Open (its panel, on this page) and Undo. It shows on the board at once.
 * ⇧↵ on the row opens the prefilled form instead, to add a hook or a platform first.
 */
function addIdea(title: string) {
  const stamp = new Date().toISOString().replace("T", " ").slice(0, 19);
  const draftItem: ContentItem = {
    id: -Date.now(),
    title,
    status: "idea",
    hook: null,
    topic: null,
    script: null,
    platform: null,
    publish_date: null,
    url: null,
    views: null,
    likes: null,
    comments: null,
    notes: null,
    project_id: null,
    created_at: stamp,
    updated_at: stamp,
  };
  const patchItems = (c: CacheDraft, fn: (list: ContentItem[]) => ContentItem[]) =>
    c.update<ContentItem[]>(holdsContent, (list) => (Array.isArray(list) ? fn(list) : list));
  void mutate<ContentItem>(CONTENT_URL, "POST", { title, status: "idea" }, {
    optimistic: (c) => patchItems(c, (list) => [draftItem, ...list]),
    toast: `Couldn't add idea ${quoted(title)}.`,
  }).then(
    (created) =>
      toast(`Added idea ${quoted(title)}`, {
        actions: [
          { label: "Open", onClick: () => openPanel("content", created.id) },
          {
            label: "Undo",
            onClick: () =>
              void mutate(`${CONTENT_URL}/${created.id}`, "DELETE", undefined, {
                optimistic: (c) => patchItems(c, (list) => list.filter((i) => i.id !== created.id)),
                toast: `Couldn't remove ${quoted(title)}.`,
              }).catch(() => undefined),
          },
        ],
      }),
    () => undefined,
  );
}

/** Opens the page's create form: pages read ?new=<kind> (or contribute a command with the same id). */
const CREATES: Create[] = [
  { id: "create:event", label: "New event", icon: Calendar, route: "/calendar", kind: "event" },
  { id: "create:assessment", label: "New assessment", icon: GraduationCap, route: "/university", kind: "assessment", keywords: ["exam", "quiz", "assignment"] },
  { id: "create:course", label: "New course", icon: GraduationCap, route: "/university", kind: "course" },
  { id: "create:syllabus", label: "Import syllabus", icon: Upload, route: "/university", kind: "syllabus" },
  { id: "create:goal", label: "New goal", icon: Target, route: "/goals", kind: "goal" },
  { id: "create:habit", label: "New habit", icon: Target, route: "/goals", kind: "habit" },
  { id: "create:project", label: "New project", icon: FolderKanban, route: "/projects", kind: "project" },
  { id: "create:workout", label: "Log workout", icon: Dumbbell, route: "/fitness", kind: "workout" },
  { id: "create:weigh-in", label: "Weigh-in", icon: Scale, route: "/fitness", kind: "weigh-in" },
  { id: "create:meals", label: "Log meals", icon: Utensils, route: "/fitness", kind: "meals" },
  { id: "create:idea", label: "New idea", icon: Clapperboard, route: "/content", kind: "idea" },
  { id: "create:experiment", label: "New experiment", icon: FlaskConical, route: "/projects", kind: "experiment" },
  { id: "create:decision", label: "Record decision", icon: PenLine, route: "/projects", kind: "decision", keywords: ["lesson"] },
  { id: "create:memory", label: "Add memory", icon: BookBookmark, route: "/memory", kind: "memory", keywords: ["remember"] },
];

type DayPatch = { energy?: "low" | "medium" | "high" | null; available_min?: number | null };

function setDay(patch: DayPatch, done: string) {
  void mutate("/api/profile", "PUT", { day: patch }, {
    optimistic: (c) =>
      c.update<{ day?: Record<string, unknown> }>("/api/profile", (p) => ({ ...p, day: { ...p.day, ...patch } })),
    toast: "Couldn't save today's settings.",
  }).then(
    () => toast(done),
    () => undefined,
  );
}

const TODAY_ITEMS: { id: string; label: string; patch: DayPatch; done: string }[] = [
  { id: "today:energy-low", label: "Set energy to low", patch: { energy: "low" }, done: "Energy set to low" },
  { id: "today:energy-medium", label: "Set energy to medium", patch: { energy: "medium" }, done: "Energy set to medium" },
  { id: "today:energy-high", label: "Set energy to high", patch: { energy: "high" }, done: "Energy set to high" },
  { id: "today:energy-unset", label: "Clear energy", patch: { energy: null }, done: "Energy cleared" },
  { id: "today:free-calendar", label: "Use calendar for free time", patch: { available_min: null }, done: "Free time follows your calendar" },
  ...[30, 60, 120, 240].map((m) => ({
    id: `today:free-${m}`,
    label: `Set free time to ${fmtDuration(m, "sentence")}`,
    patch: { available_min: m },
    done: `Free time set to ${fmtDuration(m, "sentence")}`,
  })),
];

// ---------- Host ----------

/** Mounted once by AppShell. Renders nothing until opened. */
export function CommandPalette() {
  const s = useSyncExternalStore(subscribe, () => state, () => CLOSED);
  if (!s.open) return null;
  return <PaletteDialog key={s.seq} initial={s} />;
}

/** Runs after the palette has closed and handed focus back, so the next layer records the right opener. */
const after = (fn: () => void) => window.setTimeout(fn, 0);

function PaletteDialog({ initial }: { initial: PaletteState }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [mode, setMode] = useState<PaletteMode>(initial.mode);
  const lookups = useTaskLookups();
  const capture = useCapture(lookups, initial.text);
  const { text, setText, result } = capture;
  const shell = useShell();
  const offline = shell?.hasApiKey === false;
  const ranked = useData<ScoredTask[]>("/api/tasks/ranked").data;
  const [pathname] = useState(() => window.location.pathname);
  const [context] = useState(pageContext);
  const [used] = useState(readUsed);
  const [activeId, setActiveId] = useState<string | null>(null);
  const phone = usePhone();
  const query = text.trim();

  useScopeLayer("dialog");

  // Opens with no animation; closing hands focus back to whatever opened it.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    inputRef.current?.focus({ preventScroll: true });
    const opener = paletteOpener;
    return () => {
      if (dialog.open) dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  // On phones the sheet sits above the on-screen keyboard.
  useEffect(() => {
    const vv = window.visualViewport;
    const dialog = dialogRef.current;
    if (!vv || !dialog) return;
    const update = () => dialog.style.setProperty("--kb", `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  const close = closePalette;
  const onSheetDrag = useSheetDrag(sheetRef, close, phone);
  const run = (item: Item) => {
    if (item.disabled) return;
    markUsed(item.id);
    item.run();
  };

  // ----- Capture actions -----

  const title = result.title.trim();
  const fields: Partial<Task> = { ...initial.defaults, ...result.fields };
  const addTask = () => {
    if (!title) return;
    close();
    after(() => void taskActions.create({ ...fields, title }, { onOpen: (id) => openPanel("task", id), lookups }));
  };
  const openComposer = () => {
    close();
    after(() => openTaskComposer({ text: title, defaults: fields }));
  };
  /** ⇧↵ on the idea echo row: the content form, its title filled in, for a hook or platform. */
  const openIdeaForm = () => {
    close();
    after(() => router.push(`/content?new=idea&title=${encodeURIComponent(query)}`));
  };
  /**
   * ⌘↵ and Tab with no API key (§3.12): their rows and the footer say "Assistant offline", and the
   * keys say why nothing happened instead of doing nothing. The text stays, so ↵ can still add it.
   */
  const explainOffline = () =>
    toast(OFFLINE_HINT, {
      id: "palette-offline",
      tone: "plain",
      detail: "Add your API key in Settings.",
      actions: [
        {
          label: "Settings",
          onClick: () => {
            close();
            after(() => router.push(ASSISTANT_SETTINGS_HREF));
          },
        },
      ],
    });
  const fileIt = () => {
    if (!query) return;
    if (offline) return explainOffline();
    close();
    after(() => askAssistant({ label: query, message: query, mode: "capture" }));
  };
  const askWithText = () => {
    if (offline) return explainOffline();
    close();
    after(() => askAssistant({ label: query, message: query, mode: "chat", send: false }));
  };

  const captureRows = (): Item[] => [
    { id: "capture:add", group: "New task", label: title ? `Add ${quoted(title)}` : "Add task", icon: Plus, kbd: "enter", disabled: !title, run: addTask },
    { id: "capture:composer", group: "New task", label: "Add with details…", icon: SquarePen, kbd: "shift+enter", run: openComposer },
    {
      id: "capture:file",
      group: "New task",
      label: "Let the assistant file it",
      icon: MessageSquare,
      kbd: offline ? undefined : "mod+enter",
      hint: offline ? OFFLINE_HINT : undefined,
      disabled: offline || !query,
      run: fileIt,
    },
    {
      id: "capture:ask",
      group: "New task",
      label: "Ask the assistant",
      icon: MessageSquare,
      kbd: offline ? undefined : "tab",
      hint: offline ? OFFLINE_HINT : undefined,
      disabled: offline,
      run: askWithText,
    },
  ];

  // ----- Search items -----

  const buildItems = (): Item[] => {
    if (mode === "new-task") return captureRows();
    const go = (fn: () => void) => () => {
      close();
      after(fn);
    };
    const page = getPageCommands();
    const pageIds = new Set(page.map((c) => c.id));
    const all: Item[] = [];

    // Suggested: the page's own, then approvals waiting, then the top task. With a task, project or
    // course in context (the chip), its own group leads instead of focus on some other task.
    const entity = page.some((c) => c.group === "This task" || c.group === "This project" || c.group === "This course");
    const suggested: Item[] = page.filter((c) => c.group === "Suggested").map((c) => fromCommand(c, go, offline));
    const pending = shell?.inbox.pending ?? 0;
    if (pending)
      suggested.push({
        id: "suggest:approvals",
        group: "Suggested",
        // "Review" is the Review page's name; approvals are "changes that need your approval".
        label: `See ${pluralize(pending, "change")} that need${pending === 1 ? "s" : ""} your approval`,
        icon: Inbox,
        run: go(() => openPanel("inbox")),
      });
    const setupItem = setupCommand(shell?.setup, { offline, pathname, run: go(() => router.push("/welcome")) });
    if (setupItem?.group === "Suggested") suggested.push(setupItem);
    // Never a task of a done or archived project (shelved), as on the Now block.
    const top = ranked?.find((t) => !t.blocked && !t.shelved && (t.status === "todo" || t.status === "in_progress"));
    if (top && !shell?.focus && !entity)
      suggested.push({
        id: "suggest:focus",
        group: "Suggested",
        label: `Start focus on ${quoted(top.title)}`,
        icon: Play,
        run: go(() => void taskActions.startFocus(top)),
      });
    const gap = readCache<{ fitness?: { daysSinceWorkout: number | null } }>("/api/dashboard")?.fitness?.daysSinceWorkout;
    if (gap != null && gap >= 5)
      suggested.push({ id: "suggest:workout", group: "Suggested", label: "Log workout", icon: Dumbbell, run: go(() => router.push("/fitness?new=workout")) });
    all.push(...suggested.slice(0, 3));

    // View: the page's display choices, the current one checked.
    all.push(...page.filter((c) => c.group === "View").map((c) => fromCommand(c, go, offline)));

    // This task / project / course, from the page.
    all.push(...page.filter((c) => c.group === "This task" || c.group === "This project" || c.group === "This course").map((c) => fromCommand(c, go, offline)));

    // Focus, while a session runs.
    const focus = shell?.focus;
    if (focus) {
      if (focus.task_id)
        all.push({ id: "focus:complete", group: "Focus", label: "Complete task and end session", icon: Check, kbd: "mod+shift+enter", run: go(() => completeFocus(focus)) });
      all.push({ id: "focus:stop", group: "Focus", label: "End session", icon: StopFilled, kbd: "mod+shift+.", run: go(() => stopFocus(focus)) });
    }

    // Go to: the fourteen places, then projects and courses once something is typed.
    for (const nav of ALL_NAV) {
      all.push({
        id: `go:${nav.id}`,
        group: "Go to",
        label: nav.label,
        icon: nav.icon,
        kbd: nav.chord,
        keywords: nav.keywords,
        run: go(() => (nav === INBOX ? openPanel("inbox") : router.push(nav.href!))),
      });
    }
    if (query) {
      for (const p of lookups.projects)
        all.push({
          id: `go:project:${p.id}`,
          group: "Go to",
          label: p.name,
          leading: <AreaDot area={areaOf(p.kind)} size={8} />,
          keywords: ["project", p.kind],
          run: go(() => router.push(`/projects/${p.id}`)),
        });
      for (const c of lookups.courses)
        all.push({
          id: `go:course:${c.id}`,
          group: "Go to",
          label: courseTitle(c),
          leading: <AreaDot area="sea" size={8} />,
          keywords: ["course"],
          run: go(() => router.push(`/university?panel=course:${c.id}`)),
        });
    }

    // Create: the page's route first; page commands with the same id replace built-ins.
    const onProject = /^\/projects\/\d+$/.test(pathname) ? pathname : null;
    const creates: Item[] = [
      {
        // The echo row: matched as "New task", and offered while typing, first when no row is a
        // match the words name (the no-match row), else last. It names the title the parser read,
        // so "tomorrow 30m #ZamonPrep" never reads as part of it; the readout under the input
        // shows what those tokens set.
        id: "create:task",
        group: "Create",
        label: query && title ? `New task ${quoted(title)}` : "New task",
        matchText: "New task",
        icon: SquarePen,
        keywords: ["add task"],
        run: () => setMode("new-task"),
      },
      ...(query
        ? [
            {
              // A half-formed idea needn't become a task: the second echo row files the text as a
              // content idea, in place (⇧↵: its form, prefilled). Never matched, always right after
              // the task echo.
              id: IDEA_ECHO,
              group: "Create" as const,
              label: `New idea ${quoted(query)}`,
              icon: Clapperboard,
              run: go(() => addIdea(query)),
            },
          ]
        : []),
      ...CREATES.filter((c) => !pageIds.has(c.id)).map((c) => {
        const route = (c.kind === "experiment" || c.kind === "decision") && onProject ? onProject : c.route;
        return { id: c.id, group: "Create" as const, label: c.label, icon: c.icon, keywords: c.keywords, run: go(() => router.push(`${route}?new=${c.kind}`)) };
      }),
      ...page.filter((c) => c.group === "Create").map((c) => fromCommand(c, go, offline)),
    ];
    const here = (id: string) =>
      CREATES.find((c) => c.id === id)?.route === pathname || (onProject !== null && (id === "create:experiment" || id === "create:decision"));
    all.push(...creates.filter((c) => here(c.id)), ...creates.filter((c) => !here(c.id)));

    // Tasks: open tasks by title, project and course.
    for (const t of ranked ?? []) {
      if (t.status !== "todo" && t.status !== "in_progress") continue;
      const course = t.course_id ? lookups.courses.find((c) => c.id === t.course_id) : undefined;
      all.push({
        id: `task:${t.id}`,
        group: "Tasks",
        label: t.title,
        leading: (
          <StatusCircle
            status={t.status}
            title={t.title}
            priority={t.priority}
            blocked={Boolean(t.blocked)}
            focusing={shell?.focus?.task_id === t.id}
          />
        ),
        keywords: [t.project_name, t.course_name, course?.code],
        run: go(() => openPanel("task", t.id)),
      });
    }

    // Ask the assistant: the page's prompts, then the global ones (route's first) once typing.
    const offlineHint = offline ? OFFLINE_HINT : undefined;
    all.push(
      ...page
        .filter((c) => c.group === "Ask the assistant")
        .map((c) => ({ ...fromCommand(c, go), disabled: c.disabled || offline, hint: offlineHint ?? c.hint })),
    );
    if (query) {
      // A page command with a built-in ask's id replaces it, as with creates (usePageCommands).
      const asks = [...ASKS.filter((a) => a.route === pathname), ...ASKS.filter((a) => a.route !== pathname)].filter(
        (a) => !pageIds.has(a.id),
      );
      for (const a of asks)
        all.push({
          id: a.id,
          group: "Ask the assistant",
          label: a.label,
          icon: a.icon ?? MessageSquare,
          disabled: offline,
          hint: offlineHint,
          keywords: ["ask", "assistant"],
          run: go(() => askAssistant({ label: a.label, message: a.message, mode: a.mode })),
        });
    }

    // Today: energy and free time.
    for (const t of TODAY_ITEMS)
      all.push({ id: t.id, group: "Today", label: t.label, icon: t.id.includes("free") ? Clock : undefined, keywords: ["today", "energy", "free time"], run: go(() => setDay(t.patch, t.done)) });

    // General: the ? sheet, reachable without ?, so single-key shortcuts that were turned off at
    // its foot can be turned back on. Its cap goes away with them (Kbd).
    all.push({
      id: "general:shortcuts",
      group: "General",
      label: "Keyboard shortcuts",
      icon: Keyboard,
      kbd: "?",
      keywords: ["shortcuts", "keys", "hotkeys", "single-key", "single key", "help"],
      run: go(openShortcutSheet),
    });
    if (setupItem?.group === "General") all.push(setupItem);

    return all;
  };

  // ----- Filter, rank and group (cheap: about a hundred items) -----

  // Without a query the groups keep their order (Suggested first); while typing, searchRows ranks.
  const items = buildItems();
  const { groups, noMatch } = (() => {
    const search = mode === "search" && query ? searchRows(items, query, used) : null;
    const shown = search?.shown ?? (mode === "new-task" ? items : items.filter((i) => !NEEDS_QUERY.includes(i.group)));
    const byGroup = new Map<GroupName, Item[]>();
    for (const i of shown) byGroup.set(i.group, [...(byGroup.get(i.group) ?? []), i]);
    const order = search ? [...new Set(shown.map((i) => i.group))] : GROUP_ORDER.filter((g) => byGroup.has(g));
    return { groups: order.map((g) => ({ name: g, items: byGroup.get(g)! })), noMatch: search?.noMatch ?? false };
  })();

  const flat = groups.flatMap((g) => g.items);
  const enabled = flat.filter((i) => !i.disabled);
  const chosen = enabled.find((i) => i.id === activeId) ?? null;
  // New task mode has no fallback row: ↵ adds the task, and nothing is highlighted until it can.
  const active = chosen ?? (mode === "new-task" ? (enabled.find((i) => i.id === "capture:add") ?? null) : (enabled[0] ?? null));
  // The text reads as a capture in New task mode, and in search when ↵ would add it (no match, or
  // the echo row picked): its tokens light up and the readout says what they set, as in C mode.
  // The idea row files the text as typed, so nothing lights up while it is picked.
  const ideaPicked = mode === "search" && active?.id === IDEA_ECHO;
  const capturing = mode === "new-task" || (Boolean(query) && !ideaPicked && (noMatch || active?.id === "create:task"));

  // Keep the highlighted row in view as it moves.
  useLayoutEffect(() => {
    if (!active) return;
    listRef.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(active.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const move = (delta: number) => {
    if (!enabled.length) return;
    const at = active ? enabled.indexOf(active) : -1;
    setActiveId(enabled[(at + delta + enabled.length) % enabled.length].id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.nativeEvent.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === "Escape") {
      handled();
      close();
    } else if (mod && e.key.toLowerCase() === "k") {
      handled();
      close();
    } else if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
      handled();
      move(1);
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
      handled();
      move(-1);
    } else if (e.key === "Enter" && mod) {
      handled();
      fileIt();
    } else if (e.key === "Enter" && e.shiftKey) {
      handled();
      if (mode === "search" && active?.id === IDEA_ECHO) openIdeaForm();
      else if (mode === "new-task" || noMatch) openComposer();
    } else if (e.key === "Enter") {
      handled();
      // New task mode and the no-match row: ↵ is a deterministic create (nothing while the title is
      // empty), unless a row was picked with the arrows or the pointer. A click on the no-match row
      // still switches to New task mode, to add details first.
      if ((mode === "new-task" || noMatch) && !chosen) addTask();
      else if (active) run(active);
    } else if (e.key === "Tab") {
      handled();
      if (query) askWithText();
    } else if (e.key === "Backspace" && !text && mode === "new-task") {
      handled();
      setMode("search");
    }
  };

  // The sheet's input is about 330px wide on a phone: the example drops its context token there.
  const placeholder =
    mode === "new-task" ? (phone ? "New task. Try “Email TA tomorrow 15m”" : "New task. Try “Email TA tomorrow 15m #CSC263”") : "Search or jump to…";
  const contextChip = mode === "search" ? context : null;
  let index = -1;

  return (
    <dialog
      ref={dialogRef}
      aria-label={mode === "new-task" ? "New task" : "Command palette"}
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      className={cx(
        "fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden bg-transparent p-0 text-fg outline-none",
        "backdrop:bg-(--scrim) [--plane-hover:var(--menu-selected)] [--ring-gap:var(--raised)]",
      )}
    >
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className="flex size-full justify-center px-4 pt-[18dvh] max-md:items-end max-md:px-0 max-md:pt-[max(8px,env(safe-area-inset-top))] max-md:pb-(--kb)"
      >
        <div
          ref={sheetRef}
          onPointerDown={onSheetDrag}
          className={cx(
            "flex h-fit max-h-[calc(82dvh-16px)] w-160 max-w-full flex-col overflow-hidden rounded-xl bg-raised shadow-dialog",
            "max-md:max-h-[calc(100dvh-max(8px,env(safe-area-inset-top))-var(--kb,0px))] max-md:w-full max-md:rounded-b-none",
            // Edge to edge, with the content clear of the notch on a phone held sideways.
            "max-md:pr-[env(safe-area-inset-right)] max-md:pl-[env(safe-area-inset-left)]",
          )}
        >
          <SheetGrabber className="order-0 md:hidden" />
          {contextChip && (
            <div className="order-1 px-4 pt-3">
              <span className="inline-flex h-6 max-w-full items-center truncate rounded-md bg-sunk px-2 text-meta text-fg-2">{contextChip}</span>
            </div>
          )}

          <div className="order-2 flex h-13 shrink-0 items-center gap-3 border-b border-line px-4 max-md:order-4 max-md:h-14 max-md:border-t max-md:border-b-0 max-md:pb-[env(safe-area-inset-bottom)]">
            <Icon icon={mode === "new-task" ? SquarePen : Search} className="text-fg-3" />
            <CaptureInput
              ref={inputRef}
              value={text}
              onValueChange={(v) => {
                setText(v);
                setActiveId(null);
              }}
              tokens={capturing ? result.tokens : []}
              onUnparse={capture.unparse}
              textClassName="text-heading font-normal max-md:text-input-touch"
              className="flex-1"
              placeholder={placeholder}
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={active ? `${listId}-${active.id}` : undefined}
              aria-label={mode === "new-task" ? "New task" : "Search commands"}
            />
            <Kbd combo="escape" aria-hidden className="max-md:hidden" />
            {/* The sheet's way out (§3.9): with the keyboard up, the scrim above is a thin strip. */}
            <Button variant="ghost" flush="end" onClick={close} className="md:hidden">
              Cancel
            </Button>
          </div>

          {capturing && result.tokens.length > 0 && (
            <ParseReadout tokens={result.tokens} lookups={lookups} className="order-3 shrink-0 border-b border-line px-4 max-md:border-t max-md:border-b-0" />
          )}

          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={mode === "new-task" ? "New task actions" : "Results"}
            className={cx("order-4 max-h-100 min-h-0 overflow-y-auto overscroll-contain p-2 max-md:order-2 max-md:max-h-none max-md:flex-1", !flat.length && "hidden")}
          >
            {groups.map((g, gi) => (
              <div key={g.name} role="group" aria-labelledby={`${listId}-g-${g.name}`}>
                {/* Headings after the first sit 8px further from the group above and 4px above their
                    own first row, so each binds to its items. */}
                <div
                  id={`${listId}-g-${g.name}`}
                  role="presentation"
                  className={cx("flex h-7 px-2 text-meta font-medium text-fg-3", gi === 0 ? "items-center" : "mt-2 items-end pb-1")}
                >
                  {g.name}
                </div>
                {g.items.map((item) => {
                  index++;
                  const selected = item === active;
                  return (
                      <div
                        key={item.id}
                        id={`${listId}-${item.id}`}
                        role="option"
                        aria-selected={selected}
                        aria-disabled={item.disabled || undefined}
                        aria-checked={item.checked}
                        data-item={item.id}
                        data-index={index}
                        onPointerMove={() => {
                          if (!item.disabled && !selected) setActiveId(item.id);
                        }}
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={() => run(item)}
                        className={cx(
                          "flex h-10 cursor-default items-center gap-3 rounded-md px-2 text-ui max-md:h-11",
                          selected ? "bg-menu-selected text-fg [&_svg]:text-fg" : "text-fg-2 [&_svg]:text-fg-3",
                          item.disabled && "opacity-45",
                        )}
                      >
                        <span className="flex size-4 shrink-0 items-center justify-center">
                          {item.leading ?? (item.icon ? <Icon icon={item.icon} /> : null)}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.hint ? (
                          <span className="shrink-0 text-meta text-fg-3">{item.hint}</span>
                        ) : item.checked ? (
                          <Icon icon={Check} className="text-fg" />
                        ) : item.kbd ? (
                          <Kbd combo={item.kbd} aria-hidden className="max-md:hidden" />
                        ) : null}
                      </div>
                  );
                })}
              </div>
            ))}
          </div>

          {/* New task mode's rows already carry ↵, ⇧↵, ⌘↵ and Tab, and the input row its esc. */}
          {mode === "search" && (
            <PaletteFooter enter={ideaPicked ? "Add idea" : noMatch && !chosen ? "Add task" : "Open"} details={ideaPicked} offline={offline} />
          )}
        </div>
      </div>
    </dialog>
  );
}

/**
 * The rows for a typed query, in order, and whether the text is new. Rows rank by match, and
 * groups follow their best row, so the first row, the one ↵ runs, is always the best match and
 * never a Suggested action that merely mentions the words. Rows the words name (isStrongMatch:
 * "plan day" names Plan my day) come before rows they only brush past ("plan trip" in a long
 * essay task). The "New task “…”" echo row matches only as "New task"; when no row is named it
 * comes first and `noMatch` is true, so ↵ captures the text, and otherwise it comes last. The idea
 * row always follows it.
 */
export function searchRows(items: Item[], query: string, used: Record<string, number> = {}): { shown: Item[]; noMatch: boolean } {
  const ideaEcho = items.find((i) => i.id === IDEA_ECHO);
  const echo = items.find((i) => i.id === "create:task");
  const results = fuzzySearch(
    items.filter((i) => i !== ideaEcho),
    query,
    {
      text: (i) => i.matchText ?? i.label,
      keywords: (i) => i.keywords ?? [],
      usedAt: (i) => used[i.id],
    },
  );
  const named = results.some((r) => r.strong && r.item !== echo);
  const ranked = [...results.filter((r) => r.strong), ...results.filter((r) => !r.strong)].map((r) => r.item);
  const counts = new Map<GroupName, number>();
  const shown = ranked.filter((i) => {
    if (i === echo) return false; // placed below, never cut by the group's limit
    const n = (counts.get(i.group) ?? 0) + 1;
    counts.set(i.group, n);
    return n <= (LIMIT[i.group] ?? Infinity);
  });
  if (echo) {
    // First when no row is named; else where "New task" ranked, or last.
    const rank = ranked.indexOf(echo);
    const at = !named ? 0 : rank < 0 ? -1 : shown.findIndex((i) => ranked.indexOf(i) > rank);
    shown.splice(at < 0 ? shown.length : at, 0, echo, ...(ideaEcho ? [ideaEcho] : []));
  }
  return { shown, noMatch: !named };
}

/**
 * The setup interview's command (§5.15): suggested while one is unfinished, since Finish later
 * promised it resumes where it stopped, and otherwise a command away in General. It needs the
 * assistant, so offline it shows disabled with the reason. None on /welcome, which has its own.
 */
export function setupCommand(
  setup: ShellData["setup"],
  opts: { offline: boolean; pathname: string; run: () => void },
): Item | null {
  if (!setup || opts.pathname === "/welcome") return null;
  const active = setup.status === "active";
  return {
    id: "general:setup",
    group: active && !opts.offline ? "Suggested" : "General",
    label: active ? "Continue setup" : setup.status === "done" ? "Run setup again" : "Start setup",
    icon: ListChecks,
    hint: opts.offline ? OFFLINE_HINT : active ? `${setup.covered} of ${setup.topics} topics` : undefined,
    disabled: opts.offline,
    keywords: ["setup interview", "onboarding", "welcome", "get to know me", "profile"],
    run: opts.run,
  };
}

/**
 * The search footer's key hints (§3.5). Offline, Tab and ⌘↵ stay as one hint that says why they
 * do nothing (§3.12); pressing either says so in a toast too.
 */
export function PaletteFooter({ enter, details, offline }: { enter: string; details: boolean; offline: boolean }) {
  return (
    <footer className="order-5 flex h-9 shrink-0 items-center gap-4 border-t border-line px-4 text-meta text-fg-3 max-md:hidden">
      <Hint combo="enter" label={enter} />
      {details && <Hint combo="shift+enter" label="Add details" />}
      {offline ? (
        <Hint combo={["tab", "mod+enter"]} label={OFFLINE_HINT} />
      ) : (
        <>
          <Hint combo="tab" label="Ask the assistant" />
          <Hint combo="mod+enter" label="Let the assistant file it" />
        </>
      )}
      <Hint combo="escape" label="Close" />
    </footer>
  );
}

/** A footer key hint. Several combos share one label ("Tab ⌘↵ Assistant offline"). */
function Hint({ combo, label }: { combo: string | string[]; label: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {[combo].flat().map((c) => (
        <Kbd key={c} combo={c} aria-hidden />
      ))}
      {label}
    </span>
  );
}

function fromCommand(c: PaletteCommand, go: (fn: () => void) => () => void, offline = false): Item {
  const unavailable = Boolean(c.ask && offline);
  return {
    id: c.id,
    group: c.group,
    label: c.label,
    icon: c.icon,
    kbd: unavailable ? undefined : c.kbd,
    hint: unavailable ? OFFLINE_HINT : c.hint,
    keywords: c.keywords,
    disabled: c.disabled || unavailable,
    checked: c.checked,
    run: go(c.run),
  };
}

