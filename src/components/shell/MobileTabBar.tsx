"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Ellipsis } from "lucide-react";
import { Icon } from "@/components/ui/glyphs";
import { cx, focusRing } from "@/components/ui/utils";
import { ASSISTANT, CALENDAR, TASKS, TODAY, isCurrent, navFor, type NavItem } from "./nav";

/*
 * The mobile tab bar (docs/DESIGN.md §3.9): Today, Tasks, Calendar, Assistant and More, with
 * 20px icons and caption labels. Active is --fg, the rest --fg-3; no accent. More opens a sheet
 * with the rest of the sidebar.
 */

const TABS: NavItem[] = [TODAY, TASKS, CALENDAR, ASSISTANT];
const TAB = cx(
  "flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md text-caption transition-colors duration-150",
  focusRing,
);

export function MobileTabBar({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) {
  return (
    <Suspense fallback={<TabBarView pathname={null} onMore={onMore} moreOpen={moreOpen} />}>
      <TabBarWithPath onMore={onMore} moreOpen={moreOpen} />
    </Suspense>
  );
}

function TabBarWithPath(props: { onMore: () => void; moreOpen: boolean }) {
  return <TabBarView {...props} pathname={usePathname()} />;
}

function TabBarView({ pathname, onMore, moreOpen }: { pathname: string | null; onMore: () => void; moreOpen: boolean }) {
  const current = navFor(pathname);
  const inMore = Boolean(current && !TABS.includes(current));
  return (
    <nav
      aria-label="Primary"
      className="flex h-[calc(56px+env(safe-area-inset-bottom))] shrink-0 items-start border-t border-line bg-surface px-1 pb-[env(safe-area-inset-bottom)] [--ring-gap:var(--surface)]"
    >
      {TABS.map((tab) => {
        const active = isCurrent(tab.href!, pathname);
        return (
          <Link
            key={tab.id}
            href={tab.href!}
            data-touch=""
            aria-current={active ? "page" : undefined}
            className={cx(TAB, active ? "text-fg" : "text-fg-3")}
          >
            <Icon icon={tab.icon} size={20} strokeWidth={1.75} />
            {tab.label}
          </Link>
        );
      })}
      <button
        type="button"
        data-touch=""
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        onClick={onMore}
        className={cx(TAB, inMore || moreOpen ? "text-fg" : "text-fg-3")}
      >
        <Icon icon={Ellipsis} size={20} strokeWidth={1.75} />
        More
      </button>
    </nav>
  );
}
