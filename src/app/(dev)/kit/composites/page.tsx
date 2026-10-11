import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "Composites kit" };

/**
 * Dev-only specimens for the shared composites (today/, task/, assistant/), each owned by its folder's
 * engineer. The kits are imported inside the development branch only, so a production build drops them.
 */
export default async function CompositesKitPage() {
  if (process.env.NODE_ENV === "development") {
    const [{ TodayKit }, { TaskKit }, { AssistantKit }] = await Promise.all([
      import("@/components/today/TodayKit"),
      import("@/components/task/TaskKit"),
      import("@/components/assistant/AssistantKit"),
    ]);
    const kits = [
      { id: "today", title: "Today", Kit: TodayKit },
      { id: "task", title: "Tasks", Kit: TaskKit },
      { id: "assistant", title: "Assistant", Kit: AssistantKit },
    ];
    return (
      <div className="px-8 pb-16 max-lg:px-6 max-md:px-4">
        <h1 className="sr-only">Composites kit</h1>
        {kits.map(({ id, title, Kit }) => (
          <section key={id} id={id} className="mt-10 first:mt-6">
            <h2 className="mb-3 text-heading text-fg">{title}</h2>
            <Kit />
          </section>
        ))}
      </div>
    );
  }
  notFound();
}

