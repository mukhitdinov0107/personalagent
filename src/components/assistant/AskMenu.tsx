"use client";

import { ChevronDown, MessageSquare, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import { AskButton } from "./AskButton";
import { askAssistant, OFFLINE_REASON, useAssistantOffline } from "./store";

/**
 * One of a page's assistant prompts: the menu label, what is sent, and the run's mode ("chat" by
 * default). `subject` and `ref` name the object it acts on, as in askAssistant.
 */
export type AskPrompt = { label: string; message: string; mode?: string; icon?: LucideIcon; subject?: string; ref?: string };

const request = (p: AskPrompt) => ({ label: p.label, message: p.message, mode: p.mode ?? "chat", subject: p.subject, ref: p.ref });

/**
 * The header's "Ask ▾" (§3.3): a secondary sm button (MessageSquare, "Ask", a 12px chevron) whose
 * menu holds this page's assistant prompts. Each runs in the Assistant panel. It carries data-ask,
 * and with no API key it is disabled with the offline reason (§3.12). On phones the same prompts
 * reach the top bar's ⋯ through the page's palette commands, so pages usually hide it there
 * (HeaderBar phoneActions={false}). A page with one prompt gets that prompt as a plain button
 * ("Check goal alignment"): a menu of one is a click for nothing.
 */
export function AskMenu({ prompts, className }: { prompts: AskPrompt[]; className?: string }) {
  const offline = useAssistantOffline();
  if (prompts.length === 1) {
    const p = prompts[0];
    return (
      <AskButton size="sm" icon={p.icon ?? MessageSquare} className={className} ask={request(p)}>
        {p.label}
      </AskButton>
    );
  }
  const trigger = (
    <Button size="sm" icon={MessageSquare} data-ask="" disabled={offline} className={className}>
      Ask
      <Icon icon={ChevronDown} size={12} className="text-fg-3" />
    </Button>
  );
  if (offline)
    return (
      <Tooltip label={OFFLINE_REASON} whenDisabled>
        {trigger}
      </Tooltip>
    );
  return (
    <Menu label="Ask the assistant" placement="bottom-end" trigger={trigger}>
      {prompts.map((p) => (
        <MenuItem
          key={p.label}
          icon={p.icon}
          data-ask=""
          onSelect={() => askAssistant(request(p))}
        >
          {p.label}
        </MenuItem>
      ))}
    </Menu>
  );
}
