import { Suspense } from "react";
import type { Metadata } from "next";
import { HeaderBar } from "@/components/ui/PageHeader";
import { CANVAS_BODY } from "@/app/projects/_components/layout";
import { BoardSkeleton } from "./_components/ContentBoard";
import { ContentView } from "./_components/ContentView";

export const metadata: Metadata = { title: "Content" };

/** The view and filters live in the URL, so the page renders under Suspense with the board skeleton. */
export default function ContentPage() {
  return (
    <Suspense
      fallback={
        <>
          <HeaderBar title="Content" />
          <div className={CANVAS_BODY}>
            <BoardSkeleton />
          </div>
        </>
      }
    >
      <ContentView />
    </Suspense>
  );
}
