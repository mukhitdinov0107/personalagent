"use client";

import {
  Component,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { useScopeLayer, useShortcut } from "@/lib/keys";
import { PHONE_QUERY } from "@/lib/usePhone";
import { IconButton } from "@/components/ui/Button";
import { ErrorRow } from "@/components/ui/States";
import { SHEET_HANDLE, SheetGrabber, useSheetDrag } from "@/components/ui/useSheetDrag";
import { cx } from "@/components/ui/utils";
import { PANELS } from "./panels";

/*
 * The one right-side panel (docs/DESIGN.md §3.4). Its state is a single URL param,
 * ?panel=<kind>[:<id>], so only one panel can exist and Back closes it.
 *
 * - Opening from closed pushes a history entry; switching panels replaces it.
 * - Esc and × go back when this session pushed the entry, and replace it otherwise.
 * - It pushes beside the page when the content pane is at least 1200px wide, overlays the pane
 *   below that, and is a bottom sheet under 768px. A native <dialog>: show() when pushed,
 *   showModal() otherwise, for the inert page and top layer; the docked Assistant opens without
 *   taking focus.
 */

export type PanelKind = "task" | "goal" | "course" | "memory" | "content" | "review" | "import" | "inbox" | "assistant";

const KINDS: readonly PanelKind[] = ["task", "goal", "course", "memory", "content", "review", "import", "inbox", "assistant"];
/** Panels that follow you across routes (sidebar links keep them); entity panels close on navigation. */
export const PERSISTENT_PANELS: readonly PanelKind[] = ["inbox", "assistant"];

type PanelState = { kind: PanelKind | null; id: number | null };
const CLOSED: PanelState = { kind: null, id: null };

function parsePanel(raw: string | null): PanelState {
  if (!raw) return CLOSED;
  const [kind, rawId] = raw.split(":");
  if (!(KINDS as readonly string[]).includes(kind)) return CLOSED;
  const id = rawId ? Number(rawId) : NaN;
  return { kind: kind as PanelKind, id: Number.isFinite(id) ? id : null };
}

/** The ?panel value for a panel. */
export function panelParam(kind: PanelKind, id?: number | null): string {
  return id == null ? kind : `${kind}:${id}`;
}

// ---------- Store: the URL is the state ----------

let lastRaw: string | null = null;
let lastState: PanelState = CLOSED;
const listeners = new Set<() => void>();

function readPanel(): PanelState {
  const raw = new URLSearchParams(window.location.search).get("panel");
  if (raw !== lastRaw) {
    lastRaw = raw;
    lastState = parsePanel(raw);
  }
  return lastState;
}

/** Re-reads the URL for every subscriber (after our own history writes and router navigations). */
function notify() {
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

/** The history entry this session pushed by opening a panel from closed; closing it goes back. */
let pushedHref: string | null = null;
/** What had focus when the panel opened, so closing can hand focus back. */
let opener: HTMLElement | null = null;

/** The current URL with ?panel set or removed, keeping "task:12" readable (no %3A). */
function withPanel(value: string | null): string {
  const params = new URLSearchParams(window.location.search);
  if (value) params.set("panel", value);
  else params.delete("panel");
  const query = params.toString().replace(/(^|&)panel=([a-z]+)%3A/, "$1panel=$2:");
  return `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
}

/** Opens a panel from anywhere, replacing whatever panel is open (panels never stack). */
export function openPanel(kind: PanelKind, id?: number | null) {
  const value = panelParam(kind, id);
  const current = new URLSearchParams(window.location.search).get("panel");
  if (current === value) return;
  // Already docked beside the page: the run streams there.
  if (kind === "assistant" && !current && dockedShown) return;
  if (current) {
    const ours = pushedHref === window.location.href;
    window.history.replaceState(null, "", withPanel(value));
    if (ours) pushedHref = window.location.href;
  } else {
    const active = document.activeElement;
    opener = active instanceof HTMLElement && active !== document.body ? active : null;
    window.history.pushState(null, "", withPanel(value));
    pushedHref = window.location.href;
  }
  notify();
}

// ---------- The docked assistant ----------

/*
 * With no ?panel, a pane wide enough to keep the page's own layout beside it docks the Assistant
 * by default, so the thread is always one glance away (§3.4, errata rounds 5 and 6). The choice is
 * per device: × closes it until ⌘J docks it again. Narrower panes (a 1440 or 1512 window), overlay
 * and sheet widths open it on demand through ?panel=assistant. It never docks on the setup
 * interview, beside a full view of the thread (/ai), or with no API key (the sidebar says Offline).
 */

/** Push needs the pane at 1200px (§3.4); in the phone layout everything is a sheet (§2.11). */
export const PUSH_AT = 1200;
/**
 * Docking by default needs the 400px column plus 1200px for the page, so Today keeps its rail,
 * Tasks its reason column and Calendar its rail beside it: a pane of 1600px, about a 1840px window.
 */
export const DOCK_AT = 1600;
/** Routes with their own conversation on screen: the setup interview (§5.15). */
const NO_DOCK_ROUTE = /^\/welcome(?:\/|$)/;

/** Whether the Assistant may dock beside the page now; it shows docked when the person also left it on. */
export function canDock(s: { mode: Mode; roomy: boolean; allowed: boolean; pathname: string }): boolean {
  return s.mode === "push" && s.roomy && s.allowed && !NO_DOCK_ROUTE.test(s.pathname);
}

export type AssistantKey = "focus" | "close" | "dock" | "open";

/**
 * What ⌘J does (§3.4, §3.10). A full view of the thread on screen: its composer. The Assistant
 * shown beside the page (docked, or ?panel=assistant pushed): the first press moves into its
 * composer, the next (focus on a control inside it) closes it. Not shown: dock it where the pane
 * has room, else open the panel. Focus resting on the panel itself, not a control, counts as outside.
 */
export function assistantKey(s: { view: boolean; panel: PanelKind | null; docked: boolean; canDock: boolean; inside: boolean }): AssistantKey {
  if (s.view) return "focus";
  if (s.panel === "assistant" || (!s.panel && s.docked)) return s.inside ? "close" : "focus";
  return s.canDock && !s.panel ? "dock" : "open";
}

const DOCK_KEY = "pos:assistant:docked";
const dockListeners = new Set<() => void>();

function readDocked(): boolean {
  try {
    return localStorage.getItem(DOCK_KEY) !== "0";
  } catch {
    return true;
  }
}

function setDocked(on: boolean) {
  try {
    localStorage.setItem(DOCK_KEY, on ? "1" : "0");
  } catch {
    // Storage blocked: the choice holds for this page only.
  }
  dockListeners.forEach((l) => l());
}

function subscribeDock(listener: () => void) {
  dockListeners.add(listener);
  return () => void dockListeners.delete(listener);
}

/** What the host shows right now, kept by InspectorHost: the docked Assistant, and whether it may dock. */
let dockedShown = false;
let hostDocks = false;
/** ⌘J docked it: the docked panel's arrival takes focus to its composer this once. */
let focusOnDock = false;

/** True while the Assistant sits docked beside the page (no ?panel). */
export function isAssistantDocked(): boolean {
  return dockedShown;
}

/** Closes the panel: Back if this session opened it from closed, else a replace without ?panel. */
export function closePanel() {
  const current = new URLSearchParams(window.location.search).get("panel");
  // Closing the Assistant where it docks un-docks it, so it doesn't come straight back.
  if (hostDocks && (current ? parsePanel(current).kind === "assistant" : dockedShown)) setDocked(false);
  if (!current) return;
  if (pushedHref === window.location.href) {
    pushedHref = null;
    window.history.back();
    return;
  }
  window.history.replaceState(null, "", withPanel(null));
  notify();
}

/** Opens `kind`, or closes it when it is already the open panel (sidebar Inbox). */
export function togglePanel(kind: PanelKind) {
  const open = readPanel().kind;
  if (open === kind || (kind === "assistant" && !open && dockedShown)) closePanel();
  // Where the pane has room the Assistant docks again instead of taking a history entry.
  else if (kind === "assistant" && !open && hostDocks) setDocked(true);
  else openPanel(kind);
}

/**
 * ⌘J (§3.4): see assistantKey. `view` is true while a full view of the thread is on screen;
 * `focusComposer` moves focus into the composer on screen.
 */
export function pressAssistantKey(view: boolean, focusComposer: () => void) {
  const active = document.activeElement;
  const inside =
    active instanceof HTMLElement && active.closest("[data-inspector]") !== null && !active.matches("[data-inspector], [data-inspector-panel]");
  const action = assistantKey({ view, panel: readPanel().kind, docked: dockedShown, canDock: hostDocks, inside });
  if (action === "focus") focusComposer();
  else if (action === "close") closePanel();
  else if (action === "dock") {
    focusOnDock = true;
    setDocked(true);
    // The panel mounts on the next commit; a request it never took doesn't wait for a later arrival.
    window.setTimeout(() => (focusOnDock = false), 1000);
  } else openPanel("assistant");
}

/** The open panel, and ways to open or close it. Safe anywhere: no Suspense needed. */
export function usePanel(): {
  kind: PanelKind | null;
  id: number | null;
  open(kind: PanelKind, id?: number): void;
  close(): void;
} {
  const { kind, id } = useSyncExternalStore(subscribe, readPanel, () => CLOSED);
  return { kind, id, open: openPanel, close: closePanel };
}

/**
 * Keeps the store in step with router navigations (a Link that changes ?panel fires no
 * popstate). Reads search params, so it renders under a Suspense boundary.
 */
export function PanelUrlSync() {
  const search = useSearchParams();
  const pathname = usePathname();
  const panel = search.get("panel");
  useEffect(() => {
    notify();
  }, [panel, pathname]);
  return null;
}

// ---------- Anatomy ----------

/** The 48px header: breadcrumb ("CSC 263 / Task"), the panel's actions, then close. On a sheet it is a drag handle too. */
export function InspectorHeader({ breadcrumb, actions }: { breadcrumb: ReactNode; actions?: ReactNode }) {
  return (
    <header {...SHEET_HANDLE} className="flex h-12 shrink-0 items-center gap-1 pr-3 pl-5 max-md:h-14 max-md:touch-none max-md:pr-2 max-md:pl-4">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-ui text-fg-3">{breadcrumb}</div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      <IconButton icon={X} label="Close" kbd="escape" onClick={closePanel} />
    </header>
  );
}

/** The panel's own scroll region. */
export function InspectorBody({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("scroll-region min-h-0 flex-1 px-5 py-4 max-md:px-4", className)}>{children}</div>
  );
}

/** An optional 56px row pinned under the body. */
export function InspectorFooter({ children }: { children: ReactNode }) {
  return (
    <footer className="flex h-14 shrink-0 items-center gap-2 border-t border-line px-5 max-md:h-auto max-md:min-h-14 max-md:px-4 max-md:pb-[env(safe-area-inset-bottom)]">
      {children}
    </footer>
  );
}

// ---------- Host ----------

export type Mode = "push" | "overlay" | "sheet";

const ModeContext = createContext<Mode | null>(null);

/**
 * How the Inspector around this component shows: pushed beside the page, over it, or as a sheet
 * that covers it. Null outside the Inspector (a kit specimen).
 */
export function useInspectorMode(): Mode | null {
  return useContext(ModeContext);
}
/** How the panel shows, and whether the pane has room to dock the Assistant (DOCK_AT). */
type PaneLayout = { mode: Mode; roomy: boolean };

/** The pane's width decides push or overlay, and the dock (§2.11, §3.4). Not roomy until measured. */
function usePaneLayout(el: HTMLElement | null): PaneLayout {
  const [layout, setLayout] = useState<PaneLayout>({ mode: "push", roomy: false });
  useLayoutEffect(() => {
    if (!el) return;
    const narrow = window.matchMedia(PHONE_QUERY);
    const update = () => {
      const width = el.clientWidth;
      const mode: Mode = narrow.matches ? "sheet" : width >= PUSH_AT ? "push" : "overlay";
      const roomy = mode === "push" && width >= DOCK_AT;
      setLayout((prev) => (prev.mode === mode && prev.roomy === roomy ? prev : { mode, roomy }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    narrow.addEventListener("change", update);
    return () => {
      observer.disconnect();
      narrow.removeEventListener("change", update);
    };
  }, [el]);
  return layout;
}

class PanelBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <>
        <InspectorHeader breadcrumb="Panel" />
        <InspectorBody>
          <ErrorRow message="Couldn't open this panel." />
        </InspectorBody>
      </>
    );
  }
}

const readPathname = () => window.location.pathname;

/**
 * Mounted once by AppShell, as the last column of the content pane. `pane` is the pane element,
 * whose width picks push or overlay. `dockAssistant` is false while the Assistant must not dock:
 * a full view of the thread is on screen (/ai), or there is no API key.
 */
export function InspectorHost({ pane, dockAssistant = true }: { pane: HTMLElement | null; dockAssistant?: boolean }) {
  const { kind, id } = usePanel();
  const { mode, roomy } = usePaneLayout(pane);
  const docked = useSyncExternalStore(subscribeDock, readDocked, () => false);
  // PanelUrlSync notifies on every route change, so the store's subscribers see the new path.
  const pathname = useSyncExternalStore(subscribe, readPathname, () => "");
  const dockable = canDock({ mode, roomy, allowed: dockAssistant, pathname });
  const showDocked = !kind && dockable && docked;
  useLayoutEffect(() => {
    dockedShown = showDocked;
    hostDocks = dockable;
  });
  useEffect(
    () => () => {
      dockedShown = false;
      hostDocks = false;
    },
    [],
  );
  if (!kind && !showDocked) return null;
  return <InspectorLayer kind={kind ?? "assistant"} id={kind ? id : null} mode={mode} docked={!kind} />;
}

const FOCUSABLE = "[data-autofocus]";

/** Returns focus to what opened the panel, if focus was lost or is still inside the panel. */
function handFocusBack(dialog: HTMLDialogElement | null) {
  const back = opener;
  opener = null;
  const lost = !document.activeElement || document.activeElement === document.body;
  if (back?.isConnected && (lost || dialog?.contains(document.activeElement))) {
    back.focus({ preventScroll: true });
  }
}
const LABEL: Record<PanelKind, string> = {
  task: "Task",
  goal: "Goal",
  course: "Course",
  memory: "Memory",
  content: "Content item",
  review: "Review",
  import: "Syllabus import",
  inbox: "Inbox",
  assistant: "Assistant",
};

function InspectorLayer({ kind, id, mode, docked = false }: { kind: PanelKind; id: number | null; mode: Mode; docked?: boolean }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const pressedOutside = useRef(false);
  const modal = mode !== "push";
  const Panel = PANELS[kind];
  // The sheet's grabber and header drag it down to close, as on every phone sheet (§3.9).
  const onSheetDrag = useSheetDrag(panelRef, closePanel, mode === "sheet");

  // Overlay and sheet own the keyboard like a dialog; pushed, the page keeps its shortcuts.
  useScopeLayer("inspector", modal);
  // Docked, the Assistant is part of the page: Esc never closes it (× and ⌘J do).
  useShortcut("inspector", "escape", () => closePanel(), { label: "Close panel", enabled: !docked });

  // Open in the right mode; a mode change (resize) reopens it the other way. Docked, the Assistant
  // gives no focus on arrival (§3.4): show() would run the dialog focusing steps and park focus on
  // the panel, so the first Tab would skip "Skip to content" and the first ⌘J would close it. The
  // open attribute shows it without them (a pushed dialog has no Esc behaviour to lose).
  const dockedNow = useRef(docked);
  useLayoutEffect(() => {
    dockedNow.current = docked;
  });
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (dialog.open) dialog.close();
    if (modal) dialog.showModal();
    else if (dockedNow.current) dialog.setAttribute("open", "");
    else dialog.show();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [modal]);

  // Focus moves into the panel on open and on every switch, onto its [data-autofocus] field (the
  // Assistant composer) when it has one; a sheet never pops the keyboard. show() and showModal()
  // already park focus on the panel itself, so only a control inside the panel counts as "already
  // placed". Panel modules load through next/dynamic, so the field may mount a moment later: watch
  // for it for a second, and take it only if focus is still resting on the panel. The docked
  // Assistant takes focus only when ⌘J docked it, and that request is spent only once its field
  // has focus: a run that ends while the field is still loading (StrictMode's first, in dev)
  // leaves it to the next run.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (docked && !focusOnDock) return;
    const take = (el: HTMLElement) => {
      el.focus({ preventScroll: true });
      if (docked) focusOnDock = false;
    };
    const active = document.activeElement;
    if (active !== panel && panel.contains(active)) {
      if (docked) focusOnDock = false;
      return;
    }
    const resting = () => {
      const now = document.activeElement;
      return !now || now === panel || now === document.body || now === dialogRef.current;
    };
    const field = () => panel.querySelector<HTMLElement>(FOCUSABLE);
    if (mode === "sheet") {
      panel.focus({ preventScroll: true });
      return;
    }
    const target = field();
    if (target) {
      take(target);
      return;
    }
    panel.focus({ preventScroll: true });
    const observer = new MutationObserver(() => {
      const el = field();
      if (!el) return;
      observer.disconnect();
      if (resting()) take(el);
    });
    observer.observe(panel, { childList: true, subtree: true });
    const timeout = window.setTimeout(() => observer.disconnect(), 1000);
    return () => {
      observer.disconnect();
      window.clearTimeout(timeout);
    };
  }, [kind, id, mode, docked]);

  // Closing hands focus back to whatever opened the panel: on unmount, or when a panel closes
  // back to the docked Assistant (the layer stays mounted then).
  const wasDocked = useRef(docked);
  useEffect(() => {
    if (docked && !wasDocked.current) handFocusBack(dialogRef.current);
    wasDocked.current = docked;
  });
  useEffect(() => {
    const dialog = dialogRef.current;
    return () => handFocusBack(dialog);
  }, []);

  return (
    <dialog
      ref={dialogRef}
      data-inspector=""
      data-mode={mode}
      data-docked={docked ? "" : undefined}
      aria-label={LABEL[kind]}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || docked) return;
        e.preventDefault();
        closePanel();
      }}
      onCancel={(e) => {
        e.preventDefault();
        closePanel();
      }}
      onPointerDown={(e) => {
        pressedOutside.current = modal && e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedOutside.current && e.target === e.currentTarget) closePanel();
        pressedOutside.current = false;
      }}
      className={cx(
        "m-0 p-0 text-fg outline-none",
        mode === "push"
          ? "static h-full max-h-none w-100 max-w-none shrink-0 border-l border-line bg-surface"
          : "fixed inset-0 size-full max-h-none max-w-none overflow-hidden bg-transparent",
        mode === "sheet" && "backdrop:bg-(--scrim)",
        mode === "overlay" && "backdrop:bg-transparent",
      )}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        data-inspector-panel=""
        onPointerDown={onSheetDrag}
        className={cx(
          "flex flex-col outline-none",
          "transition-[opacity,translate] duration-240 ease-drawer starting:opacity-0",
          mode === "push" && "h-full motion-safe:starting:translate-x-4",
          mode === "overlay" &&
            "absolute top-2 right-[calc(8px+env(safe-area-inset-right))] bottom-2 w-100 rounded-xl bg-raised shadow-pop motion-safe:starting:translate-x-4 [--plane-hover:var(--menu-selected)] [--ring-gap:var(--raised)] [--row-bg:var(--raised)]",
          // The sheet clears the status bar (top inset) and, on iOS, sits on the keyboard, which
          // overlaps the layout rather than resizing it (--kb, from AppShell). Its plane runs edge
          // to edge while its content clears the notch on a phone held sideways.
          mode === "sheet" &&
            "absolute inset-x-0 bottom-[var(--kb,0px)] h-[calc(100dvh-max(8px,env(safe-area-inset-top))-var(--kb,0px))] rounded-t-xl bg-raised pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] shadow-dialog motion-safe:starting:translate-y-full [--plane-hover:var(--menu-selected)] [--ring-gap:var(--raised)] [--row-bg:var(--raised)]",
        )}
      >
        {mode === "sheet" && <SheetGrabber />}
        <PanelBoundary key={`${kind}:${id}`}>
          <ModeContext.Provider value={mode}>
            <Panel id={id} />
          </ModeContext.Provider>
        </PanelBoundary>
      </div>
    </dialog>
  );
}

