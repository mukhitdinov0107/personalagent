"use client";

import { Button, IconButton, type ButtonProps, type IconButtonProps } from "@/components/ui/Button";
import { Tooltip } from "@/components/ui/Tooltip";
import { askAssistant, OFFLINE_REASON, useAssistantOffline, type AskRequest } from "./store";

type Ask = AskRequest;

export type AskButtonProps = Omit<ButtonProps, "onClick"> & {
  /** What to ask. The run opens in the Assistant panel, labelled with `ask.label`. */
  ask?: Ask;
  /** Instead of `ask`, for controls that ask through their own store (kit, composer chips). */
  onClick?: () => void;
};

/**
 * An Ask control (§3.8, §3.12): a Button that streams a run into the Assistant panel. It carries
 * `data-ask`, and with no API key it is disabled with the "Assistant offline" tooltip.
 */
export function AskButton({ ask, onClick, disabled, ...rest }: AskButtonProps) {
  const offline = useAssistantOffline();
  const button = (
    <Button
      {...rest}
      data-ask=""
      disabled={offline || disabled}
      onClick={() => (onClick ? onClick() : ask && askAssistant(ask))}
    />
  );
  return offline ? (
    <Tooltip label={OFFLINE_REASON} whenDisabled>
      {button}
    </Tooltip>
  ) : (
    button
  );
}

export type AskIconButtonProps = Omit<IconButtonProps, "onClick"> & { ask?: Ask; onClick?: () => void };

/** The IconButton form of an Ask control. Offline it shows the offline reason instead of its label. */
export function AskIconButton({ ask, onClick, disabled, label, ...rest }: AskIconButtonProps) {
  const offline = useAssistantOffline();
  const button = (
    <IconButton
      {...rest}
      label={label}
      data-ask=""
      disabled={offline || disabled}
      onClick={() => (onClick ? onClick() : ask && askAssistant(ask))}
    />
  );
  return offline ? (
    <Tooltip label={OFFLINE_REASON} whenDisabled>
      {button}
    </Tooltip>
  ) : (
    button
  );
}
