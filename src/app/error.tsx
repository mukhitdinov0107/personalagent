"use client";

import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { refreshCache } from "@/lib/client";

/**
 * Replaces the failed page inside the shell, so it carries the page's h1; laid out as a page empty
 * state (§4.14) at the page gutter.
 */
export default function RouteError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <section aria-labelledby="route-error-title" className="px-8 pt-16 pb-10 max-lg:px-6 max-md:px-4">
      <Icon icon={CircleAlert} size={32} strokeWidth={1.25} className="mb-4 text-fg-4" />
      <h1 id="route-error-title" className="text-heading text-fg">
        This page hit an error.
      </h1>
      {error.message && <p className="mt-1 max-w-90 text-ui text-fg-3">{error.message}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {/* Fresh data first: a page that crashed on a cached list would crash on it again. */}
        <Button onClick={() => void refreshCache().finally(retry)}>Try again</Button>
        <Link href="/" className={buttonClass({ variant: "ghost" })}>
          Go to Today
        </Link>
      </div>
    </section>
  );
}
