"use client";

import { Suspense, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Search, SquarePen } from "lucide-react";
import { areaOf } from "@/lib/area";
import { useData } from "@/lib/client";
import type { Project } from "@/lib/types";
import { IconButton } from "@/components/ui/Button";
import { AreaDot, Icon, Mark } from "@/components/ui/glyphs";
import { Kbd } from "@/components/ui/Kbd";
import { Tooltip } from "@/components/ui/Tooltip";
import { cx, focusRing } from "@/components/ui/utils";
import { openPalette } from "./CommandPalette";
import { SidebarFocusPlayer } from "./FocusPlayer";
import { PERSISTENT_PANELS, togglePanel, usePanel } from "./Inspector";
import {
  ASSISTANT,
  ASSISTANT_SETTINGS_HREF,
  INBOX,
  NAV_FOOTER,
  NAV_GROUPS,
  PROJECTS,
  isCurrent,
  type NavItem,
} from "./nav";
import { useShell } from "./useShell";

/*
 * The sidebar (docs/DESIGN.md §3.2): 232px on the canvas plane, or a 52px rail of icons with
 * tooltips. The rail is CSS-driven so it never flashes: AppShell's sidebar cell carries
 * data-rail="auto" (a rail below 1024px), "on" (⌘\ at 1024px and up) or "off" (⌘\ between 768
 * and 1023px expands it as an overlay). Counts show only on Today, Inbox and Tasks and are
 * never colored; the only accent is the running-focus readout.
 */

/** Hidden while the sidebar is a rail. */
const NOT_RAIL = "group-data-[rail=on]/side:hidden max-lg:group-data-[rail=auto]/side:hidden";
/** Shown only while the sidebar is a rail. */
const RAIL_ONLY = "hidden group-data-[rail=on]/side:flex max-lg:group-data-[rail=auto]/side:flex";
/** Row layout in the rail: the icon centered in the 36px column. */
const RAIL_ROW = "group-data-[rail=on]/side:justify-center group-data-[rail=on]/side:px-0 max-lg:group-data-[rail=auto]/side:justify-center max-lg:group-data-[rail=auto]/side:px-0";

const ROW = cx(
  "group/row flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-ui font-medium",
  "transition-colors duration-150 hover:bg-nav-hover hover:duration-0",
  focusRing,
  RAIL_ROW,
);
const ROW_IDLE = "text-fg-2 [&_svg]:text-fg-3";
const ROW_ACTIVE = "bg-nav-selected text-fg hover:bg-nav-selected [&_svg]:text-fg";
/** A row whose panel is open (Inbox): toggled in --fg, never filled, so only the page row reads "you are here". */
const ROW_TOGGLED = "text-fg [&_svg]:text-fg";

// ---------- Group collapse (localStorage, never throws) ----------

const COLLAPSE_KEY = "pos:nav:collapsed";
const collapseListeners = new Set<() => void>();
let collapsedRaw: string | null = null;

function readCollapsed(): string {
  try {
    collapsedRaw = localStorage.getItem(COLLAPSE_KEY) ?? "";
  } catch {
    collapsedRaw ??= "";
  }
  return collapsedRaw;
}

function toggleGroup(id: string) {
  const set = new Set(readCollapsed().split(",").filter(Boolean));
  if (set.has(id)) set.delete(id);
  else set.add(id);
  const next = [...set].join(",");
  try {
    localStorage.setItem(COLLAPSE_KEY, next);
  } catch {
    // Storage blocked: the toggle still holds for this page.
  }
  collapsedRaw = next;
  collapseListeners.forEach((l) => l());
}

function useCollapsedGroups(): Set<string> {
  const raw = useSyncExternalStore(
    (l) => {
      collapseListeners.add(l);
      return () => collapseListeners.delete(l);
    },
    () => collapsedRaw ?? readCollapsed(),
    () => "",
  );
  return new Set(raw.split(",").filter(Boolean));
}

// ---------- Rows ----------

function Count({ value, strong }: { value: number; strong?: boolean }) {
  if (!value) return null;
  return (
    <span className={cx("ml-auto text-meta tabular", strong ? "font-semibold text-fg" : "text-fg-3", NOT_RAIL)}>{value}</span>
  );
}

type RowProps = {
  item: NavItem;
  href: string;
  active: boolean;
  trailing?: ReactNode;
  /** Tooltip label in the rail; defaults to the item label. */
  tip?: string;
  kbd?: string;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
  /** For a row that toggles a panel: whether that panel is open. */
  expanded?: boolean;
};

function NavRow({ item, href, active, trailing, tip, kbd, onClick, expanded }: RowProps) {
  return (
    <Tooltip label={tip ?? item.label} kbd={kbd ?? item.chord} placement="right">
      <Link
        href={href}
        onClick={onClick}
        aria-current={active ? "page" : undefined}
        aria-expanded={expanded}
        className={cx(ROW, active ? ROW_ACTIVE : expanded ? ROW_TOGGLED : ROW_IDLE)}
      >
        <Icon icon={item.icon} />
        <span className={cx("min-w-0 truncate", NOT_RAIL)}>{item.label}</span>
        <span className={cx("sr-only", RAIL_ONLY)}>{item.label}</span>
        {trailing}
      </Link>
    </Tooltip>
  );
}

function GroupLabel({ label, collapsed, onToggle, controls }: { label: string; collapsed: boolean; onToggle: () => void; controls: string }) {
  return (
    <>
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-controls={controls}
        onClick={onToggle}
        className={cx(
          "group/label mt-4 flex h-6 w-full items-center gap-1 rounded-md px-2 text-left text-meta font-medium text-fg-3",
          focusRing,
          NOT_RAIL,
        )}
      >
        {label}
        <Icon
          icon={ChevronDown}
          size={12}
          className={cx(
            "opacity-0 transition-opacity duration-150 group-hover/label:opacity-100 group-focus-visible/label:opacity-100",
            collapsed && "-rotate-90",
          )}
        />
      </button>
      <span aria-hidden className={cx("mx-auto my-2 h-px w-5 bg-line", RAIL_ONLY)} />
    </>
  );
}

// ---------- Sidebar ----------

type Props = {
  /** Closes the 768–1023px overlay after a pick. */
  onNavigate?: () => void;
};

/** Pathname is request data on dynamic routes, so the active row resolves behind Suspense. */
export function Sidebar(props: Props) {
  return (
    <Suspense fallback={<SidebarView {...props} pathname={null} />}>
      <SidebarWithPath {...props} />
    </Suspense>
  );
}

function SidebarWithPath(props: Props) {
  return <SidebarView {...props} pathname={usePathname()} />;
}

function SidebarView({ pathname, onNavigate }: Props & { pathname: string | null }) {
  const shell = useShell();
  const panel = usePanel();
  const collapsed = useCollapsedGroups();
  const { data: projects } = useData<Project[]>("/api/data/projects");
  const nested = (projects ?? []).filter((p) => p.status === "active" && (p.kind === "startup" || p.kind === "personal"));
  const nestedActive = nested.find((p) => pathname === `/projects/${p.id}`);
  const offline = shell?.hasApiKey === false;
  const inboxOpen = panel.kind === "inbox";
  // Inbox and Assistant panels stay open across sidebar navigation; entity panels close.
  const keep = panel.kind && PERSISTENT_PANELS.includes(panel.kind) ? `?panel=${panel.kind}` : "";

  const counts: Record<string, ReactNode> = {
    today: <Count value={shell?.counts.today ?? 0} />,
    tasks: <Count value={shell?.counts.tasks ?? 0} />,
    inbox: <Count value={(shell?.inbox.unread ?? 0) + (shell?.inbox.pending ?? 0)} strong={(shell?.inbox.pending ?? 0) > 0} />,
  };

  const row = (item: NavItem) => {
    if (item === INBOX) {
      return (
        <NavRow
          key={item.id}
          item={item}
          href={`${pathname ?? ""}?panel=inbox`}
          active={false}
          expanded={inboxOpen}
          trailing={counts.inbox}
          onClick={(e) => {
            e.preventDefault();
            togglePanel("inbox");
          }}
        />
      );
    }
    if (item === ASSISTANT && offline) {
      return (
        <NavRow
          key={item.id}
          item={item}
          href={ASSISTANT_SETTINGS_HREF}
          active={false}
          tip="Assistant offline. Add your API key in Settings."
          onClick={onNavigate}
          trailing={<span className={cx("ml-auto text-meta font-normal text-fg-3", NOT_RAIL)}>Offline</span>}
        />
      );
    }
    const href = item.href!;
    const active = !nestedActive && isCurrent(href, pathname);
    return (
      <NavRow
        key={item.id}
        item={item}
        href={`${href}${keep}`}
        active={active}
        onClick={onNavigate}
        kbd={item === ASSISTANT ? "mod+j" : undefined}
        tip={item === ASSISTANT ? "Assistant panel" : undefined}
        trailing={
          item.count ? (
            counts[item.count]
          ) : item === ASSISTANT ? (
            <Kbd combo="mod+j" aria-hidden className={cx("ml-auto opacity-0 group-hover/row:opacity-100", NOT_RAIL)} />
          ) : null
        }
      />
    );
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto overscroll-contain px-2 pb-3 [scrollbar-width:none]">
      {/* Header: aligned with the pane's 48px header bar. */}
      <div className={cx("mt-2 flex h-12 shrink-0 items-center gap-2 pl-2", RAIL_ROW)}>
        <Mark />
        <span className={cx("min-w-0 flex-1 truncate text-ui font-semibold text-fg", NOT_RAIL)}>Personal OS</span>
        <span className={cx("flex items-center gap-0.5", NOT_RAIL)}>
          <IconButton icon={Search} label="Search" kbd="mod+k" onClick={() => openPalette()} />
          <IconButton icon={SquarePen} label="New task" kbd="c" onClick={() => openPalette({ mode: "new-task" })} />
        </span>
      </div>
      <div className={cx("flex-col items-center gap-0.5", RAIL_ONLY)}>
        <IconButton icon={Search} label="Search" kbd="mod+k" tooltipPlacement="right" onClick={() => openPalette()} />
        <IconButton icon={SquarePen} label="New task" kbd="c" tooltipPlacement="right" onClick={() => openPalette({ mode: "new-task" })} />
      </div>

      <nav aria-label="Primary" className="mt-1 flex flex-1 flex-col">
        {NAV_GROUPS.map((group) => {
          const isCollapsed = Boolean(group.label) && collapsed.has(group.id);
          const listId = `nav-${group.id}`;
          return (
            <div key={group.id} className="flex flex-col">
              {group.label && (
                <GroupLabel label={group.label} collapsed={isCollapsed} onToggle={() => toggleGroup(group.id)} controls={listId} />
              )}
              <div
                id={listId}
                className={cx("flex flex-col gap-0.5", isCollapsed && "hidden group-data-[rail=on]/side:flex max-lg:group-data-[rail=auto]/side:flex")}
              >
                {group.items.map((item) => (
                  <div key={item.id} className="flex flex-col gap-0.5">
                    {row(item)}
                    {item === PROJECTS &&
                      nested.map((p) => {
                        const active = nestedActive?.id === p.id;
                        return (
                          <Link
                            key={p.id}
                            href={`/projects/${p.id}${keep}`}
                            onClick={onNavigate}
                            aria-current={active ? "page" : undefined}
                            className={cx(
                              "flex h-7 min-w-0 items-center gap-2 rounded-md pr-2 pl-8 text-ui hover:bg-nav-hover",
                              "transition-colors duration-150 hover:duration-0",
                              focusRing,
                              active ? "bg-nav-selected text-fg hover:bg-nav-selected" : "text-fg-2",
                              NOT_RAIL,
                            )}
                          >
                            <AreaDot area={areaOf(p.kind)} size={8} />
                            <span className="min-w-0 truncate">{p.name}</span>
                          </Link>
                        );
                      })}
                  </div>
                ))}
              </div>
            </div>
          );
        })}

        <div className="min-h-6 flex-1" />

        <SidebarFocusPlayerSlot onToday={pathname === "/"} />
        <div className="flex flex-col gap-0.5">{NAV_FOOTER.map(row)}</div>
      </nav>
    </div>
  );
}

/**
 * The focus player in its sidebar form, or the rail's timer block; nothing while idle. Only Today
 * has a Now block, so only there can the player step down to its one-row form.
 */
function SidebarFocusPlayerSlot({ onToday }: { onToday: boolean }) {
  const running = Boolean(useShell()?.focus);
  if (!running) return null;
  return (
    <div className="mb-2">
      <div className={NOT_RAIL}>
        <SidebarFocusPlayer rail={false} onToday={onToday} />
      </div>
      <div className={cx("flex-col", RAIL_ONLY)}>
        <SidebarFocusPlayer rail />
      </div>
    </div>
  );
}

