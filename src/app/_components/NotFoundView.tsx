"use client";

import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { buttonClass } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/States";

/**
 * Unmatched URLs render inside the shell as a page empty state (§4.14), at the page gutter like
 * error.tsx, so they carry the page's one h1.
 */
export function NotFoundView() {
  return (
    <section className="px-8 pb-10 max-lg:px-6 max-md:px-4">
      <EmptyState
        as="h1"
        icon={FileQuestion}
        title="This page doesn't exist."
        body="Check the address, or start again from Today."
        action={
          <Link href="/" className={buttonClass()}>
            Go to Today
          </Link>
        }
      />
    </section>
  );
}
