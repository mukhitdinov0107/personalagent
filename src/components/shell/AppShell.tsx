"use client";

import { Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useShortcut } from "@/lib/keys";
import { isPhoneLayout, RAIL_QUERY } from "@/lib/usePhone";
import { assistantStore } from "@/components/assistant/store";
import { TaskComposerHost } from "@/components/task/TaskComposer";
import { Toaster } from "@/components/ui/Toast";
import { cx, shownElement } from "@/components/ui/utils";
import { CommandPalette, openPalette, togglePalette } from "./CommandPalette";
import { FocusDocumentTitle, FocusShortcuts, MiniPlayer, miniPlayerShown } from "./FocusPlayer";
import { InboxSync } from "./InboxSync";
import { InspectorHost, PERSISTENT_PANELS, PanelUrlSync, openPanel, pressAssistantKey } from "./Inspector";
import { MobileTabBar } from "./MobileTabBar";
import { MoreSheet } from "./MoreSheet";
import { ALL_NAV, INBOX } from "./nav";
import { ShortcutSheet, openShortcutSheet } from "./ShortcutSheet";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { useShell, type ShellData } from "./useShell";

/*
 * The window (docs/DESIGN.md §3.1): a 100dvh grid of the sidebar on the canvas plane and the
 * content pane, inset 8px top, right and bottom, rounded, on the surface plane. The pane holds
 * the route's one scroll region and the Inspector column. Below 768px it is a top bar, the pane
 * with no inset or radius, then the focus mini-player and the tab bar (§3.9).
 */

// ---------- Sidebar collapse (⌘\), kept in localStorage ----------

const RAIL_KEY = "pos:sidebar:rail";
const railListeners = new Set<() => void>();

function readRail(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === "1";
  } catch {
    return false;
  }
}

function writeRail(on: boolean) {
  try {
    if (on) localStorage.setItem(RAIL_KEY, "1");
    else localStorage.removeItem(RAIL_KEY);
  } catch {
    // Storage blocked: the rail still toggles for this page.
  }
  railListeners.forEach((l) => l());
}

function useRailPinned(): boolean {
  return useSyncExternalStore(
    (l) => {
      railListeners.add(l);
      return () => railListeners.delete(l);
    },
    readRail,
    () => false,
  );
}

/** In the desktop layout under 1024px the sidebar is a rail that ⌘\ expands as an overlay. */
const isRailWidth = () => !isPhoneLayout() && window.matchMedia(RAIL_QUERY).matches;

// ---------- The API key, as this device last saw it ----------

/*
 * The Assistant docks only when the server has an API key, which /api/shell answers a moment
 * after hydration. Waiting for it would lay a wide window out full width and then shrink the page
 * by 400px. The last answer is kept per device instead, so the dock comes with the first client
 * render, as the dock preference does; the live answer still wins once it arrives.
 */
const KEY_SEEN = "pos:assistant:key";
const noSubscribe = () => () => {};

function readKeySeen(): boolean | null {
  try {
    const seen = localStorage.getItem(KEY_SEEN);
    return seen === "1" ? true : seen === "0" ? false : null;
  } catch {
    return null;
  }
}

/** The shell's hasApiKey once it has answered, else the answer this device saw last (null: none yet). */
function useApiKeySeen(shell: ShellData | null): boolean | null {
  const seen = useSyncExternalStore(noSubscribe, readKeySeen, () => null);
  const live = shell?.hasApiKey;
  useEffect(() => {
    if (live === undefined) return;
    try {
      localStorage.setItem(KEY_SEEN, live ? "1" : "0");
    } catch {
      // Storage blocked: the next load waits for the shell again.
    }
  }, [live]);
  return live ?? seen;
}

// ---------- Shell ----------

export function AppShell({ children }: { children: ReactNode }) {
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const [main, setMain] = useState<HTMLElement | null>(null);
  const pinned = useRailPinned();
  const [overlay, setOverlay] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const shell = useShell();
  const running = Boolean(shell?.focus);
  const keyboard = useKeyboardUp();
  const rail = overlay ? "off" : pinned ? "on" : "auto";
  // /ai shows the whole thread; the docked Assistant would only repeat it (/welcome never docks it).
  const threadOnScreen = useSyncExternalStore(assistantStore.subscribeViews, () => assistantStore.hasView, () => false);
  // With no API key the dock would hold one sentence the sidebar's Offline row already says (§3.12).
  const hasKey = useApiKeySeen(shell);
  const dockAssistant = !threadOnScreen && hasKey === true;

  // The overlay sidebar closes on Esc or a press outside it.
  const sideRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!overlay) return;
    const onDown = (e: PointerEvent) => {
      if (!sideRef.current?.contains(e.target as Node)) setOverlay(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setOverlay(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [overlay]);

  const toggleSidebar = () => {
    if (isRailWidth()) setOverlay((o) => !o);
    else writeRail(!readRail());
  };

  useStickyScrollPadding(main);

  return (
    // The side insets keep a landscape phone's rail and pane clear of the notch (viewport-fit=cover).
    // overflow-clip, not hidden: a hidden box can still be scrolled by script (scrollIntoView, a
    // focus scroll), which would shift the whole shell; a clipped one cannot.
    <div className="grid h-dvh grid-cols-[auto_minmax(0,1fr)] overflow-clip bg-canvas pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] text-fg max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)_auto]">
      <a
        href="#content"
        className="fixed top-3 left-3 z-90 rounded-md bg-raised px-3 py-2 text-ui font-medium text-fg opacity-0 shadow-pop focus-ring focus:opacity-100 not-focus:pointer-events-none not-focus:-translate-y-20"
      >
        Skip to content
      </a>

      {/* Sidebar cell: 232px, a 52px rail below 1024px or when pinned with ⌘\. */}
      <div
        ref={sideRef}
        data-rail={rail}
        className={cx(
          "group/side relative w-58 max-lg:w-13 data-[rail=on]:w-13 max-md:hidden",
          "[--plane-hover:var(--nav-hover)] [--ring-gap:var(--canvas)]",
        )}
      >
        {/* A landmark, so the header (Personal OS, Search, New task) is inside one with the nav. */}
        <aside
          aria-label="Sidebar"
          className={cx(
            "h-full w-full bg-canvas",
            "max-lg:group-data-[rail=off]/side:absolute max-lg:group-data-[rail=off]/side:inset-y-0 max-lg:group-data-[rail=off]/side:left-0",
            "max-lg:group-data-[rail=off]/side:z-30 max-lg:group-data-[rail=off]/side:w-58 max-lg:group-data-[rail=off]/side:shadow-pop",
          )}
        >
          <Sidebar onNavigate={() => setOverlay(false)} />
        </aside>
      </div>

      <div className="hidden max-md:block">
        <TopBar />
      </div>

      <div
        ref={setPane}
        className="my-2 mr-2 flex min-h-0 min-w-0 overflow-hidden rounded-xl bg-surface ring-1 ring-line max-md:m-0 max-md:rounded-none max-md:ring-0"
      >
        {/* relative: absolutely positioned text in a page (.sr-only labels) anchors to the scroll
            region and scrolls inside it. Anchored to the page instead, text below the first screen
            would make the document itself scroll, and a swipe on the top bar or tab bar would
            carry the whole shell off screen. */}
        <main ref={setMain} id="content" tabIndex={-1} className="scroll-region relative min-w-0 flex-1 overflow-x-hidden outline-none">
          {/* A column at least as tall as the pane, so a page root can flex-1 to fill it (/ai keeps its
              composer at the bottom). Each child spans the width as a block would, so a centered
              max-w root (mx-auto) keeps its full template width instead of shrinking to fit. */}
          <div className="flex min-h-full flex-col *:w-full">{children}</div>
        </main>
        <InspectorHost pane={pane} dockAssistant={dockAssistant} />
      </div>

      {/* While the on-screen keyboard is up the dock steps aside, so the field and its sheet keep the room. */}
      <div data-dock="" className={cx("hidden flex-col", !keyboard && "max-md:flex")}>
        <MiniPlayer />
        <MobileTabBar onMore={() => setMoreOpen(true)} moreOpen={moreOpen} />
      </div>

      {/* Headless and top-layer pieces, out of the grid's flow. */}
      <div className="fixed top-0 left-0">
        <Suspense fallback={null}>
          <PanelUrlSync />
          <ScrollMemory />
          <DockHeight running={running} keyboard={keyboard} />
        </Suspense>
        <GlobalShortcuts onToggleSidebar={toggleSidebar} />
        <FocusShortcuts />
        <FocusDocumentTitle />
        <InboxSync />
        <CommandPalette />
        <ShortcutSheet />
        <MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)} />
        <TaskComposerHost />
        <Toaster />
      </div>
    </div>
  );
}

// ---------- The phone dock ----------

/**
 * Publishes the docked height on phones as --dock-h, so toasts stack above it: the 56px tab bar,
 * plus the 52px mini-player where it shows (a session runs, off Today: miniPlayerShown), and
 * nothing while the keyboard has the dock hidden. Uses usePathname: render under Suspense.
 */
function DockHeight({ running, keyboard }: { running: boolean; keyboard: boolean }) {
  const player = miniPlayerShown(running, usePathname());
  useEffect(() => {
    document.documentElement.style.setProperty("--dock-h", keyboard ? "0px" : player ? "108px" : "56px");
  }, [player, keyboard]);
  return null;
}

/** Inputs that raise an on-screen keyboard. */
const TYPED =
  "textarea, select, input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=file],[type=button],[type=submit],[type=reset],[type=image],[type=hidden])";
const editing = () => {
  const el = document.activeElement;
  return el instanceof HTMLElement && (el.isContentEditable || el.matches(TYPED));
};

/**
 * True while an on-screen keyboard is up: on a touch screen, a text field has focus and the
 * visual viewport has lost at least 120px against the tallest it was while nothing was being
 * typed (with interactive-widget=resizes-content the layout shrinks too, so the overlap alone
 * can't tell). Publishes data-kb on the root element meanwhile, and --kb: how far the keyboard
 * still covers the layout viewport (0 where the layout resizes, iOS keeps an overlap).
 */
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv || !window.matchMedia("(pointer: coarse)").matches) return;
    const root = document.documentElement;
    let tallest = 0;
    let width = window.innerWidth;
    let frame = 0;
    const measure = () => {
      frame = 0;
      // Rotation starts the baseline over; pinch zoom is undone by the scale.
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = 0;
      }
      const height = vv.height * vv.scale;
      const typing = editing();
      if (!typing || !tallest) tallest = Math.max(tallest, height, window.innerHeight);
      const overlap = Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop) * vv.scale));
      const next = typing && (tallest - height > 120 || overlap > 120);
      root.toggleAttribute("data-kb", next);
      root.style.setProperty("--kb", next ? `${overlap}px` : "0px");
      setUp(next);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    schedule();
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
      root.removeAttribute("data-kb");
      root.style.removeProperty("--kb");
    };
  }, []);
  return up;
}

// ---------- Focus clear of sticky chrome (WCAG 2.4.11) ----------

/**
 * The pane's sticky stack, measured: the header bar and sub-bar while they stick, plus a group
 * header, at the top; a docked composer (/ai) at the bottom. Written to the scroll region's scroll
 * padding, so a control that focus scrolls into view lands clear of them instead of under them.
 * Also exposed as --sticky-top. Re-measured when the page changes or the pane resizes.
 */
function useStickyScrollPadding(main: HTMLElement | null) {
  useEffect(() => {
    if (!main) return;
    let frame = 0;
    const sticky = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && getComputedStyle(el).position === "sticky";
    const measure = () => {
      frame = 0;
      // The page on screen only: the routes left behind stay mounted, hidden, with their own bars.
      let top = 0;
      for (const selector of ["[data-page-bar]", "[data-subbar]"]) {
        const el = shownElement(selector, main);
        if (sticky(el)) top += el.offsetHeight;
      }
      const group = shownElement("[data-group-header]", main);
      const groupHeight = sticky(group) ? group.offsetHeight : 0;
      let bottom = 0;
      const composer = shownElement("[data-composer]", main);
      for (let el = composer?.parentElement ?? null; el && el !== main; el = el.parentElement) {
        if (getComputedStyle(el).position === "sticky") {
          bottom = el.offsetHeight;
          break;
        }
      }
      main.style.setProperty("--sticky-top", `${top}px`);
      main.style.scrollPaddingTop = `${top + groupHeight + 8}px`;
      main.style.scrollPaddingBottom = `${bottom + 16}px`;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    schedule();
    const mutations = new MutationObserver(schedule);
    mutations.observe(main, { childList: true, subtree: true });
    const sizes = new ResizeObserver(schedule);
    sizes.observe(main);
    return () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      sizes.disconnect();
    };
  }, [main]);
}

// ---------- Scroll per route ----------

/**
 * The pane's scroll region lives in the layout, so it would keep its offset across routes. A new
 * route starts at the top; Back and Forward restore where the route was left.
 */
function ScrollMemory() {
  const pathname = usePathname();
  const [positions] = useState(() => new Map<string, number>());
  const popped = useRef(false);
  const shown = useRef(pathname);

  // Only a Back or Forward that changes the route restores its offset. Closing a panel goes Back
  // too but stays on the route, so it must not leave a flag for the next ordinary link. The router
  // renders the traversed-to route before popstate fires, so the Navigation API's navigate event,
  // which comes first, says whether a traversal is under way; a push clears it. Without that API
  // the popstate check below only keeps a stale flag from lingering, and Back starts at the top.
  useEffect(() => {
    const nav = (window as unknown as { navigation?: EventTarget }).navigation;
    const onNavigate = (e: Event) => {
      const { navigationType, destination } = e as Event & { navigationType?: string; destination?: { url: string } };
      if (navigationType === "push") popped.current = false;
      if (navigationType === "traverse" && destination) popped.current = new URL(destination.url).pathname !== shown.current;
    };
    const onPop = () => {
      popped.current = window.location.pathname !== shown.current;
    };
    nav?.addEventListener("navigate", onNavigate);
    if (!nav) window.addEventListener("popstate", onPop, { capture: true });
    return () => {
      nav?.removeEventListener("navigate", onNavigate);
      window.removeEventListener("popstate", onPop, { capture: true });
    };
  }, []);

  // The outgoing route's listener can still be attached when the new route's reset to the top
  // scrolls the pane; that offset belongs to the new route, so it is not recorded for the old one.
  useEffect(() => {
    const el = document.getElementById("content");
    if (!el) return;
    const onScroll = () => {
      if (shown.current === pathname) positions.set(pathname, el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [pathname, positions]);

  useLayoutEffect(() => {
    shown.current = pathname;
    document.getElementById("content")?.scrollTo({ top: popped.current ? (positions.get(pathname) ?? 0) : 0 });
    popped.current = false;
  }, [pathname, positions]);

  return null;
}

// ---------- Global keys (§3.10) ----------

/** Go-to chords keep the Inbox and Assistant panels open, like sidebar links. */
function hrefWithPanel(href: string) {
  const kind = new URLSearchParams(window.location.search).get("panel");
  return kind && (PERSISTENT_PANELS as readonly string[]).includes(kind) ? `${href}?panel=${kind}` : href;
}

function GlobalShortcuts({ onToggleSidebar }: { onToggleSidebar: () => void }) {
  const router = useRouter();

  // Modified keys bind at the inspector scope so they also work over the overlay Inspector;
  // dialogs, menus and the palette still silence them.
  useShortcut("inspector", "mod+k", () => togglePalette(), { label: "Command palette", group: "General", allowInInput: true });
  useShortcut(
    "inspector",
    "mod+j",
    // A full view of the thread on screen (the /ai page's Thread registers itself, decided by what
    // is mounted, as asks are) gets its composer. Beside the page, the first ⌘J goes into the
    // Assistant's composer and the next one closes it; otherwise it docks or opens (Inspector).
    () => pressAssistantKey(assistantStore.hasView, assistantStore.focusComposer),
    { label: "Assistant panel", group: "General", allowInInput: true },
  );
  useShortcut("inspector", "mod+\\", onToggleSidebar, { label: "Collapse or expand the sidebar", group: "General", allowInInput: true });

  useShortcut("global", "c", () => openPalette({ mode: "new-task" }), { label: "New task", group: "General" });
  useShortcut(
    "global",
    "/",
    () => {
      // The page on screen: routes left behind stay mounted, hidden, with their search fields.
      const field = shownElement("#content [data-page-search], #content input[type=search]");
      if (field) field.focus();
      else openPalette();
    },
    { label: "Search this page", group: "General" },
  );
  useShortcut("global", "?", () => openShortcutSheet(), { label: "Keyboard shortcuts", group: "General" });

  return (
    <>
      {ALL_NAV.map((nav) => (
        <GoTo key={nav.id} chord={nav.chord} label={nav.label} run={() => (nav === INBOX ? openPanel("inbox") : router.push(hrefWithPanel(nav.href!)))} />
      ))}
    </>
  );
}

function GoTo({ chord, label, run }: { chord: string; label: string; run: () => void }) {
  useShortcut("global", chord, run, { label, group: "Go to" });
  return null;
}

