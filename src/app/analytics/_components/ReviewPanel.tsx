"use client";

import { Copy } from "lucide-react";
import { Markdown } from "@/components/assistant/Markdown";
import { InspectorBody, InspectorHeader } from "@/components/shell/Inspector";
import { IconButton } from "@/components/ui/Button";
import { EmptyState, ErrorRow, Skeleton } from "@/components/ui/States";
import { toast } from "@/components/ui/Toast";
import { useData, useNow } from "@/lib/client";
import { fmtTime, formatDay, parseUtc } from "@/lib/format";
import type { Analytics } from "@/lib/analytics";
import { analyticsUrl, localDay, rangeFromLocation, reviewId, reviewKind } from "./review";

function copy(text: string) {
  navigator.clipboard?.writeText(text).then(
    () => toast("Copied"),
    () => toast.error("Couldn't copy the review."),
  );
}

/**
 * `?panel=review:id` (§5.12): a stored review in a reading view. It reads the cached Review data
 * for the range on screen, so it opens at once from the list.
 */
export default function ReviewPanel({ id }: { id: number | null }) {
  const { data, error, reload } = useData<Analytics>(analyticsUrl(rangeFromLocation()));
  const now = useNow(60_000);
  const review = id === null ? null : (data?.reviews.find((r) => reviewId(r) === id) ?? null);

  if (!review) {
    return (
      <>
        <InspectorHeader breadcrumb="Review" />
        <InspectorBody>
          {error && !data ? (
            <ErrorRow message="Couldn't load this review." detail={error} onRetry={() => void reload()} />
          ) : !data ? (
            <div aria-hidden className="flex flex-col gap-3">
              <Skeleton className="h-6.5 w-1/2" />
              <Skeleton className="h-4 w-1/3" />
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-5 w-full" />
              ))}
            </div>
          ) : (
            <EmptyState size="section" title="This review isn't in the list any more." />
          )}
        </InspectorBody>
      </>
    );
  }

  const at = parseUtc(review.created_at);
  const kind = reviewKind(review);
  return (
    <>
      <InspectorHeader
        breadcrumb={
          <span className="flex min-w-0 items-center gap-1.5">
            <span>Review</span>
            <span aria-hidden className="text-fg-4">
              /
            </span>
            <span className="truncate">{kind}</span>
          </span>
        }
        actions={<IconButton icon={Copy} label="Copy review" onClick={() => copy(review.summary)} />}
      />
      <InspectorBody>
        <h2 className="text-title text-fg">{kind} review</h2>
        <p className="mt-1 text-meta text-fg-3">
          <time dateTime={at.toISOString()}>
            {formatDay(localDay(at), now)} at {fmtTime(at)}
          </time>
        </p>
        <Markdown text={review.summary} className="mt-4" />
      </InspectorBody>
    </>
  );
}
