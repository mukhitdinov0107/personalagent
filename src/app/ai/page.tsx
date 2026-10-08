import type { Metadata } from "next";
import { AssistantView } from "./_components/AssistantView";

export const metadata: Metadata = { title: "Assistant" };

/** `/ai` (docs/DESIGN.md §5.11): the full view of the one assistant thread. */
export default function AssistantPage() {
  return <AssistantView />;
}
