"use client";

import { usePathname, useRouter } from "next/navigation";
import { Maximize2 } from "lucide-react";
import { InspectorBody, InspectorHeader, useInspectorMode, usePanel } from "@/components/shell/Inspector";
import { IconButton } from "@/components/ui/Button";
import { AssistantComposer, PANEL_MODES } from "./Composer";
import { Starters, type StarterSource } from "./Starters";
import { Thread } from "./Thread";

export type AssistantPanelProps = {
  /** The Inspector passes every panel its id; the assistant has no entity, so it reads nothing from it. */
  id: number | null;
  /** Fixed starter data for kit specimens. Omit to read /api/dashboard. */
  starters?: StarterSource;
};

/**
 * ?panel=assistant (§3.8): the same single thread as /ai inside the 400px Inspector. The header
 * opens the full view; the thread scrolls in the panel body, starting from three contextual
 * starters when it is empty (beside Today, one line); the composer stays pinned below it with the page context it will
 * attach. Runs here never offer "Continue in Assistant": this is the assistant.
 */
export default function AssistantPanel({ starters }: AssistantPanelProps) {
  const router = useRouter();
  const panel = usePanel();
  const pathname = usePathname();
  const mode = useInspectorMode();
  // Beside Today (docked or pushed, or floating over its edge; not a phone sheet that covers it)
  // the page already shows every fact a starter would offer (law 5).
  const dayOnPage = pathname === "/" && mode !== null && mode !== "sheet";
  return (
    <>
      <InspectorHeader
        breadcrumb={<h2 className="text-heading text-fg">Assistant</h2>}
        actions={<IconButton icon={Maximize2} label="Open full view" onClick={() => router.push("/ai")} />}
      />
      <InspectorBody>
        <Thread variant="panel" onReview={() => panel.open("inbox")} empty={<Starters variant="panel" source={starters} dayOnPage={dayOnPage} />} />
      </InspectorBody>
      <div className="shrink-0 px-5 pt-2 pb-4 max-md:pb-[max(16px,env(safe-area-inset-bottom))]">
        <AssistantComposer modes={PANEL_MODES} focusOnOpen />
      </div>
    </>
  );
}
