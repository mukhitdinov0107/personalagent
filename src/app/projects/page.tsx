import { Suspense } from "react";
import type { Metadata } from "next";
import { HeaderBar } from "@/components/ui/PageHeader";
import { LIST_BODY } from "./_components/layout";
import { ProjectsSkeleton, ProjectsView } from "./_components/ProjectsView";

export const metadata: Metadata = { title: "Projects" };

/** The list reads ?status and ?new from the URL, so it renders under Suspense with its own skeleton. */
export default function ProjectsPage() {
  return (
    <Suspense
      fallback={
        <>
          <HeaderBar title="Projects" />
          <div className={LIST_BODY}>
            <ProjectsSkeleton />
          </div>
        </>
      }
    >
      <ProjectsView />
    </Suspense>
  );
}
