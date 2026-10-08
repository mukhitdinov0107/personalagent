"use client";

import { ChevronRight } from "lucide-react";
import { AskButton } from "@/components/assistant/AskButton";
import { usePanel } from "@/components/shell/Inspector";
import { Icon } from "@/components/ui/glyphs";
import { EmptyState } from "@/components/ui/States";
import { cx } from "@/components/ui/utils";
import { useData, useNow } from "@/lib/client";
import { formatDay, parseUtc } from "@/lib/format";
import type { Automation } from "@/lib/profile";
import { localDay, reviewId, reviewKind, reviewPreview, scheduleText, type Review } from "./review";

const WEEKLY = { label: "Weekly review", message: "Run my weekly review.", mode: "weekly" };

/**
 * Reviews (§5.12): one line per stored review (date, kind, the first line of what it said) in a
 * hairline table. A row opens the reading panel; "Run weekly review" streams into the Assistant
 * panel, and the new review lands here once it is saved.
 */
export function ReviewList({ reviews }: { reviews: Review[] }) {
  const now = useNow(60_000);
  const panel = usePanel();
  const { data: prefs } = useData<{ automation?: Automation }>("/api/profile");
  const schedule = scheduleText(prefs?.automation);

  return (
    <section aria-labelledby="review-list">
      {/* The schedule sits on the right with the button, where every other section on Review names its window. */}
      <div className="mb-3 flex min-h-6 flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="review-list" className="text-heading text-fg">
          Reviews
        </h2>
        {schedule && <p className="text-ui text-fg-3 md:ml-auto">{schedule}</p>}
        <AskButton size="sm" ask={WEEKLY} className={schedule ? undefined : "md:ml-auto"}>
          Run weekly review
        </AskButton>
      </div>
      {!reviews.length ? (
        <EmptyState size="section" title="No reviews yet. The weekly review lands here, or run one now." />
      ) : (
        <ul className="flex flex-col border-t border-line">
          {reviews.map((r) => {
            const id = reviewId(r);
            const open = panel.kind === "review" && panel.id === id;
            const day = formatDay(localDay(parseUtc(r.created_at)), now);
            return (
              <li key={id} className="border-b border-line">
                <button
                  type="button"
                  aria-current={open || undefined}
                  onClick={() => panel.open("review", id)}
                  className={cx(
                    "-mx-3 grid w-[calc(100%+24px)] grid-cols-[112px_64px_minmax(0,1fr)_16px] items-center gap-x-4 rounded-md px-3 text-left",
                    "h-9 transition-colors duration-150 hover:duration-0 focus-ring-inset",
                    "max-md:h-auto max-md:grid-cols-[minmax(0,1fr)_16px] max-md:gap-y-0.5 max-md:py-3",
                    open ? "bg-selected" : "hover:bg-hover",
                  )}
                >
                  <span className="text-ui text-fg-2 tabular max-md:col-start-1">
                    {day}
                    <span className="ml-3 text-fg-3 md:hidden">{reviewKind(r)}</span>
                  </span>
                  <span className="text-ui text-fg-3 max-md:hidden">{reviewKind(r)}</span>
                  <span className="truncate text-body text-fg max-md:col-start-1 max-md:row-start-2 max-md:line-clamp-2 max-md:whitespace-normal">
                    {reviewPreview(r.summary)}
                  </span>
                  <Icon icon={ChevronRight} className="text-fg-3 max-md:col-start-2 max-md:row-span-2 max-md:row-start-1" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
