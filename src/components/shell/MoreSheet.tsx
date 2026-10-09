"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { areaOf } from "@/lib/area";
import { useData } from "@/lib/client";
import type { Project } from "@/lib/types";
import { Dialog } from "@/components/ui/Dialog";
import { AreaDot, Icon } from "@/components/ui/glyphs";
import { cx, focusRing } from "@/components/ui/utils";
import { GOALS, MEMORY, PROJECTS, REVIEW, SETTINGS, UNIVERSITY, LEARNING, CONTENT, FITNESS, isCurrent, type NavItem } from "./nav";

/*
 * The mobile More sheet (docs/DESIGN.md §3.9): the sidebar's Areas and Direction groups, with
 * active startup and personal projects nested under Projects, then Memory and Settings.
 */

const GROUPS: { label: string | null; items: NavItem[] }[] = [
  { label: "Areas", items: [UNIVERSITY, PROJECTS, LEARNING, CONTENT, FITNESS] },
  { label: "Direction", items: [GOALS, REVIEW] },
  { label: null, items: [MEMORY, SETTINGS] },
];

const ROW = cx("flex h-11 min-w-0 items-center gap-3 rounded-md px-3 text-touch", focusRing);

export function MoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="More">
      <Suspense fallback={<MoreList pathname={null} onClose={onClose} />}>
        <MoreWithPath onClose={onClose} />
      </Suspense>
    </Dialog>
  );
}

function MoreWithPath({ onClose }: { onClose: () => void }) {
  return <MoreList pathname={usePathname()} onClose={onClose} />;
}

function MoreList({ pathname, onClose }: { pathname: string | null; onClose: () => void }) {
  const { data: projects } = useData<Project[]>("/api/data/projects");
  const nested = (projects ?? []).filter((p) => p.status === "active" && (p.kind === "startup" || p.kind === "personal"));
  return (
    <nav aria-label="More places" className="-mx-3 -mt-2 flex flex-col">
      {GROUPS.map((group, i) => (
        <div key={group.label ?? i} className="flex flex-col">
          {group.label ? (
            // Groups are 16px apart; the first label sits 16px under the sheet's header, not 40.
            <p className={cx("flex items-end px-3 pb-1 text-meta font-medium text-fg-3", i === 0 ? "h-6" : "h-9")}>{group.label}</p>
          ) : (
            <span aria-hidden className="mx-3 my-2 h-px bg-line" />
          )}
          {group.items.map((item) => {
            const active = isCurrent(item.href!, pathname) && !nested.some((p) => pathname === `/projects/${p.id}`);
            return (
              <div key={item.id} className="flex flex-col">
                <Link
                  href={item.href!}
                  onClick={onClose}
                  data-touch=""
                  aria-current={active ? "page" : undefined}
                  className={cx(ROW, active ? "bg-menu-selected text-fg" : "text-fg-2 [&_svg]:text-fg-3")}
                >
                  <Icon icon={item.icon} size={20} strokeWidth={1.75} />
                  <span className="truncate">{item.label}</span>
                </Link>
                {item === PROJECTS &&
                  nested.map((p) => {
                    const here = pathname === `/projects/${p.id}`;
                    return (
                      <Link
                        key={p.id}
                        href={`/projects/${p.id}`}
                        onClick={onClose}
                        data-touch=""
                        aria-current={here ? "page" : undefined}
                        className={cx(ROW, "pl-11", here ? "bg-menu-selected text-fg" : "text-fg-2")}
                      >
                        <AreaDot area={areaOf(p.kind)} size={8} />
                        <span className="truncate">{p.name}</span>
                      </Link>
                    );
                  })}
              </div>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

