"use client";

import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Icon } from "./glyphs";
import { cx, focusRing } from "./utils";

export type SectionHeaderProps = {
  title: string;
  /** Quiet text after the title: a number, or a short phrase ("2 left", "All done"). */
  count?: ReactNode;
  /** A plain text link on the right ("All 10 tasks", "Calendar"). No arrows. */
  link?: { label: string; href: string };
  /** Or any right-side action, usually a ghost sm Button. */
  action?: ReactNode;
  /** Id for the h2, so the section can point aria-labelledby at it. */
  id?: string;
  className?: string;
};

/**
 * A section's h2 with an optional count and one action (§4.8). Sections sit mt-10 apart. Below
 * 768px the action is a 44px target that overhangs the 24px row into the space around it.
 */
export function SectionHeader({ title, count, link, action, id, className }: SectionHeaderProps) {
  return (
    <div className={cx("mb-3 flex h-6 items-center justify-between gap-3", className)}>
      <h2 id={id} className="flex min-w-0 items-baseline text-heading text-fg">
        <span className="truncate">{title}</span>
        {count != null && count !== false && (
          <span className="ml-1.5 shrink-0 text-ui font-normal whitespace-nowrap text-fg-3 tabular">{count}</span>
        )}
      </h2>
      {link ? (
        <Link
          href={link.href}
          data-touch=""
          className={cx(
            "shrink-0 rounded-sm text-ui text-fg-2 hover:text-fg hover:underline",
            "max-md:flex max-md:h-11 max-md:min-w-11 max-md:items-center max-md:justify-end",
            focusRing,
          )}
        >
          {link.label}
        </Link>
      ) : (
        action
      )}
    </div>
  );
}

const STORE = "pos:collapsed:";
const listeners = new Set<() => void>();

function readCollapsed(key: string): boolean {
  try {
    return localStorage.getItem(STORE + key) === "1";
  } catch {
    return false;
  }
}

/** Collapse state for a group, kept in localStorage per key. Returns [collapsed, toggle]. */
export function useCollapsed(key: string): [boolean, () => void] {
  const subscribe = useCallback((onChange: () => void) => {
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);
  const collapsed = useSyncExternalStore(
    subscribe,
    () => readCollapsed(key),
    () => false,
  );
  const toggle = useCallback(() => {
    try {
      if (readCollapsed(key)) localStorage.removeItem(STORE + key);
      else localStorage.setItem(STORE + key, "1");
    } catch {
      // Storage is unavailable; the group simply stays as it is.
    }
    for (const l of listeners) l();
  }, [key]);
  return [collapsed, toggle];
}

export type GroupHeaderProps = {
  title: ReactNode;
  count?: ReactNode;
  /** An AreaDot or glyph before the title. */
  leading?: ReactNode;
  /** With onToggle, the header is a disclosure button with a chevron hanging in the gutter. */
  collapsed?: boolean;
  onToggle?: () => void;
  /** A right-side control ("Reschedule"). */
  action?: ReactNode;
  /**
   * Sticks under the header bar (top-12), or under header and sub-bar (top-22). Below 768px the
   * header bar scrolls away or has collapsed, so it sticks at the top (top-0), or under the 56px
   * phone sub-bar (top-14).
   */
  stickTo?: "header" | "subbar";
  /**
   * The heading level: 3 under a section's h2 (the default), 2 where the groups sit right under the
   * page's h1 (Tasks groups, Goals areas, Memory groups, Agenda days), so the outline skips no level.
   */
  level?: 2 | 3;
  className?: string;
};

/** A sticky group heading inside a list (§4.8). Below 768px it is 44px tall, and so is its toggle. */
export function GroupHeader({
  title,
  count,
  leading,
  collapsed = false,
  onToggle,
  action,
  stickTo = "header",
  level = 3,
  className,
}: GroupHeaderProps) {
  const Heading = level === 2 ? "h2" : "h3";
  const label = (
    <>
      {leading}
      <span className="truncate">{title}</span>
      {count !== undefined && <span className="font-normal text-fg-3 tabular">{count}</span>}
    </>
  );
  return (
    <Heading
      data-group-header=""
      className={cx(
        "group/gh sticky z-5 flex h-8 items-center gap-1.5 bg-surface text-ui font-semibold text-fg-2 max-md:h-11",
        stickTo === "subbar" ? "top-22 max-md:top-14" : "top-12 max-md:top-0",
        className,
      )}
    >
      {onToggle ? (
        <button
          type="button"
          aria-expanded={!collapsed}
          data-touch=""
          onClick={onToggle}
          className={cx(
            "relative flex min-w-0 items-center gap-1.5 rounded-sm text-left max-md:min-w-11 max-md:self-stretch",
            focusRing,
          )}
        >
          <Icon
            icon={ChevronRight}
            size={12}
            className={cx(
              "absolute -left-4 text-fg-3 transition-[opacity,rotate] duration-150 ease-out",
              collapsed
                ? "opacity-100"
                : "rotate-90 opacity-0 group-hover/gh:opacity-100 group-focus-within/gh:opacity-100",
              // Phones have no hover and no gutter: the chevron sits inline before the title, always shown.
              "max-md:static max-md:shrink-0 max-md:opacity-100",
            )}
          />
          {label}
        </button>
      ) : (
        <span className="flex min-w-0 items-center gap-1.5">{label}</span>
      )}
      {action && <span className="ml-auto flex shrink-0 items-center font-normal">{action}</span>}
    </Heading>
  );
}
