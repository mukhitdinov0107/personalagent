"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { Check, type LucideIcon } from "lucide-react";
import { LayerProvider, Portal, useFloating, useLayer, usePresence, type Placement } from "@/lib/ui/position";
import { Icon } from "./glyphs";
import { Kbd } from "./Kbd";
import { createTypeahead, cx, raisedPlane, Slot } from "./utils";

/** `open` is false during the 100ms exit, when hover must no longer move focus. */
type MenuContextValue = { open: boolean; close: () => void; rest: () => void };
const MenuContext = createContext<MenuContextValue | null>(null);

const ITEMS = '[role^="menuitem"]:not(:disabled)';

type TriggerProps = HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLElement>; disabled?: boolean };

export type MenuProps = {
  /** The control that opens the menu. It receives the ref, ARIA state and handlers. */
  trigger: ReactElement<TriggerProps>;
  children: ReactNode;
  /** Names the menu for screen readers ("Task actions"). */
  label?: string;
  placement?: Placement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
};

type Typeahead = ReturnType<typeof createTypeahead>;

/**
 * The keys of an open menu, on its role=menu element: arrows, Home and End move; typing jumps to an
 * item; an item's kbd letter runs it; Esc and Tab close. Handled keys stop here, so page shortcuts
 * and a dialog behind the menu never see them.
 */
function menuKeyDown(e: KeyboardEvent<HTMLDivElement>, typeahead: Typeahead, close: () => void) {
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(ITEMS)];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const go = (i: number) => items[(i + items.length) % items.length]?.focus({ preventScroll: true });
  const key = e.key;
  if (key === "ArrowDown") go(at + 1);
  else if (key === "ArrowUp") go(at < 0 ? -1 : at - 1);
  else if (key === "Home") go(0);
  else if (key === "End") go(-1);
  else if (key === "Escape" || key === "Tab") close();
  else if (key === " " && !typeahead.busy()) return;
  else if (key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const shortcut = items.find((item) => item.dataset.kbd === key.toLowerCase());
    if (shortcut && !typeahead.busy()) shortcut.click();
    else {
      const text = typeahead.push(key);
      const order = [...items.slice(at + 1), ...items.slice(0, at + 1)];
      order.find((item) => item.textContent?.trim().toLowerCase().startsWith(text))?.focus({ preventScroll: true });
    }
  } else return;
  e.preventDefault();
  e.stopPropagation();
}

/**
 * A list of actions on --raised (§4.10). Opens on pointerdown, or Enter, Space and the arrow keys.
 * Arrows, Home and End move; typing jumps to an item; an item's kbd letter runs it; Esc closes
 * and returns focus to the trigger.
 */
export function Menu({
  trigger,
  children,
  label,
  placement = "bottom-start",
  open: controlled,
  onOpenChange,
  className,
}: MenuProps) {
  const id = useId();
  const [uncontrolled, setUncontrolled] = useState(false);
  const open = controlled ?? uncontrolled;
  const mounted = usePresence(open, 100);
  const triggerRef = useRef<HTMLElement>(null);
  const { ref: panelRef, style: panelStyle } = useFloating<HTMLDivElement>({
    open: mounted,
    anchor: triggerRef,
    placement,
  });
  const entry = useRef<"menu" | "first" | "last">("menu");
  const pointerOpened = useRef(false);
  const [typeahead] = useState(createTypeahead);

  const setOpen = (next: boolean) => {
    setUncontrolled(next);
    onOpenChange?.(next);
  };
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };
  const { layer } = useLayer({ open, floating: panelRef, anchor: triggerRef, onDismiss: () => setOpen(false) });

  useEffect(() => {
    const menu = panelRef.current;
    if (!open || !menu) return;
    const items = menu.querySelectorAll<HTMLElement>(ITEMS);
    const target = entry.current === "first" ? items[0] : entry.current === "last" ? items[items.length - 1] : menu;
    (target ?? menu).focus({ preventScroll: true });
  }, [open, panelRef]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => menuKeyDown(e, typeahead, close);

  const triggerDisabled = Boolean(trigger.props.disabled);

  return (
    <>
      <Slot
        extra={{
          ref: triggerRef,
          "aria-haspopup": "menu",
          "aria-expanded": open,
          "aria-controls": open ? id : undefined,
          onPointerDown: (e: PointerEvent<HTMLElement>) => {
            if (e.pointerType !== "mouse" || e.button !== 0 || triggerDisabled) return;
            // Open on press for mice, and keep focus off the trigger so the menu can take it.
            e.preventDefault();
            pointerOpened.current = true;
            entry.current = "menu";
            setOpen(!open);
          },
          onClick: () => {
            if (pointerOpened.current) {
              pointerOpened.current = false;
              return;
            }
            entry.current = "first";
            setOpen(!open);
          },
          onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            entry.current = e.key === "ArrowDown" ? "first" : "last";
            setOpen(true);
          },
        }}
      >
        {trigger}
      </Slot>
      {mounted && (
        <Portal>
          <LayerProvider value={layer}>
            <MenuContext.Provider
              value={{
                open,
                close,
                // Only while open: a closing menu turns pointer-events off, which fires pointerleave on
                // the item under the pointer, and must not pull focus back from what the item opened.
                rest: () => open && panelRef.current?.focus({ preventScroll: true }),
              }}
            >
              <div
                ref={panelRef}
                id={id}
                role="menu"
                aria-label={label}
                tabIndex={-1}
                style={panelStyle}
                data-closed={open ? undefined : ""}
                onKeyDown={onKeyDown}
                className={cx(
                  "z-60 flex min-w-50 max-w-80 flex-col overflow-y-auto rounded-lg p-1 shadow-pop outline-none",
                  raisedPlane,
                  "transition-[opacity,scale] duration-160 ease-out starting:opacity-0 motion-safe:starting:scale-97",
                  "data-closed:pointer-events-none data-closed:opacity-0 data-closed:duration-100",
                  className,
                )}
              >
                {children}
              </div>
            </MenuContext.Provider>
          </LayerProvider>
        </Portal>
      )}
    </>
  );
}

/**
 * A menu's items laid out in a sheet: put it inside a Dialog, which is a bottom sheet in the phone
 * layout, for an action sheet (a task row's visible ⋯ on a phone, §4.7). The items, their keys and
 * close-on-select work as in Menu. Choosing an item closes the sheet before the item runs, so a
 * picker it opens (Priority…, Move to project…) lands above the page, not in the closing sheet.
 */
export function MenuSheet({ label, onClose, children }: { label?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [typeahead] = useState(createTypeahead);
  const close = () => {
    ref.current?.closest("dialog")?.close();
    onClose();
  };
  return (
    <MenuContext.Provider value={{ open: true, close, rest: () => ref.current?.focus({ preventScroll: true }) }}>
      {/* data-autofocus: with a keyboard the Dialog opens on the menu, so the arrows move at once. */}
      <div
        ref={ref}
        role="menu"
        aria-label={label}
        tabIndex={-1}
        data-autofocus=""
        // Tab stays in the sheet (its Close button), as in any dialog, instead of closing it.
        onKeyDown={(e) => e.key !== "Tab" && menuKeyDown(e, typeahead, close)}
        className="-mx-3 -mt-2 flex flex-col outline-none"
      >
        {children}
      </div>
    </MenuContext.Provider>
  );
}

export type MenuItemProps = {
  icon?: LucideIcon;
  /** Shortcut shown on the right. A single letter also runs the item while the menu is open. */
  kbd?: string;
  onSelect?: () => void;
  /** Delete and other destructive actions: --bad. */
  destructive?: boolean;
  disabled?: boolean;
  /** Renders a check on the right and makes the item a menuitemcheckbox. */
  checked?: boolean;
  /** Keep the menu open after selecting (toggles). */
  keepOpen?: boolean;
  /** Quiet text on the right, in place of a kbd: why an item is disabled ("Offline"), or a value. */
  hint?: ReactNode;
  children: ReactNode;
} & { [data: `data-${string}`]: string | boolean | undefined };

export function MenuItem({ icon, kbd, onSelect, destructive, disabled, checked, keepOpen, hint, children, ...data }: MenuItemProps) {
  const menu = useContext(MenuContext);
  return (
    <button
      {...data}
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked}
      tabIndex={-1}
      disabled={disabled}
      data-kbd={kbd && kbd.length === 1 ? kbd.toLowerCase() : undefined}
      onClick={() => {
        if (!keepOpen) menu?.close();
        onSelect?.();
      }}
      onPointerMove={(e) => {
        if (menu?.open && document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true });
      }}
      onPointerLeave={() => menu?.rest()}
      className={cx(
        "group/item flex h-8 w-full shrink-0 items-center gap-2 rounded-md px-2 text-left text-ui outline-none",
        "focus:bg-menu-selected disabled:opacity-45 max-md:h-11",
        destructive ? "text-bad" : "text-fg-2 focus:text-fg",
      )}
    >
      {icon && <Icon icon={icon} className={destructive ? undefined : "text-fg-3 group-focus/item:text-fg"} />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {checked && <Icon icon={Check} className="text-fg" />}
      {hint && <span className="shrink-0 text-meta text-fg-3">{hint}</span>}
      {kbd && <Kbd combo={kbd} aria-hidden className="max-md:hidden" />}
    </button>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="my-1 h-px shrink-0 bg-line" />;
}

/** A group heading inside a menu ("Move to project"). */
export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div role="presentation" className="flex h-6 shrink-0 items-center px-2 text-meta font-medium text-fg-3">
      {children}
    </div>
  );
}

/**
 * A quiet footnote at the end of a menu ("This will be deferral 3."). Not focusable; give the
 * trigger the same sentence through aria-describedby so screen readers hear it too.
 */
export function MenuNote({ children }: { children: ReactNode }) {
  return (
    <div role="presentation" className="max-w-70 shrink-0 px-2 pt-1 pb-1.5 text-meta text-fg-3">
      {children}
    </div>
  );
}

