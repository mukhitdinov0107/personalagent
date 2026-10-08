import { Suspense } from "react";
import type { Metadata } from "next";
import { ReviewView, ReviewWithRange } from "./_components/ReviewView";

export const metadata: Metadata = { title: "Review" };

/**
 * `/analytics` Review (docs/DESIGN.md §5.12). The range lives in ?range=, read under Suspense; while
 * the page prerenders, the same header and skeleton stand in.
 */
export default function ReviewPage() {
  return (
    <Suspense fallback={<ReviewView range={null} />}>
      <ReviewWithRange />
    </Suspense>
  );
}
