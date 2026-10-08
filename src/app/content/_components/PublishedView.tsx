"use client";

import { Ellipsis, Maximize2, MessageSquare } from "lucide-react";
import { askAssistant, useAssistantOffline } from "@/components/assistant/store";
import { usePanel } from "@/components/shell/Inspector";
import { IconButton } from "@/components/ui/Button";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { EmptyState } from "@/components/ui/States";
import { KpiStrip } from "@/components/ui/Stats";
import { cx, focusRing } from "@/components/ui/utils";
import { useNow } from "@/lib/client";
import type { ContentItem } from "@/lib/types";
import { ROW_ACTIONS } from "@/app/projects/_components/layout";
import { developAsk, engagement, platformLabel, shortDate } from "./content";

const num = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-US"));
const CELL_NUM = "pr-4 text-right tabular max-md:pr-2";

/**
 * Published (§5.9, List width): what performs. Three KPIs, then every published piece with its
 * numbers; engagement is likes and comments per view.
 */
export function PublishedView({ items }: { items: ContentItem[] }) {
  const now = useNow(60_000);
  const panel = usePanel();
  const offline = useAssistantOffline();
  const published = items
    .filter((i) => i.status === "published")
    .sort((a, b) => (b.publish_date ?? b.updated_at).localeCompare(a.publish_date ?? a.updated_at));
  const month = now ? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}` : null;
  const inMonth = (m: string | null) => published.filter((i) => m && i.publish_date?.startsWith(m)).length;
  const best = [...published].filter((i) => i.views != null).sort((a, b) => (b.views ?? 0) - (a.views ?? 0))[0] ?? null;
  const totalViews = published.reduce((sum, i) => sum + (i.views ?? 0), 0);

  if (published.length === 0)
    return <EmptyState size="section" title="Nothing published yet. Move a piece to Published when it goes live." />;

  return (
    <>
      <KpiStrip
        items={[
          { label: "Published this month", value: inMonth(month) },
          { label: "Total views", value: published.some((i) => i.views != null) ? totalViews : null },
          // With one piece, the best performer is just Total views again.
          ...(published.length > 1
            ? [
                {
                  label: "Best performer",
                  value: best?.views ?? null,
                  unit: best ? "views" : undefined,
                  detail: best?.title,
                },
              ]
            : []),
        ]}
      />

      <table className="mt-10 w-full table-fixed border-collapse text-ui">
        <thead>
          <tr className="h-8 border-b border-line text-left text-meta font-medium text-fg-3">
            <th scope="col" className="font-medium">
              Title
            </th>
            <th scope="col" className="w-24 font-medium max-md:hidden">
              Platform
            </th>
            <th scope="col" className="w-24 font-medium max-md:hidden">
              Published
            </th>
            <th scope="col" className={cx("w-20 font-medium", CELL_NUM)}>
              Views
            </th>
            <th scope="col" className={cx("w-16 font-medium max-md:hidden", CELL_NUM)}>
              Likes
            </th>
            <th scope="col" className={cx("w-24 font-medium max-md:hidden", CELL_NUM)}>
              Comments
            </th>
            <th scope="col" className={cx("w-28 font-medium max-md:hidden", CELL_NUM)}>
              Engagement
            </th>
            <th scope="col" className="w-8">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {published.map((i) => {
            const rate = engagement(i);
            const ask = developAsk(i);
            return (
              <tr key={i.id} className="group/row relative h-9 border-b border-line hover:bg-hover max-md:h-12">
                <td className="pr-4">
                  <button
                    type="button"
                    onClick={() => panel.open("content", i.id)}
                    className={cx(
                      "block max-w-full truncate rounded-sm text-left text-body text-fg outline-none after:absolute after:inset-0 focus-visible:underline",
                      focusRing,
                    )}
                  >
                    {i.title}
                  </button>
                </td>
                <td className="truncate text-fg-2 max-md:hidden">{platformLabel(i.platform) ?? "—"}</td>
                <td className="text-fg-2 tabular max-md:hidden">
                  {i.publish_date ? shortDate(i.publish_date, now) : "—"}
                </td>
                <td className={cx(CELL_NUM, i.views == null ? "text-fg-3" : "text-fg")}>{num(i.views)}</td>
                <td className={cx(CELL_NUM, "max-md:hidden", i.likes == null ? "text-fg-3" : "text-fg")}>
                  {num(i.likes)}
                </td>
                <td className={cx(CELL_NUM, "max-md:hidden", i.comments == null ? "text-fg-3" : "text-fg")}>
                  {num(i.comments)}
                </td>
                <td className={cx(CELL_NUM, "max-md:hidden", rate == null ? "text-fg-3" : "text-fg")}>
                  {rate == null ? "—" : `${rate.toFixed(1)}%`}
                </td>
                <td className="text-right">
                  <span className={ROW_ACTIONS}>
                    <Menu
                      label={`Actions for ${i.title}`}
                      placement="bottom-end"
                      trigger={<IconButton icon={Ellipsis} label={`Actions for ${i.title}`} className="relative z-1" />}
                    >
                      <MenuItem
                        icon={MessageSquare}
                        data-ask=""
                        disabled={offline}
                        hint={offline ? "Offline" : undefined}
                        onSelect={() => askAssistant(ask)}
                      >
                        {ask.label}
                      </MenuItem>
                      <MenuItem icon={Maximize2} onSelect={() => panel.open("content", i.id)}>
                        Open
                      </MenuItem>
                    </Menu>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
