"use client";

import { Suspense, useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, Ellipsis, Inbox, Plus, Search } from "lucide-react";
import { useData } from "@/lib/client";
import { runPageShortcut, usePageShortcutLabel } from "@/lib/keys";
import type { Project } from "@/lib/types";
import { buttonClass, IconButton } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/Menu";
import { cx } from "@/components/ui/utils";
import { getPageCommands, getPageCreates, openPalette, usePageCreates, type PaletteCommand } from "./CommandPalette";
import { togglePanel, usePanel } from "./Inspector";
import { navFor } from "./nav";
import { OFFLINE_HINT, useAssistantOffline, useShell } from "./useShell";

/*
 * The mobile top bar (docs/DESIGN.md §3.9): the page title (or a back chevron and the title on
 * a detail view), then ⋯ for page actions, Inbox with its count as text, and + for the page's own
 * create (New task where the page's thing is a task). Capture and Inbox are one tap from every
 * screen. Not an h1: the page keeps its own.
 */

// ---------- A page's own title control ----------

let pageTitle: ReactNode | null = null;
const titleListeners = new Set<() => void>();
const setPageTitle = (node: ReactNode | null) => {
  pageTitle = node;
  titleListeners.forEach((l) => l());
};
const subscribeTitle = (l: () => void) => {
  titleListeners.add(l);
  return () => {
    titleListeners.delete(l);
  };
};

/**
 * Puts a page's own control in the phone top bar's title place while the page is mounted (Calendar:
 * an "October ▾" month button and the today chip), instead of the plain place name, which stays as
 * the bar's screen-reader text. Pass null to show the plain title. Only seen below 768px.
 */
export function usePageTopBarTitle(node: ReactNode | null): void {
  useLayoutEffect(() => {
    setPageTitle(node);
  });
  useEffect(() => () => setPageTitle(null), []);
}

// ---------- A page's own + ----------

export type TopBarNew = { label: string; run: () => void };

let pageNew: TopBarNew | null = null;
/** The snapshot TopBar reads: the label only, so a page's re-render (a new `run`) doesn't re-render the bar. */
let pageNewLabel: string | null = null;
const newListeners = new Set<() => void>();
const setPageNew = (next: TopBarNew | null) => {
  pageNew = next;
  const label = next?.label ?? null;
  if (label === pageNewLabel) return;
  pageNewLabel = label;
  newListeners.forEach((l) => l());
};
const subscribeNew = (l: () => void) => {
  newListeners.add(l);
  return () => {
    newListeners.delete(l);
  };
};

/**
 * Makes the phone top bar's + create the page's own thing while the page is mounted (Calendar on a
 * phone: { label: "New event", run: newEvent }); `label` is also the button's name. Without it the
 * + follows the page's N, its primary create (§3.10; see usePlus). Only seen below 768px.
 */
export function usePageTopBarNew(action: TopBarNew | null): void {
  useLayoutEffect(() => {
    setPageNew(action);
  });
  // A layout cleanup, so leaving a page clears it before the next page sets its own.
  useLayoutEffect(() => () => setPageNew(null), []);
}

export function TopBar() {
  return (
    <Suspense fallback={<TopBarView pathname={null} />}>
      <TopBarWithPath />
    </Suspense>
  );
}

function TopBarWithPath() {
  return <TopBarView pathname={usePathname()} />;
}

/** "ZamonPrep" with a way back to Projects on a project workspace; the place name elsewhere. */
function useTitle(pathname: string | null): { title: string; back: { href: string; label: string } | null } {
  const projectId = pathname?.match(/^\/projects\/(\d+)$/)?.[1];
  const { data: projects } = useData<Project[]>(projectId ? "/api/data/projects" : null);
  if (projectId) {
    const name = projects?.find((p) => p.id === Number(projectId))?.name ?? "Project";
    return { title: name, back: { href: "/projects", label: "Projects" } };
  }
  // The setup interview isn't in the nav; it leads back to Today.
  if (pathname === "/welcome") return { title: "Setup", back: { href: "/", label: "Today" } };
  return { title: navFor(pathname)?.label ?? "Personal OS", back: null };
}

/** The page's scroll region (#content), which scrolls under the bar. */
function subscribeContent(onChange: () => void) {
  const el = document.getElementById("content");
  el?.addEventListener("scroll", onChange, { passive: true });
  return () => el?.removeEventListener("scroll", onChange);
}
/**
 * True once #content has scrolled under the bar, unless the page shows a SubBar, which sticks to
 * the top on phones and draws that edge itself (a phone HeaderBar scrolls away with the page).
 */
function contentScrolled() {
  const el = document.getElementById("content");
  if (!el || el.scrollTop <= 0) return false;
  return ![...el.querySelectorAll("[data-subbar]")].some((bar) => bar.getClientRects().length > 0);
}

function TopBarView({ pathname }: { pathname: string | null }) {
  const { title, back } = useTitle(pathname);
  const router = useRouter();
  const shell = useShell();
  const inboxOpen = usePanel().kind === "inbox";
  const count = (shell?.inbox.unread ?? 0) + (shell?.inbox.pending ?? 0);
  // Once the page scrolls under it, the bar draws its hairline, as the desktop HeaderBar does.
  const stuck = useSyncExternalStore(subscribeContent, contentScrolled, () => false);
  const custom = useSyncExternalStore(subscribeTitle, () => pageTitle, () => null);
  const newLabel = useSyncExternalStore(subscribeNew, () => pageNewLabel, () => null);
  return (
    <header
      data-stuck={stuck ? "" : undefined}
      className={cx(
        "flex h-[calc(48px+env(safe-area-inset-top))] shrink-0 items-center border-b border-transparent bg-surface pt-[env(safe-area-inset-top)] pr-1 pl-4 [--ring-gap:var(--surface)]",
        "data-stuck:border-line",
      )}
    >
      {back && (
        <span className="-ml-3">
          <IconButton icon={ChevronLeft} label={`Back to ${back.label}`} onClick={() => router.push(back.href)} />
        </span>
      )}
      {custom ? (
        <div className="flex min-w-0 flex-1 items-center">
          <span className="sr-only">{title}</span>
          {custom}
        </div>
      ) : (
        <p className="min-w-0 flex-1 truncate text-heading text-fg">{title}</p>
      )}
      <Menu label="Page actions" placement="bottom-end" trigger={<IconButton icon={Ellipsis} label="Page actions" />}>
        <PageActions />
      </Menu>
      <button
        type="button"
        data-touch=""
        aria-pressed={inboxOpen}
        aria-label={count ? `Inbox, ${count} waiting` : "Inbox"}
        onClick={() => togglePanel("inbox")}
        className={buttonClass({ variant: "ghost", size: "md" })}
      >
        <Icon icon={Inbox} size={20} strokeWidth={1.75} />
        {count > 0 && <span className={cx("text-ui tabular", (shell?.inbox.pending ?? 0) > 0 && "font-semibold")}>{count}</span>}
      </button>
      <PlusButton registered={newLabel} />
    </header>
  );
}

type Plus = { label: string; run: () => void } | { label: string; menu: PaletteCommand[] };

/**
 * What the + creates (§3.9), in order: a page's usePageTopBarNew; else the page's primary create,
 * the Create command that carries its N key (New project, New goal, Import syllabus…), the same
 * run as ⋯ › Create; else, where N opens a choice (Learning's New ▾), that choice as a menu of the
 * page's Create commands; else N itself; else New task. So the phone + always matches the
 * desktop primary and the N key on the same page.
 */
function usePlus(registered: string | null): Plus {
  const creates = usePageCreates();
  const nLabel = usePageShortcutLabel("n");
  const fresh = (id: string) => () => getPageCreates().find((c) => c.id === id)?.run();
  if (registered) return { label: registered, run: () => pageNew?.run() };
  const primary = creates.find((c) => c.kbd === "n");
  if (primary) return { label: primary.label, run: fresh(primary.id) };
  if (nLabel && creates.length > 1) return { label: nLabel, menu: creates };
  if (nLabel) return { label: nLabel, run: () => void runPageShortcut("n") };
  return { label: "New task", run: () => openPalette({ mode: "new-task" }) };
}

function PlusButton({ registered }: { registered: string | null }) {
  const plus = usePlus(registered);
  if ("run" in plus) return <IconButton icon={Plus} label={plus.label} onClick={plus.run} />;
  return (
    <Menu label="New" placement="bottom-end" trigger={<IconButton icon={Plus} label={plus.label} />}>
      {plus.menu.map((c) => (
        <MenuItem key={c.id} icon={c.icon} onSelect={() => getPageCreates().find((f) => f.id === c.id)?.run()}>
          {c.label}
        </MenuItem>
      ))}
    </Menu>
  );
}

const PAGE_GROUPS: PaletteCommand["group"][] = [
  "Suggested",
  "View",
  "This task",
  "This project",
  "This course",
  "Create",
  "Ask the assistant",
];
/** The page's Suggested commands are its own header actions here ("This page"). */
const groupLabel = (group: PaletteCommand["group"]) => (group === "Suggested" ? "This page" : group);

/**
 * The page's own commands (its header actions, view choices, Ask prompts and secondary creates),
 * read when the menu opens. View items show a check on the current one. Ask items carry data-ask
 * and, with no API key, render disabled with "Assistant offline" (§3.12), as they do in the
 * palette.
 */
function PageActions() {
  const offline = useAssistantOffline();
  const cmds = getPageCommands();
  const groups = PAGE_GROUPS.map((g) => ({ group: g, items: cmds.filter((c) => c.group === g) })).filter((g) => g.items.length);
  return (
    <>
      {groups.map(({ group, items }, i) => (
        <div key={group} role="none">
          {i > 0 && <MenuSeparator />}
          <MenuLabel>{groupLabel(group)}</MenuLabel>
          {items.map((c) => {
            const ask = group === "Ask the assistant" || Boolean(c.ask);
            return (
              <MenuItem
                key={c.id}
                icon={c.icon}
                disabled={c.disabled || (ask && offline)}
                hint={ask && offline ? OFFLINE_HINT : c.hint}
                checked={c.checked}
                destructive={c.destructive}
                data-ask={ask ? "" : undefined}
                onSelect={c.run}
              >
                {c.label}
              </MenuItem>
            );
          })}
        </div>
      ))}
      {groups.length > 0 && <MenuSeparator />}
      <MenuItem icon={Search} onSelect={() => openPalette()}>
        Search
      </MenuItem>
    </>
  );
}

