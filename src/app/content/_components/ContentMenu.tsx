"use client";

import { Maximize2, MessageSquare, Trash } from "lucide-react";
import { askAssistant, useAssistantOffline } from "@/components/assistant/store";
import { openPanel } from "@/components/shell/Inspector";
import { StagePie } from "@/components/ui/glyphs";
import { MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/Menu";
import type { ContentItem } from "@/lib/types";
import { developAsk, moveItem, removeItem, STAGES, stageLabel } from "./content";

/**
 * A piece's ⋯ (§5.9): Move to (the touch way to move), the assistant, Open, Delete. Opening the
 * Inspector is "Open", as in the Task menu, so "Edit" names only the stage (§6.3).
 */
export function ContentMenuItems({ item, openable = true }: { item: ContentItem; openable?: boolean }) {
  const offline = useAssistantOffline();
  const ask = developAsk(item);
  return (
    <>
      <MenuLabel>Move to</MenuLabel>
      {STAGES.map((s) => (
        <MenuItem key={s} checked={item.status === s} onSelect={() => moveItem(item, s)}>
          <span className="flex items-center gap-2">
            <StagePie stage={s} />
            {stageLabel[s]}
          </span>
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem
        icon={MessageSquare}
        data-ask=""
        disabled={offline}
        hint={offline ? "Offline" : undefined}
        onSelect={() => askAssistant(ask)}
      >
        {ask.label}
      </MenuItem>
      {openable && (
        <MenuItem icon={Maximize2} onSelect={() => openPanel("content", item.id)}>
          Open
        </MenuItem>
      )}
      <MenuItem icon={Trash} destructive onSelect={() => removeItem(item)}>
        Delete
      </MenuItem>
    </>
  );
}
