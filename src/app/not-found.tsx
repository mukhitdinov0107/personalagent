import type { Metadata } from "next";
import { NotFoundView } from "./_components/NotFoundView";

export const metadata: Metadata = { title: "Not found" };

/** Unmatched URLs and notFound() calls. The view is a client component; this carries the metadata. */
export default function NotFound() {
  return <NotFoundView />;
}
