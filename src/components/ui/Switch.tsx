"use client";

import type { ComponentPropsWithRef } from "react";
import { cx, focusRing } from "./utils";

export type SwitchProps = Omit<ComponentPropsWithRef<"button">, "onChange" | "value" | "children"> & {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Accessible name when no visible label points at the switch with aria-labelledby. */
  label?: string;
};

/** A neutral on/off toggle (§4.3): --fg track when on, --edge when off. Never accent. */
export function Switch({ checked, onChange, label, className, onClick, ...rest }: SwitchProps) {
  return (
    <button
      {...rest}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        onClick?.(e);
        onChange(!checked);
      }}
      className={cx(
        "relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full p-0.5 transition-colors duration-120",
        "before:absolute before:-inset-x-1 before:-inset-y-1.5 max-md:before:-inset-x-1.5 max-md:before:-inset-y-3.5",
        "disabled:pointer-events-none disabled:opacity-45",
        checked ? "bg-fg" : "bg-edge",
        focusRing,
        className,
      )}
    >
      <span
        aria-hidden
        className={cx(
          "size-3.5 rounded-full bg-surface motion-safe:transition-[translate] motion-safe:duration-120 motion-safe:ease-out",
          checked && "translate-x-3.5",
        )}
      />
    </button>
  );
}
