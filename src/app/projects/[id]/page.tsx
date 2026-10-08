import { Suspense } from "react";
import type { Metadata } from "next";
import { get } from "@/lib/repo";
import type { Project } from "@/lib/types";
import { Workspace, WorkspaceSkeleton } from "./Workspace";

const projectName = (id: string) => {
  const n = Number(id);
  return Number.isFinite(n) ? (get<Project>("projects", n)?.name ?? null) : null;
};

/** "ZamonPrep – Personal OS". Params are runtime data, so this resolves at request time. */
export async function generateMetadata({ params }: PageProps<"/projects/[id]">): Promise<Metadata> {
  const { id } = await params;
  return { title: projectName(id) ?? "Project not found" };
}

/**
 * The id is runtime data (no generateStaticParams), so the workspace renders under Suspense. The
 * name is resolved here, as the metadata does, so the header shows it from the first client frame.
 */
export default function ProjectWorkspacePage({ params }: PageProps<"/projects/[id]">) {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      {params.then(({ id }) => (
        <Workspace id={Number(id)} initialName={projectName(id)} />
      ))}
    </Suspense>
  );
}
