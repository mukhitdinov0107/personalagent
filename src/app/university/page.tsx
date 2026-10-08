import type { Metadata } from "next";
import { Suspense } from "react";
import { UniversityFallback, UniversityView } from "./_components/UniversityView";

export const metadata: Metadata = { title: "University" };

/** Palette creates arrive as ?new=…, so the client view reads the URL under a Suspense boundary. */
export default function UniversityPage() {
  return (
    <Suspense fallback={<UniversityFallback />}>
      <UniversityView />
    </Suspense>
  );
}
