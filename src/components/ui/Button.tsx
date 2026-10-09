"use client";

import { createContext, useContext, useEffect, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { ariaKeyShortcuts, useIsMac, useLiveCombo } from "@/lib/keys";
import type { Placement } from "@/lib/ui/position";
import { Icon, Spinner } from "./glyphs";
import { Kbd } from "./Kbd";
import { Menu } from "./Menu";
import { Tooltip } from "./Tooltip";
import { cx, focusRing, hoverFill } from "./utils";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-solid";

const Demoted = createContext(false);

/**
 * Law 3, one primary per view (§1): while `when` holds (an Inspector is open and carries its own
 * primary), every primary Button and SplitButton inside renders as secondary. HeaderBar wraps its
 * actions in it, and the Now block its buttons, so no page has to remember.
 */
export function DemotePrimary({ when, children }: { when: boolean; children: ReactNode }) {
  return <Demoted.Provider value={when}>{children}</Demoted.Provider>;
}

/** A primary steps down to secondary inside an active DemotePrimary. */
function useVariant<V extends string>(variant: V): V | "secondary" {
  const demoted = useContext(Demoted);
  return demoted && variant === "primary" ? "secondary" : variant;
}
export type ButtonSize = "sm" | "md" | "lg" | "xl";
type SizeKey = ButtonSize | "auto";

// No flex-shrink here: each control sets its own (shrink-0, or the fluid Combobox trigger).
const CORE = cx(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium max-md:min-w-11",
  "transition-[color,background-color,scale] duration-150 ease-out hover:duration-0 motion-safe:active:scale-98",
  focusRing,
);
const DISABLED = "disabled:pointer-events-none disabled:opacity-45";

// "value" is the ghost shape in --fg, for triggers that show a chosen value (Combobox).
const VARIANT: Record<ButtonVariant | "value", string> = {
  primary: "bg-primary text-on-primary hover:bg-primary/90",
  secondary: cx("text-fg inset-ring-1 inset-ring-line-strong", hoverFill),
  ghost: cx("text-fg-2 hover:text-fg", hoverFill),
  danger: "text-bad hover:bg-bad-subtle",
  "danger-solid": "bg-danger text-on-danger hover:bg-danger/90",
  value: cx("text-fg", hoverFill),
};

// Below 768px every size is a 44px target (§3.9). sm and md keep their type and padding and only
// grow taller; "auto" (no size) is md on desktop and becomes the full lg, the mobile default (§4.1).
const HEIGHT: Record<SizeKey, string> = {
  sm: "h-7 text-ui max-md:h-11",
  md: "h-8 text-ui max-md:h-11",
  lg: "h-11 text-touch",
  xl: "h-12 text-touch",
  auto: "h-8 text-ui max-md:h-11 max-md:text-touch",
};
const PAD: Record<SizeKey, string> = {
  sm: "px-2.5",
  md: "px-3",
  lg: "px-4",
  xl: "px-4",
  auto: "px-3 max-md:px-4",
};

/** Negative margins equal to each size's padding, so a ghost label sits on the content edge. */
const FLUSH: Record<"start" | "end", Record<SizeKey, string>> = {
  start: { sm: "-ml-2.5", md: "-ml-3", lg: "-ml-4", xl: "-ml-4", auto: "-ml-3 max-md:-ml-4" },
  end: { sm: "-mr-2.5", md: "-mr-3", lg: "-mr-4", xl: "-mr-4", auto: "-mr-3 max-md:-mr-4" },
};
export type Flush = "start" | "end";

/**
 * Button classes, for a Link or other element that has to look like a Button. Give that element
 * `data-touch` too, so the rendered audit checks its 44px target. `fluid` lets it shrink with its
 * row (down to its own min width) so a long label truncates in an inner `truncate` span instead
 * of overflowing; buttons otherwise keep their size.
 */
export function buttonClass({
  variant = "secondary",
  size,
  fluid = false,
  flush,
  className,
}: { variant?: ButtonVariant | "value"; size?: ButtonSize; fluid?: boolean; flush?: Flush; className?: string } = {}): string {
  const key = size ?? "auto";
  return cx(
    CORE,
    fluid ? "min-w-0 max-w-full shrink" : "shrink-0",
    DISABLED,
    VARIANT[variant],
    HEIGHT[key],
    PAD[key],
    flush && FLUSH[flush][key],
    className,
  );
}

/** True once `flag` has stayed true for `ms`, so quick work never flashes a spinner. */
function useDelayed(flag: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!flag) return;
    const t = window.setTimeout(() => setLate(true), ms);
    return () => {
      window.clearTimeout(t);
      setLate(false);
    };
  }, [flag, ms]);
  return flag && late;
}

type ContentProps = {
  icon?: LucideIcon;
  iconClassName?: string;
  kbd?: string;
  loading: boolean;
  size?: ButtonSize;
  solid: boolean;
  children?: ReactNode;
};

/** Leading icon (or spinner), label, then the kbd hint, which is hidden on touch layouts. */
function ButtonContent({ icon, iconClassName, kbd, loading, size, solid, children }: ContentProps) {
  const spinning = useDelayed(loading, 150);
  return (
    <>
      {spinning ? <Spinner size={14} /> : icon && <Icon icon={icon} size={size === "sm" ? 14 : 16} className={iconClassName} />}
      {children}
      {kbd && <Kbd combo={kbd} tone={solid ? "solid" : "default"} aria-hidden className="ml-0.5 max-md:hidden" />}
    </>
  );
}

export type ButtonProps = ComponentPropsWithRef<"button"> & {
  variant?: ButtonVariant;
  /** Omit for md on desktop and lg below 768px. sm and md stay compact but are 44px tall below 768px. */
  size?: ButtonSize;
  icon?: LucideIcon;
  /** Extra classes for the leading icon (a fill or a tone); it keeps its size and stroke. */
  iconClassName?: string;
  /** Shortcut in the keys.ts syntax ("c", "mod+enter"), shown 8px after the label. */
  kbd?: string;
  /** Keeps the label, swaps the icon for a spinner after 150ms and blocks repeat clicks. */
  loading?: boolean;
  /**
   * Pulls a ghost button out by its own padding so its label (or icon) sits on the content edge:
   * "start" for an inline action that begins a line, "end" for one that ends a row.
   */
  flush?: Flush;
  /**
   * Lets it shrink with its row (down to its own min width), for a label that can be long: put
   * the part that may truncate in an inner `min-w-0 truncate` span. Buttons otherwise keep their size.
   */
  fluid?: boolean;
  asChild?: never;
};

/** Verb plus object, sentence case (§4.1, §6). One primary per view. */
export function Button({
  variant: variantProp = "secondary",
  size,
  icon,
  iconClassName,
  kbd: kbdProp,
  loading = false,
  flush,
  fluid,
  type = "button",
  className,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  const mac = useIsMac();
  const kbd = useLiveCombo(kbdProp);
  const variant = useVariant(variantProp);
  return (
    <button
      {...rest}
      type={type}
      data-variant={variant}
      data-touch=""
      aria-busy={loading || undefined}
      // A shortcut shown in a wrapping Tooltip instead of the label passes its own aria-keyshortcuts.
      aria-keyshortcuts={kbd ? ariaKeyShortcuts(kbd, mac) : rest["aria-keyshortcuts"]}
      onClick={(e) => {
        if (loading) e.preventDefault();
        else onClick?.(e);
      }}
      className={buttonClass({ variant, size, flush, fluid, className })}
    >
      <ButtonContent
        icon={icon}
        iconClassName={iconClassName}
        kbd={kbd}
        loading={loading}
        size={size}
        solid={variant === "primary" || variant === "danger-solid"}
      >
        {children}
      </ButtonContent>
    </button>
  );
}

export type IconButtonProps = Omit<ComponentPropsWithRef<"button">, "children" | "aria-label"> & {
  icon: LucideIcon;
  /** Extra classes for the icon (a fill or a tone); it keeps its size and stroke. */
  iconClassName?: string;
  /** The accessible name, also shown in the tooltip with the shortcut. */
  label: string;
  /**
   * Omit for 28px on desktop and 44px with a 20px icon at stroke 1.75 below 768px. lg is always
   * 44px with that 20px icon (the mobile top bar). sm and md are 44px below 768px with a 16px icon.
   * xs is a 24px in-row stepper (a goal's − and +) with a 14px icon, 44px below 768px.
   */
  size?: "xs" | "sm" | "md" | "lg";
  /** ghost by default; danger is the Inspector's Delete as an icon (text-bad, §4.1). */
  variant?: "ghost" | "secondary" | "danger";
  kbd?: string;
  tooltipPlacement?: Placement;
};

const SQUARE: Record<"xs" | "sm" | "md" | "lg" | "auto", string> = {
  xs: "size-6 max-md:size-11",
  sm: "size-7 max-md:size-11",
  md: "size-8 max-md:size-11",
  lg: "size-11",
  auto: "size-7 max-md:size-11",
};

/** A square icon control. Its label is required and shows in a tooltip (§4.1). */
export function IconButton({
  icon,
  iconClassName,
  label,
  size,
  variant = "ghost",
  kbd: kbdProp,
  tooltipPlacement,
  type = "button",
  className,
  ...rest
}: IconButtonProps) {
  const mac = useIsMac();
  const kbd = useLiveCombo(kbdProp);
  return (
    <Tooltip label={label} kbd={kbd} placement={tooltipPlacement}>
      <button
        {...rest}
        type={type}
        aria-label={label}
        aria-keyshortcuts={kbd ? ariaKeyShortcuts(kbd, mac) : undefined}
        data-variant={variant}
        data-touch=""
        className={cx(CORE, "shrink-0", DISABLED, VARIANT[variant], SQUARE[size ?? "auto"], className)}
      >
        {/* 44px touch controls carry the mobile bar's glyph: 20px at stroke 1.75 (§2.10). */}
        {size === "lg" ? (
          <Icon icon={icon} size={20} strokeWidth={1.75} className={iconClassName} />
        ) : size === "xs" ? (
          <Icon icon={icon} size={14} className={iconClassName} />
        ) : (
          <Icon icon={icon} className={cx(!size && "max-md:size-5 max-md:[stroke-width:1.75]", iconClassName)} />
        )}
      </button>
    </Tooltip>
  );
}

export type SplitButtonProps = Omit<ButtonProps, "variant" | "children" | "asChild"> & {
  variant?: "primary" | "secondary";
  children: ReactNode;
  /** MenuItems for the chevron segment. */
  menu: ReactNode;
  /** Names the chevron segment ("More ways to defer"). */
  menuLabel: string;
  menuPlacement?: Placement;
};

/** The main action, a short divider, then a chevron segment that opens a Menu of alternatives (§4.1). */
export function SplitButton({
  variant: variantProp = "secondary",
  size,
  icon,
  iconClassName,
  kbd: kbdProp,
  loading = false,
  menu,
  menuLabel,
  menuPlacement = "bottom-end",
  disabled,
  type = "button",
  className,
  children,
  onClick,
  ...rest
}: SplitButtonProps) {
  const mac = useIsMac();
  const kbd = useLiveCombo(kbdProp);
  const variant = useVariant(variantProp);
  const solid = variant === "primary";
  const segment = cx(CORE, "h-full shrink-0", solid ? "hover:bg-on-primary/10" : hoverFill);
  const key = size ?? "auto";
  return (
    <span
      data-variant={variant}
      className={cx(
        "relative inline-flex shrink-0 items-center rounded-md",
        HEIGHT[key],
        solid
          ? "bg-primary text-on-primary"
          : "text-fg after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:inset-ring-1 after:inset-ring-line-strong",
        disabled && "pointer-events-none opacity-45",
        className,
      )}
    >
      <button
        {...rest}
        type={type}
        disabled={disabled}
        data-touch=""
        aria-busy={loading || undefined}
        aria-keyshortcuts={kbd ? ariaKeyShortcuts(kbd, mac) : undefined}
        onClick={(e) => {
          if (loading) e.preventDefault();
          else onClick?.(e);
        }}
        className={cx(segment, PAD[key], "rounded-r-none")}
      >
        <ButtonContent icon={icon} iconClassName={iconClassName} kbd={kbd} loading={loading} size={size} solid={solid}>
          {children}
        </ButtonContent>
      </button>
      <span aria-hidden className="h-4 w-px shrink-0 bg-current/20" />
      <Menu
        label={menuLabel}
        placement={menuPlacement}
        trigger={
          <button
            type="button"
            aria-label={menuLabel}
            disabled={disabled}
            data-touch=""
            className={cx(segment, "w-6 rounded-l-none max-md:w-11")}
          >
            <Icon icon={ChevronDown} size={14} />
          </button>
        }
      >
        {menu}
      </Menu>
    </span>
  );
}
