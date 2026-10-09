"use client";

import { Fragment } from "react";
import { comboCaps, useIsMac, useLiveCombo } from "@/lib/keys";
import { cx } from "./utils";

// KeyboardEvent.key names to cap labels. The only file allowed to draw key glyphs (§2.10).
const MAC: Record<string, string> = { Meta: "⌘", Control: "⌃", Alt: "⌥" };
const OTHER: Record<string, string> = { Meta: "Win", Control: "Ctrl", Alt: "Alt" };
const SHARED: Record<string, string> = {
  Shift: "⇧",
  Enter: "↵",
  Backspace: "⌫",
  Escape: "esc",
  Delete: "Del",
  " ": "Space",
  Space: "Space",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  PageUp: "PgUp",
  PageDown: "PgDn",
};

/** "solid" is for caps on a filled button: no fill, the button's own text color at 70%. */
export type KbdTone = "default" | "solid";

function Caps({ caps, tone, mac }: { caps: string[]; tone: KbdTone; mac: boolean }) {
  return (
    <span className="inline-flex gap-0.5">
      {caps.map((name, i) => (
        <kbd
          key={i}
          className={cx(
            "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-sm px-1 font-sans text-caption",
            tone === "solid" ? "opacity-70" : "bg-sunk text-fg-3",
          )}
        >
          {(mac ? MAC : OTHER)[name] ?? SHARED[name] ?? name}
        </kbd>
      ))}
    </span>
  );
}

/**
 * Key caps for a shortcut in the keys.ts syntax: "c", "mod+k", "mod+shift+enter".
 * A chord ("g t") reads "G then T".
 */
export function Kbd({
  combo,
  tone = "default",
  className,
  "aria-hidden": ariaHidden,
}: {
  combo: string;
  tone?: KbdTone;
  className?: string;
  /** Hide the caps from assistive tech when the control already carries aria-keyshortcuts. */
  "aria-hidden"?: boolean;
}) {
  const mac = useIsMac();
  // With single-key shortcuts off (Settings › General), their caps go too.
  const live = useLiveCombo(combo);
  if (!live) return null;
  const steps = comboCaps(live, mac);
  return (
    <kbd aria-hidden={ariaHidden} className={cx("inline-flex shrink-0 items-center gap-1 font-sans", className)}>
      {steps.map((caps, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-caption text-fg-3">then</span>}
          <Caps caps={caps} tone={tone} mac={mac} />
        </Fragment>
      ))}
    </kbd>
  );
}

/** Several shortcuts pressed one after another, written out: "G then T". */
export function KbdSequence({ combos, className }: { combos: string[]; className?: string }) {
  return <Kbd combo={combos.join(" ")} className={className} />;
}
