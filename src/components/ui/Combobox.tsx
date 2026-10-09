"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import {
  LayerProvider,
  Portal,
  useFloating,
  useLayer,
  usePresence,
  useReturnFocus,
  type Anchor,
  type Placement,
} from "@/lib/ui/position";
import { buttonClass } from "./Button";
import { inputClass, useFieldControl } from "./Field";
import { Icon } from "./glyphs";
import { createTypeahead, cx, raisedPlane } from "./utils";

const SEARCH_AFTER = 7;

export type ComboboxOption<V> = {
  value: V;
  label: string;
  /** An AreaDot, StatusCircle or icon before the label. */
  leading?: ReactNode;
  /** Quiet text on the right ("3 open"). */
  hint?: string;
  /** Extra words the search matches ("CSC263" for "CSC 263"). */
  keywords?: string;
};

export type ComboboxProps<V> = {
  value: V;
  options: ComboboxOption<V>[];
  onChange: (value: V) => void;
  /** The property it sets ("Priority"); with the value it names the trigger. */
  label: string;
  /** Trigger text when the value matches no option. */
  placeholder?: string;
  searchPlaceholder?: string;
  /** List width in px. */
  width?: number;
  placement?: Placement;
  /** Control the list from outside: a menu item, a palette command or a row shortcut opens it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Open beside this element or point instead of a trigger, which is then not rendered: "Priority…"
   * in a row's ⋯ menu anchors to the ⋯ button, P on a focused row to the row. Use with `open`.
   * Closing returns focus to whatever had it when the list opened.
   */
  anchor?: Anchor;
  disabled?: boolean;
  /**
   * "ghost" (default) is the quiet value trigger of property rows. "field" is bordered like an Input,
   * full width with a trailing chevron, for forms (Log reading's Metric); inside a Field it takes the
   * label's id and description.
   */
  variant?: "ghost" | "field";
  /** A 12px chevron after the ghost trigger's value, for "Every [Sunday ▾]" and ▾ property triggers. */
  chevron?: boolean;
  className?: string;
};

/**
 * A ghost trigger showing the value, opening a list of 32px options (§4.2). More than seven
 * options add a search field. Arrows move, Enter picks, Esc closes; without search, typing
 * jumps to an option. With `anchor` it is the list alone, opened from elsewhere.
 */
export function Combobox<V>({
  value,
  options,
  onChange,
  label,
  placeholder = "None",
  searchPlaceholder = "Search",
  width = 240,
  placement = "bottom-start",
  open: controlled,
  onOpenChange,
  anchor,
  disabled,
  variant = "ghost",
  chevron = false,
  className,
}: ComboboxProps<V>) {
  const id = useId();
  const fieldControl = useFieldControl<{ id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }>({});
  const selectedIndex = options.findIndex((o) => Object.is(o.value, value));
  const selected = options[selectedIndex];
  const [uncontrolled, setUncontrolled] = useState(false);
  const open = controlled ?? uncontrolled;
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(Math.max(0, selectedIndex));
  const mounted = usePresence(open, 100);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { ref: panelRef, style: panelStyle } = useFloating<HTMLDivElement>({
    open: mounted,
    anchor: anchor ?? triggerRef,
    placement,
  });
  const [typeahead] = useState(createTypeahead);

  const setOpen = (next: boolean) => {
    setUncontrolled(next);
    onOpenChange?.(next);
  };
  // Back to the trigger, else whatever had focus when the list opened, else the anchor element.
  const focusBack = useReturnFocus(open, panelRef, (opener) => [
    triggerRef.current,
    opener,
    anchor && "current" in anchor ? anchor.current : null,
  ]);
  // A press on an outside anchor (the ⋯ button, the row) is outside: it dismisses the list and
  // leaves focus where the press puts it.
  const { layer } = useLayer({
    open,
    floating: panelRef,
    anchor: anchor ? undefined : triggerRef,
    onDismiss: () => {
      focusBack.skipNext();
      setOpen(false);
    },
  });

  // Every opening, however it happens, starts unfiltered on the current value.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery("");
      setActive(Math.max(0, selectedIndex));
    }
  }

  const searchable = options.length > SEARCH_AFTER;
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => `${o.label} ${o.keywords ?? ""}`.toLowerCase().includes(q)) : options;

  const close = () => {
    setOpen(false);
    focusBack.restore();
  };
  const pick = (option: ComboboxOption<V> | undefined) => {
    if (!option) return;
    close();
    if (!Object.is(option.value, value)) onChange(option.value);
  };

  useEffect(() => {
    if (open) (searchRef.current ?? listRef.current)?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const onKeyDown = (e: KeyboardEvent) => {
    const last = shown.length - 1;
    const key = e.key;
    if (key === "ArrowDown") setActive((i) => (i >= last ? 0 : i + 1));
    else if (key === "ArrowUp") setActive((i) => (i <= 0 ? last : i - 1));
    else if (key === "Home" && !searchable) setActive(0);
    else if (key === "End" && !searchable) setActive(last);
    else if (key === "Enter") pick(shown[active]);
    else if (key === "Escape" || key === "Tab") close();
    else if (!searchable && key.length === 1 && key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const text = typeahead.push(key);
      const order = [...shown.keys()].map((n) => (n + active + 1) % shown.length);
      const match = order.find((n) => shown[n].label.toLowerCase().startsWith(text));
      if (match !== undefined) setActive(match);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const activeId = shown[active] ? `${id}-${active}` : undefined;

  return (
    <>
      {!anchor && (
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? `${id}-list` : undefined}
          aria-label={`${label}: ${selected?.label ?? placeholder}`}
          {...(variant === "field" ? fieldControl : {})}
          data-touch=""
          onClick={() => setOpen(!open)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            setOpen(true);
          }}
          // It shrinks with its row and truncates the value instead of pushing past it.
          className={
            variant === "field"
              ? cx(inputClass, "relative flex items-center gap-2 pr-7 text-left", className)
              : buttonClass({ variant: "value", size: "sm", fluid: true, className: cx("justify-start", className) })
          }
        >
          {selected?.leading && <span className="flex shrink-0 items-center">{selected.leading}</span>}
          <span className={cx("truncate", !selected && "text-fg-3")}>{selected?.label ?? placeholder}</span>
          {variant === "field" ? (
            <Icon icon={ChevronDown} size={14} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-fg-3" />
          ) : (
            chevron && <Icon icon={ChevronDown} size={12} className="shrink-0 text-fg-3" />
          )}
        </button>
      )}
      {mounted && (
        <Portal>
          <LayerProvider value={layer}>
            <div
              ref={panelRef}
              style={{ ...panelStyle, width }}
              data-closed={open ? undefined : ""}
              onKeyDown={onKeyDown}
              className={cx(
                "z-60 flex flex-col overflow-hidden rounded-lg shadow-pop",
                raisedPlane,
                "transition-[opacity,scale] duration-160 ease-out starting:opacity-0 motion-safe:starting:scale-97",
                "data-closed:pointer-events-none data-closed:opacity-0 data-closed:duration-100",
              )}
            >
              {searchable && (
                <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3 max-md:h-11">
                  <Icon icon={Search} className="text-fg-3" />
                  <input
                    ref={searchRef}
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setActive(0);
                    }}
                    role="combobox"
                    aria-label={`${label}: search`}
                    aria-controls={`${id}-list`}
                    aria-expanded
                    aria-autocomplete="list"
                    aria-activedescendant={activeId}
                    placeholder={searchPlaceholder}
                    className="min-w-0 flex-1 bg-transparent text-ui text-fg outline-none placeholder:text-fg-3 max-md:text-input-touch"
                  />
                </div>
              )}
              <div
                ref={listRef}
                id={`${id}-list`}
                role="listbox"
                aria-label={label}
                tabIndex={searchable ? -1 : 0}
                aria-activedescendant={searchable ? undefined : activeId}
                className="max-h-80 min-h-0 overflow-y-auto p-1 outline-none"
              >
                {shown.length === 0 && <p className="flex h-8 items-center px-2 text-ui text-fg-3">No matches.</p>}
                {shown.map((option, i) => {
                  const isSelected = option === selected;
                  return (
                    <div
                      key={i}
                      id={`${id}-${i}`}
                      data-index={i}
                      role="option"
                      aria-selected={isSelected}
                      onPointerMove={() => i !== active && setActive(i)}
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => pick(option)}
                      className={cx(
                        "flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-ui max-md:h-11",
                        i === active ? "bg-menu-selected text-fg" : "text-fg-2",
                      )}
                    >
                      {option.leading}
                      <span className="min-w-0 flex-1 truncate">{option.label}</span>
                      {option.hint && <span className="shrink-0 text-meta text-fg-3 tabular">{option.hint}</span>}
                      {isSelected && <Icon icon={Check} className="text-fg" />}
                    </div>
                  );
                })}
              </div>
            </div>
          </LayerProvider>
        </Portal>
      )}
    </>
  );
}
