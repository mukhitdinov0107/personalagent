import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "Kit" };

/**
 * Dev-only story page for every ui primitive in every variant (docs/DESIGN.md §8.5 gate 2). The kit
 * is imported inside the development branch only, so a production build drops it uncompiled.
 */
export default async function KitPage() {
  if (process.env.NODE_ENV === "development") {
    const { Kit } = await import("./Kit");
    return <Kit />;
  }
  notFound();
}

