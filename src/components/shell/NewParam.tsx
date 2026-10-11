"use client";

import { Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Called with the kind and the parameters that came with it, such as the palette's typed text
 * (`?new=idea&title=…`), so the form can open prefilled.
 */
export type OnNew = (kind: string, params: URLSearchParams) => void;

/**
 * Opens a page's create form from `?new=<kind>` (the palette's Create items and the phone ⋯
 * navigate there), then drops the parameter, and `title` and `date` with it, so Back and a reload
 * don't open it again. Mount it once in the page; it renders nothing and carries its own Suspense
 * boundary for useSearchParams.
 */
export function NewParam({ onNew }: { onNew: OnNew }) {
  return (
    <Suspense fallback={null}>
      <NewParamReader onNew={onNew} />
    </Suspense>
  );
}

function NewParamReader({ onNew }: { onNew: OnNew }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const latest = useRef(onNew);
  useLayoutEffect(() => {
    latest.current = onNew;
  });
  const kind = params.get("new");
  useEffect(() => {
    if (!kind) return;
    const rest = new URLSearchParams(window.location.search);
    latest.current(kind, new URLSearchParams(rest));
    rest.delete("new");
    rest.delete("title");
    // A prefilled day (a habit toast's Log workout: ?new=workout&date=…) goes with it too.
    rest.delete("date");
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [kind, pathname, router]);
  return null;
}
