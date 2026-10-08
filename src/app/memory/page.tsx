import type { Metadata } from "next";
import { MemoryView } from "./_components/MemoryView";

export const metadata: Metadata = { title: "Memory" };

/** `/memory` (docs/DESIGN.md §5.13): audit and correct what the assistant believes. */
export default function MemoryPage() {
  return <MemoryView />;
}
