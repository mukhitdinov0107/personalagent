"use client";

// The task composites' only links to other owners' modules (Wave 2 contracts): the Inspector host
// and shell data (A), the command palette (A), the focus player's actions (A) and the assistant
// thread (D). Keeping them here means a contract change is fixed in one place.

export { InspectorBody, InspectorFooter, InspectorHeader, openPanel, usePanel } from "@/components/shell/Inspector";
export { usePageCommands, type PaletteCommand } from "@/components/shell/CommandPalette";
export { completeFocus, stopFocus, StopFilled, type Session as FocusSession } from "@/components/shell/FocusPlayer";
export { OFFLINE_HINT, OFFLINE_REASON, useShell } from "@/components/shell/useShell";
export { askAssistant } from "@/components/assistant/store";
