"use client";

import { useCallback, useRef, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { usePanel } from "@/components/shell/Inspector";
import { DemotePrimary } from "./Button";
import { cx, focusRing } from "./utils";

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node && !/(auto|scroll)/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
  return node;
}

/** True while the nearest scrolling ancestor (or the window) is scrolled away from the top. */
function useStuck<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const scroller = useRef<HTMLElement | null>(null);
  const subscribe = useCallback((onChange: () => void) => {
    scroller.current = scrollParent(ref.current);
    const target = scroller.current ?? window;
    target.addEventListener("scroll", onChange, { passive: true });
    return () => target.removeEventListener("scroll", onChange);
  }, []);
  const stuck = useSyncExternalStore(
    subscribe,
    () => (scroller.current ? scroller.current.scrollTop : window.scrollY) > 0,
    () => false,
  );
  return { ref, stuck };
}

const BAR = "sticky z-10 flex shrink-0 items-center border-b bg-surface px-8 max-lg:px-6 max-md:px-4";

export type Crumb = { label: string; href?: string };

export type HeaderBarProps = {
  /**
   * The page's one h1. Usually a string; a node lets a page hold the h1's width while its text is
   * still unknown (an invisible "October 2026" before the date is read), so nothing beside it
   * shifts on hydration. Keep an accessible name in it.
   */
  title: ReactNode;
  /** Leading path, in --fg-3 and separated by "/" ("Projects / ZamonPrep"). */
  breadcrumb?: Crumb[];
  /** An Info popover trigger beside the title; explanations live there, never under it. */
  info?: ReactNode;
  /**
   * In-header navigation right after the title, 16px from it (Calendar: "Week 41", Today, ‹ ›).
   * Like the actions, it stays on phones unless `phoneActions` is false.
   */
  lead?: ReactNode;
  /** Readout elements: facts only, 16px apart. Hidden below 768px. */
  readouts?: ReactNode;
  /**
   * Right cluster in order: ghost IconButtons, Ask, at most one primary. While an Inspector is open
   * (it carries its own primary, law 3) the primary renders as secondary.
   */
  actions?: ReactNode;
  /**
   * False folds the whole bar into the top bar below 768px: `info`, `lead` and `actions` hide (the
   * page reaches them through the top bar's ⋯, usePageCommands) and the bar collapses, keeping only
   * the visually hidden h1. CSS only, so phones never see the bar first. Default true.
   */
  phoneActions?: boolean;
  /** "document" lines the bar's content up with the 720px Document column (/settings, /memory, /ai). */
  width?: "document";
  className?: string;
};

/**
 * The 48px header (§3.3). Sticks to the top of the page's scroll region and draws its hairline
 * only once the region has scrolled; with a SubBar below, the SubBar draws it instead.
 *
 * Below 768px the mobile top bar already shows the page title (§3.9), so the h1 is visually hidden
 * there (still the page's one h1 for assistive tech), breadcrumb and readouts hide, and a bar with
 * nothing left to show collapses to nothing. A bar that keeps its actions on phones scrolls away
 * with the page instead of sticking, so only the SubBar (and group headers) hold the top of a
 * small screen. Page actions also reach the top bar's ⋯ through usePageCommands.
 */
export function HeaderBar({
  title,
  breadcrumb,
  info,
  lead,
  readouts,
  actions,
  phoneActions = true,
  width,
  className,
}: HeaderBarProps) {
  const { ref, stuck } = useStuck<HTMLElement>();
  const panelOpen = usePanel().kind != null;
  const emptyOnPhone = !phoneActions || (!info && !actions && !lead);
  const phoneHidden = !phoneActions && "max-md:hidden";
  const content = (
    <>
      <div className="flex min-w-0 items-center gap-1.5">
        {/* The path keeps its width (up to 240px a crumb) and the title truncates first, so a long
            project name reads "Projects / Areas Audit Startup…", never "P… / Areas Audit Startup…". */}
        {breadcrumb?.map((crumb, i) => (
          <span key={i} className="flex max-w-60 shrink-0 items-center gap-1.5 max-md:hidden">
            {crumb.href ? (
              <Link
                href={crumb.href}
                className={cx("truncate rounded-sm text-heading font-normal text-fg-3 hover:text-fg-2", focusRing)}
              >
                {crumb.label}
              </Link>
            ) : (
              <span className="truncate text-heading font-normal text-fg-3">{crumb.label}</span>
            )}
            <span aria-hidden className="text-heading font-normal text-fg-4">
              /
            </span>
          </span>
        ))}
        <h1 className="truncate text-heading text-fg max-md:sr-only">{title}</h1>
        {info && (phoneActions ? info : <span className="flex items-center max-md:hidden">{info}</span>)}
      </div>
      {lead && <div className={cx("flex min-w-0 shrink-0 items-center gap-4", phoneHidden)}>{lead}</div>}
      {readouts && (
        <div className="flex min-w-0 items-center gap-4 overflow-hidden text-ui max-md:hidden">{readouts}</div>
      )}
      {actions && (
        <div className={cx("ml-auto flex shrink-0 items-center gap-2", phoneHidden)}>
          <DemotePrimary when={panelOpen}>{actions}</DemotePrimary>
        </div>
      )}
    </>
  );
  return (
    <header
      ref={ref}
      data-page-bar=""
      data-stuck={stuck ? "" : undefined}
      data-phone-empty={emptyOnPhone ? "" : undefined}
      className={cx(
        BAR,
        "top-0 h-12 gap-4 max-md:static",
        stuck ? "border-line" : "border-transparent",
        "[&:has(+[data-subbar])]:border-transparent",
        emptyOnPhone && "max-md:sr-only",
        className,
      )}
    >
      {width === "document" ? <div className="mx-auto flex w-full max-w-180 min-w-0 items-center gap-4">{content}</div> : content}
    </header>
  );
}

/**
 * The 40px bar under the header (§3.3): modes or tabs on the left, filters and context on the
 * right (`end`). Below 768px it is 56px, room for a 44px Segmented or touch control with 6px
 * around it, and it sticks to the top of the scroll region (the HeaderBar above it scrolls away
 * or has collapsed), so group headers stick at top-14 under it.
 */
export function SubBar({ children, end, className }: { children?: ReactNode; end?: ReactNode; className?: string }) {
  const { ref, stuck } = useStuck<HTMLDivElement>();
  return (
    <div
      ref={ref}
      data-subbar=""
      data-stuck={stuck ? "" : undefined}
      className={cx(
        BAR,
        "top-12 h-10 gap-3 max-md:top-0 max-md:h-14",
        stuck ? "border-line" : "border-transparent",
        className,
      )}
    >
      <div className="flex h-full min-w-0 flex-1 items-center gap-3">{children}</div>
      {end && <div className="flex shrink-0 items-center gap-2">{end}</div>}
    </div>
  );
}

/** One header fact: the value in --fg, then its label in --fg-3 ("10 open"). */
export function Readout({ value, label }: { value: ReactNode; label?: string }) {
  return (
    <span className="shrink-0 whitespace-nowrap">
      <span className="font-medium text-fg tabular">{value}</span>
      {label && <span className="text-fg-3"> {label}</span>}
    </span>
  );
}

