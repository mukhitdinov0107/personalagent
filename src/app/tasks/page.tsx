import type { Metadata } from "next";
import { TasksView } from "./_components/TasksView";

export const metadata: Metadata = { title: "Tasks" };

/** Tasks (docs/DESIGN.md §5.2). The page is a client view; this wrapper carries the metadata. */
export default function TasksPage() {
  return <TasksView />;
}
