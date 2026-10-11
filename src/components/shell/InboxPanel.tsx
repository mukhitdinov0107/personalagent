"use client";

import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarClock,
  ChartColumn,
  Clock,
  Dumbbell,
  Ellipsis,
  Flag,
  GraduationCap,
  Info,
  RotateCw,
  Target,
  X,
  type LucideIcon,
} from "lucide-react";
import { deferCommit, mutate, readCache, useData, useNow, type CacheDraft } from "@/lib/client";
import { fmtDuration, parseUtc, pluralize, relTime } from "@/lib/format";
import { workdayOf } from "@/lib/day";
import { isWorkingTime, type WorkingHours } from "@/lib/freewindow";
import { useShortcut } from "@/lib/keys";
import type { AppNotification, PendingAction, ScoredTask, ShellData } from "@/lib/types";
import { ApprovalRow } from "@/components/assistant/ApprovalRow";
import { SIGNAL_ICON, type SignalKind } from "@/components/assistant/SignalRow";
import { signalActions } from "@/components/assistant/signalActions";
import { askAssistant } from "@/components/assistant/store";
import { startFocusOn, taskActions } from "@/components/task/actions";
import { Button, IconButton } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { ErrorRow, Skeleton } from "@/components/ui/States";
import { cx, focusRing, hoverFill, quoted } from "@/components/ui/utils";
import { InspectorBody, InspectorHeader, closePanel, openPanel } from "./Inspector";
import { NOTIFICATIONS_URL } from "./InboxSync";
import { SHELL_URL, useShell } from "./useShell";

/*
 * The Inbox (docs/DESIGN.md §3.6): approvals the assistant is waiting on, then today's and
 * earlier nudges. Opening it never marks anything read; an item is read when it is opened, acted
 * on, toggled with U, or with Mark all read. J and K move, ↵ runs the item's verb, U toggles
 * read and E dismisses with Undo.
 */

const APPROVALS_URL = "/api/notifications?approvals=1";

const KIND_ICON: Record<string, LucideIcon> = {
  exam: GraduationCap,
  free_window: Clock,
  avoidance: RotateCw,
  fitness: Dumbbell,
  habit: Target,
  deadline: Flag,
  pattern: ChartColumn,
  // The morning plan and the weekly review, as Today's Plan my day and Weekly review wear it.
  plan: CalendarClock,
  review: CalendarClock,
};

/** A pattern nudge wears its signal's icon, as the same signal does on Today and Review; others their kind's. */
function nudgeIcon(n: AppNotification): LucideIcon {
  const signal = n.kind === "pattern" ? n.meta?.signal : undefined;
  if (signal && signal in SIGNAL_ICON) return SIGNAL_ICON[signal as SignalKind];
  return KIND_ICON[n.kind] ?? Info;
}

const RANKED_URL = "/api/tasks/ranked";

/**
 * The nudge's task while it is still open, with its estimate. The ranked cache knows about a
 * completion made a moment ago (it holds every open task); without it, the status the list carried.
 */
function openTaskOf(n: AppNotification): { id: number; estimate: number | null } | null {
  const id = n.task_id;
  if (id == null) return null;
  const isOpen = (status: string | null | undefined) => status === "todo" || status === "in_progress";
  const ranked = readCache<ScoredTask[]>(RANKED_URL);
  if (Array.isArray(ranked)) {
    const t = ranked.find((x) => x.id === id);
    return t && isOpen(t.status) ? { id, estimate: t.estimate_min ?? null } : null;
  }
  return isOpen(n.task_status) ? { id, estimate: n.task_estimate ?? null } : null;
}

type Profile = { profile: WorkingHours };

// ---------- Changes (optimistic) ----------

const patchItems = (c: CacheDraft, fn: (list: AppNotification[]) => AppNotification[]) =>
  c.update<AppNotification[]>(NOTIFICATIONS_URL, (list) => (Array.isArray(list) ? fn(list) : list));
const patchUnread = (c: CacheDraft, delta: number | "zero") =>
  c.update<ShellData>(SHELL_URL, (s) => ({
    ...s,
    inbox: { ...s.inbox, unread: delta === "zero" ? 0 : Math.max(0, s.inbox.unread + delta) },
  }));
const stamp = () => new Date().toISOString().slice(0, 19).replace("T", " ");

function setRead(n: AppNotification, read: boolean) {
  if (Boolean(n.read_at) === read) return;
  void mutate(NOTIFICATIONS_URL, "POST", { action: read ? "read" : "unread", id: n.id }, {
    optimistic: (c) => {
      patchItems(c, (list) => list.map((x) => (x.id === n.id ? { ...x, read_at: read ? stamp() : null } : x)));
      patchUnread(c, read ? -1 : 1);
    },
    toast: false,
  }).catch(() => undefined);
}

function dismiss(n: AppNotification) {
  deferCommit(NOTIFICATIONS_URL, "POST", { action: "dismiss", id: n.id }, {
    optimistic: (c) => {
      patchItems(c, (list) => list.filter((x) => x.id !== n.id));
      if (!n.read_at) patchUnread(c, -1);
    },
    toast: `Dismissed ${quoted(n.title)}`,
    error: `Couldn't dismiss ${quoted(n.title)}.`,
  });
}

function markAllRead() {
  void mutate(NOTIFICATIONS_URL, "POST", { action: "read_all" }, {
    optimistic: (c) => {
      const at = stamp();
      patchItems(c, (list) => list.map((x) => (x.read_at ? x : { ...x, read_at: at })));
      patchUnread(c, "zero");
    },
    toast: "Couldn't mark the inbox read.",
  }).catch(() => undefined);
}

function clearAll(count: number) {
  deferCommit(NOTIFICATIONS_URL, "POST", { action: "dismiss_all" }, {
    optimistic: (c) => {
      patchItems(c, () => []);
      patchUnread(c, "zero");
    },
    toast: `Cleared ${pluralize(count, "item")}`,
    error: "Couldn't clear the inbox.",
  });
}

/** Every row keyboard focus can rest on, in order: approval groups and the nudges' title buttons. */
const STOPS = "[data-approval] > [role=group], [data-row-main]";

/**
 * Before a row leaves the list, hands focus to the next row, else the previous one, else the
 * panel, so a decision or a dismissal never drops focus to the page. Only when focus is in that row.
 */
function handOff(row: Element | null | undefined) {
  if (!row?.contains(document.activeElement)) return;
  const list = row.closest("[data-inbox-list]");
  const stops = [...(list?.querySelectorAll<HTMLElement>(STOPS) ?? [])];
  const at = stops.findIndex((s) => row.contains(s));
  const next = stops.slice(at + 1).find((s) => !row.contains(s)) ?? stops.slice(0, Math.max(0, at)).at(-1);
  (next ?? row.closest<HTMLElement>("[data-inspector] [tabindex='-1']"))?.focus();
}

/** Starts focus on a nudge's task: the cached ranked task when there is one, else by id. */
function startFocus(taskId: number, minutes?: number) {
  const task = readCache<ScoredTask[]>(RANKED_URL)?.find((t) => t.id === taskId);
  if (task) void taskActions.startFocus(task, minutes);
  else void startFocusOn(taskId, minutes);
  closePanel();
}

// ---------- Panel ----------

type Verb = { label: string; run: () => void };

export default function InboxPanel() {
  const { data: items, error, reload } = useData<AppNotification[]>(NOTIFICATIONS_URL);
  const { data: approvals } = useData<PendingAction[]>(APPROVALS_URL);
  const { data: prefs } = useData<Profile>("/api/profile");
  const offline = useShell()?.hasApiKey === false;
  const now = useNow();
  const router = useRouter();
  const [resolved, setResolved] = useState<number[]>([]);

  const list = [...(Array.isArray(items) ? items : [])].sort(
    (a, b) => parseUtc(b.created_at).getTime() - parseUtc(a.created_at).getTime() || b.id - a.id,
  );
  const waiting = (approvals ?? []).filter((a) => a.status === "pending" && !resolved.includes(a.id));
  const unread = list.filter((n) => !n.read_at).length;
  const hours = prefs?.profile;
  // Today starts at the day's rollover (lib/day), so at 00:30 in a workday that runs to 01:00 the
  // evening's nudges are still today's, as the rules that sent them count them.
  const today = now ? (hours ? workdayOf(now, hours).dayStart : new Date(now.getFullYear(), now.getMonth(), now.getDate())).getTime() : 0;
  const todays = list.filter((n) => parseUtc(n.created_at).getTime() >= today);
  const earlier = list.filter((n) => parseUtc(n.created_at).getTime() < today);
  const hm = now ? `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` : null;
  const quiet = Boolean(hours && hm && !isWorkingTime(hm, hours));

  const go = (href: string) => {
    router.push(href);
  };

  /** Opening an item: its task in the Inspector, else its page. Marks it read. */
  const open = (n: AppNotification) => {
    setRead(n, true);
    if (n.task_id) openPanel("task", n.task_id);
    else if (n.url) go(n.url);
  };

  const verbFor = (n: AppNotification): Verb => {
    const act = (fn: () => void) => () => {
      setRead(n, true);
      fn();
    };
    // "Start …" only while the task is open; a nudge about a finished task just opens it.
    const task = openTaskOf(n);
    if ((n.kind === "exam" || n.kind === "deadline") && task)
      return { label: `Start ${fmtDuration(25, "sentence")}`, run: act(() => startFocus(task.id, 25)) };
    // Graded work with nothing started opens its course, where Plan prep is: a click here never
    // spends an assistant run on its own.
    if (n.kind === "exam" && !n.task_id) {
      const href = n.url ?? "/university";
      return { label: href.includes("panel=course:") ? "Open course" : "Open University", run: act(() => go(href)) };
    }
    // A plan or review that couldn't be made: run it again, as Today's Plan my day and Review's
    // Run weekly review do.
    const ask = n.meta?.ask;
    if ((n.kind === "plan" || n.kind === "review") && ask && !offline)
      return { label: n.kind === "plan" ? "Plan my day" : "Run weekly review", run: act(() => askAssistant(ask)) };
    if (n.kind === "plan") return { label: "Open Today", run: act(() => go(n.url ?? "/")) };
    if (n.kind === "review") return { label: "Open Review", run: act(() => go("/analytics")) };
    if (n.kind === "free_window" && task)
      return { label: task.estimate ? `Start ${fmtDuration(task.estimate, "sentence")}` : "Start focus", run: act(() => startFocus(task.id)) };
    if (n.kind === "avoidance" && task) return { label: `Start ${fmtDuration(10, "sentence")}`, run: act(() => startFocus(task.id, 10)) };
    if (n.kind === "fitness" && !offline) {
      // The workout gap's own verb (§4.19), so it drafts the same prompt as Today and Fitness.
      const [slot] = signalActions("workout_gap", { go, surface: "inbox" });
      return { label: slot.label, run: act(slot.onClick) };
    }
    if (n.kind === "habit") return { label: "Open habits", run: act(() => go("/goals#habits")) };
    if (n.kind === "pattern") {
      // The signal's own verb, as on Today and Review ("Open Tasks", "Turn learning into a build").
      const signal = n.meta?.signal;
      const ranked = n.task_id != null ? readCache<ScoredTask[]>(RANKED_URL)?.find((t) => t.id === n.task_id) : undefined;
      const [verb] =
        signal && signal in SIGNAL_ICON
          ? signalActions(signal as SignalKind, { go, surface: "inbox", title: n.title, task: ranked, taskId: n.task_id }).filter(
              (a) => !(a.ask && offline),
            )
          : [];
      if (verb) return { label: verb.label, run: act(verb.onClick) };
      return { label: "Open Review", run: act(() => go("/analytics")) };
    }
    return { label: "Open", run: () => open(n) };
  };

  /*
   * Keys (§3.6), through the one registry so the ? sheet lists them and E on Dismiss is true: J/K
   * (and the arrows) move between rows, U toggles read and E dismisses, wherever focus is in a row,
   * its action buttons included. Outside the list they pass the key on (a page list's J/K).
   */
  const focusedNudge = () => {
    const el = document.activeElement;
    const row = el instanceof HTMLElement ? el.closest<HTMLElement>("[data-inbox-list] [data-nudge]") : null;
    const n = row ? list.find((x) => String(x.id) === row.dataset.nudge) : undefined;
    return row && n ? { row, n } : null;
  };
  const move = (by: 1 | -1) => () => {
    const el = document.activeElement;
    const box = el instanceof HTMLElement ? el.closest<HTMLElement>("[data-inbox-list]") : null;
    if (!box) return false;
    const mains = [...box.querySelectorAll<HTMLElement>("[data-row-main]")];
    const at = mains.findIndex((m) => m.closest("[data-nudge]")?.contains(el));
    mains[at < 0 ? (by > 0 ? 0 : mains.length - 1) : Math.min(mains.length - 1, Math.max(0, at + by))]?.focus();
  };
  const withNudge = (fn: (hit: { row: HTMLElement; n: AppNotification }) => void) => () => {
    const hit = focusedNudge();
    if (!hit) return false;
    fn(hit);
  };
  const meta = { group: "Inbox" } as const;
  useShortcut("inspector", ["j", "down"], move(1), { ...meta, label: "Next item", repeat: true });
  useShortcut("inspector", ["k", "up"], move(-1), { ...meta, label: "Previous item", repeat: true });
  useShortcut("inspector", "u", withNudge(({ n }) => setRead(n, !n.read_at)), { ...meta, label: "Mark read or unread" });
  useShortcut(
    "inspector",
    "e",
    withNudge(({ row, n }) => {
      handOff(row);
      dismiss(n);
    }),
    { ...meta, label: "Dismiss" },
  );
  // ↵ on a row's title runs its verb. The registry leaves Enter on a button to the button, so the
  // title handles it here; the binding lists it in the ? sheet.
  const runVerb = withNudge(({ n }) => verbFor(n).run());
  useShortcut("inspector", "enter", runVerb, { ...meta, label: "Run the item's action" });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if ((e.target as HTMLElement).dataset.rowMain === undefined) return;
    if (runVerb() === false) return;
    e.preventDefault();
    e.stopPropagation();
  };

  /** An approval was decided: focus moves on before its row leaves. */
  const resolve = (id: number) => {
    handOff(document.querySelector(`[data-inbox-list] [data-approval="${id}"]`));
    setResolved((r) => [...r, id]);
  };

  const loading = items === null && !error;
  const empty = !loading && !error && list.length === 0 && waiting.length === 0;

  return (
    <>
      <InspectorHeader
        breadcrumb={<h2 className="text-heading text-fg">Inbox</h2>}
        actions={
          <>
            <Button variant="ghost" size="sm" disabled={!unread} onClick={markAllRead}>
              Mark all read
            </Button>
            <Menu label="Inbox actions" placement="bottom-end" trigger={<IconButton icon={Ellipsis} label="More" />}>
              <MenuItem destructive disabled={!list.length} onSelect={() => clearAll(list.length)}>
                Clear all
              </MenuItem>
            </Menu>
          </>
        }
      />
      <InspectorBody>
        <div data-inbox-list="" onKeyDown={onKeyDown} className="-mx-3 flex flex-col">
          {error && items === null && <ErrorRow message="Couldn't load the inbox." detail={error} onRetry={() => void reload()} className="px-3" />}
          {loading && (
            <div aria-hidden className="flex flex-col gap-2 px-3 pt-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          )}
          {empty && (
            <p className="px-3 py-2 text-ui text-fg-3">
              {quiet && hours ? `Quiet hours. Suggestions resume at ${hours.workday_start}.` : "All clear."}
            </p>
          )}

          {waiting.length > 0 && (
            <Section title="Needs approval" list={false}>
              {/* ApprovalRow brings its own px-3, so its icon and text line up with the nudges below. */}
              <div className="flex flex-col gap-1 pb-2">
                {waiting.map((a) => (
                  <div key={a.id} data-approval={a.id}>
                    <ApprovalRow action={a} onResolved={resolve} />
                  </div>
                ))}
              </div>
            </Section>
          )}
          {todays.length > 0 && (
            <Section title="Today">
              {todays.map((n) => (
                <NudgeRow key={n.id} n={n} now={now} verb={verbFor(n)} onOpen={() => open(n)} />
              ))}
            </Section>
          )}
          {earlier.length > 0 && (
            <Section title="Earlier">
              {earlier.map((n) => (
                <NudgeRow key={n.id} n={n} now={now} verb={verbFor(n)} onOpen={() => open(n)} />
              ))}
            </Section>
          )}
        </div>
      </InspectorBody>
    </>
  );
}

/** A titled group: nudges as a list of rows; approvals (`list={false}`) as their own groups. */
function Section({ title, list = true, children }: { title: string; list?: boolean; children: ReactNode }) {
  const Body = list ? "ul" : "div";
  return (
    <section className="mt-2 first:mt-0">
      <h3 className="flex h-7 items-center px-3 text-meta font-medium text-fg-3">{title}</h3>
      <Body className="flex flex-col">{children}</Body>
    </section>
  );
}

function NudgeRow({ n, now, verb, onOpen }: { n: AppNotification; now: Date | null; verb: Verb; onOpen: () => void }) {
  const unread = !n.read_at;
  const onDismiss = (e: MouseEvent<HTMLButtonElement>) => {
    handOff(e.currentTarget.closest("[data-nudge]"));
    dismiss(n);
  };
  return (
    <li
      data-nudge={n.id}
      className={cx(
        "group/n relative flex min-h-14 gap-3 rounded-md px-3 py-2.5 has-[:focus-visible]:bg-(--plane-hover,var(--hover))",
        hoverFill,
      )}
    >
      {/* The unread dot hangs in the row's left padding, centred on the title's first line, so
          the title, its wrapped lines and the body all start at the same x. */}
      {unread && <span aria-hidden className="absolute top-4 left-0.5 size-1.5 rounded-full bg-fg max-md:top-4.5" />}
      <Icon icon={nudgeIcon(n)} className="mt-px text-fg-3 max-md:mt-0.75" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          <button
            type="button"
            data-row-main=""
            onClick={onOpen}
            className={cx(
              "min-w-0 flex-1 rounded-sm text-left text-ui font-medium after:absolute after:inset-0 after:rounded-md max-md:text-touch",
              unread ? "text-fg" : "text-fg-2",
              focusRing,
            )}
          >
            {unread && <span className="sr-only">Unread: </span>}
            {n.title}
          </button>
          <time dateTime={parseUtc(n.created_at).toISOString()} className="shrink-0 text-meta text-fg-3 tabular">
            {now ? relTime(n.created_at, now) : ""}
          </time>
        </div>
        {n.body && <p className="mt-0.5 line-clamp-2 text-meta text-fg-3">{n.body}</p>}
        {/* The actions sit in flow under the body for every pointer, so they never cover the title
            they act on and the row never changes height: hover and keyboard focus fade them in
            (a click or a tap that moves focus on to the next row leaves it unmarked), touch always
            shows them. Positioned with z-10, above the title's row-wide hit area (its ::after),
            so a click on an action never opens the row. */}
        <div
          className={cx(
            "relative z-10 mt-2 flex items-center gap-1",
            "opacity-0 group-hover/n:opacity-100 group-has-[:focus-visible]/n:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100",
          )}
        >
          <Button size="sm" onClick={verb.run}>
            {verb.label}
          </Button>
          <Button variant="ghost" size="sm" onClick={onDismiss}>
            Not now
          </Button>
          <IconButton icon={X} label="Dismiss" kbd="e" onClick={onDismiss} />
        </div>
      </div>
    </li>
  );
}

