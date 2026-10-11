"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, CircleAlert } from "lucide-react";
import { onToast } from "@/lib/client";
import { useShortcut } from "@/lib/keys";
import { useFloatingOpen, useLayerRoot } from "@/lib/ui/position";
import { Button } from "./Button";
import { Icon, Spinner } from "./glyphs";
import { cx, raisedPlane } from "./utils";

/*
 * Toasts (docs/DESIGN.md §4.12): 5s, or 6s with an action. Each pauses on hover, all pause while
 * the tab is hidden or any toast has keyboard focus; at most three show. `onClose` reports why a
 * toast left, so a deferred delete can commit on "timeout" and cancel on "action" (Undo).
 *
 * The keyboard reaches them without tabbing past the page: ⌘Z runs the newest Undo (outside text
 * fields, which keep their own undo) and ⌥N moves focus to the newest toast's first action; Esc
 * there hands focus back.
 */

const MAX = 3;

export type ToastTone = "done" | "error" | "loading" | "plain";
export type ToastAction = { label: string; onClick: () => void };
export type ToastCloseReason = "timeout" | "dismiss" | "action";

export type ToastOptions = {
  /** Reuse an id to update a toast in place (streaming "Filing with the assistant…"). */
  id?: string;
  /** done: Check in --fg-2 (default). error: CircleAlert in --bad. loading: spinner, no timeout. */
  tone?: ToastTone;
  /** The quieter second part of the message, in --fg-3. */
  detail?: string;
  /** Up to two ghost actions: Undo, Open, Retry, Review. */
  actions?: ToastAction[];
  /** Milliseconds. Defaults to 5000, 6000 with an action, and no limit while loading. */
  duration?: number;
  /** Called once when the toast leaves. An overflowed toast leaves with "timeout". */
  onClose?: (reason: ToastCloseReason) => void;
};

/** A message plus options, for toast.promise results. */
export type ToastContent = string | ({ message: string } & Omit<ToastOptions, "id">);

type ToastRecord = ToastOptions & { id: string; message: string; tone: ToastTone; version: number };

let toasts: readonly ToastRecord[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function close(id: string, reason: ToastCloseReason) {
  const record = toasts.find((t) => t.id === id);
  if (!record) return;
  toasts = toasts.filter((t) => t.id !== id);
  emit();
  record.onClose?.(reason);
}

function upsert(message: string, options: ToastOptions): string {
  const id = options.id ?? `toast-${++seq}`;
  const prior = toasts.find((t) => t.id === id);
  const record: ToastRecord = {
    ...prior,
    ...options,
    id,
    message,
    tone: options.tone ?? prior?.tone ?? "done",
    version: (prior?.version ?? 0) + 1,
  };
  toasts = prior ? toasts.map((t) => (t.id === id ? record : t)) : [...toasts, record];
  emit();
  while (toasts.length > MAX) close(toasts[0].id, "timeout");
  return id;
}

/** Where focus was before ⌥N moved it into a toast, so it can go back there. */
let focusReturn: HTMLElement | null = null;

/** Back where ⌥N found focus; if that control has gone (a completed row collapsed), to the page. */
function giveFocusBack() {
  const back = focusReturn;
  focusReturn = null;
  const target = back?.isConnected ? back : document.getElementById("content");
  target?.focus({ preventScroll: true });
}

/** Runs the newest toast's action with this label (⌘Z: "Undo"). False when no toast offers it. */
function runNewest(label: string): boolean {
  const record = [...toasts].reverse().find((t) => t.actions?.some((a) => a.label === label));
  const action = record?.actions?.find((a) => a.label === label);
  if (!record || !action) return false;
  const fromToast = focusInToasts();
  close(record.id, "action");
  action.onClick();
  if (fromToast) giveFocusBack();
  return true;
}

/** Moves focus to the newest toast's first action (⌥N). False when no toast has one. */
function focusNewest(): boolean {
  const buttons = document.querySelectorAll<HTMLElement>("[data-toasts] [data-toast-action]");
  const target = [...buttons].at(-1)?.closest("[data-toast]")?.querySelector<HTMLElement>("[data-toast-action]");
  if (!target) return false;
  const active = document.activeElement;
  if (!target.closest("[data-toasts]")?.contains(active)) focusReturn = active instanceof HTMLElement && active !== document.body ? active : null;
  target.focus();
  return true;
}

/** About three lines of a toast's message. */
const MESSAGE_MAX = 100;

/**
 * A toast's message as it shows: whole up to MESSAGE_MAX characters, else cut with "…", so a long
 * name in it ("Added “Email TA” in <a 110-character project>") never grows the toast to seven
 * lines. A curly quote the cut leaves open is closed.
 */
export function clipMessage(message: string): string {
  if (message.length <= MESSAGE_MAX) return message;
  const cut = `${message.slice(0, MESSAGE_MAX - 1).trimEnd()}…`;
  const open = (cut.match(/“/g) ?? []).length > (cut.match(/”/g) ?? []).length;
  return open ? `${cut}”` : cut;
}

const split = (content: ToastContent): [string, Omit<ToastOptions, "id">] =>
  typeof content === "string" ? [content, {}] : [content.message, content];

/**
 * Shows a toast and returns its id. Copy never uses separators: `Completed “Gym”` with [Undo].
 *
 *   toast(`Deleted ${quoted(title)}`, { actions: [{ label: "Undo", onClick: restore }], onClose })
 *   toast.error("Couldn't save the task.", { actions: [{ label: "Retry", onClick: save }] })
 *   toast.promise(save(), { loading: "Saving…", success: "Saved", error: "Couldn't save." })
 */
export const toast = Object.assign((message: string, options: ToastOptions = {}) => upsert(message, options), {
  error: (message: string, options: ToastOptions = {}) => upsert(message, { ...options, tone: "error" }),
  loading: (message: string, options: ToastOptions = {}) => upsert(message, { ...options, tone: "loading" }),
  /** Changes a live toast in place and restarts its timer. No-op if it has gone. */
  update: (id: string, patch: ToastOptions & { message?: string }) => {
    const prior = toasts.find((t) => t.id === id);
    if (prior) upsert(patch.message ?? prior.message, { ...patch, id });
  },
  dismiss: (id: string) => close(id, "dismiss"),
  /** Loading until `promise` settles, then success or error. Returns `promise` for the caller to await. */
  promise: <T,>(
    promise: Promise<T>,
    messages: {
      loading: string;
      success: ToastContent | ((value: T) => ToastContent);
      error: ToastContent | ((error: unknown) => ToastContent);
    },
    options: ToastOptions = {},
  ): Promise<T> => {
    const id = upsert(messages.loading, { ...options, tone: "loading" });
    promise.then(
      (value) => {
        const [message, rest] = split(
          typeof messages.success === "function" ? messages.success(value) : messages.success,
        );
        upsert(message, { duration: undefined, ...rest, id, tone: rest.tone ?? "done" });
      },
      (error: unknown) => {
        const [message, rest] = split(typeof messages.error === "function" ? messages.error(error) : messages.error);
        upsert(message, { duration: undefined, ...rest, id, tone: "error" });
      },
    );
    return promise;
  },
});

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const NONE: readonly ToastRecord[] = [];

const subscribeFocus = (l: () => void) => {
  document.addEventListener("focusin", l);
  document.addEventListener("focusout", l);
  return () => {
    document.removeEventListener("focusin", l);
    document.removeEventListener("focusout", l);
  };
};
const focusInToasts = () => document.activeElement?.closest("[data-toasts]") != null;

const subscribeVisibility = (l: () => void) => {
  document.addEventListener("visibilitychange", l);
  return () => document.removeEventListener("visibilitychange", l);
};

/*
 * Where the stack sits while the Inspector is open (§3.4, §4.12). Pushed, the Inspector is a
 * column of the content pane, so the stack stays at the bottom right of the page column beside
 * it. As an overlay or a sheet, the stack lifts 8px above the panel's pinned bottom row (the
 * footer's Start focus, Not today and Delete, or the assistant's composer) so the next action is
 * never covered. Read from the DOM: the open [data-inspector] dialog, its data-mode, and the
 * bottom of its .scroll-region body.
 */
const PAGE_INSET = 16;
const STACK_GAP = 8;

function readInset(): string {
  const dialog = document.querySelector<HTMLElement>("dialog[data-inspector][open]");
  if (!dialog) return "";
  if (dialog.dataset.mode === "push") {
    const left = dialog.getBoundingClientRect().left;
    return left > 0 ? `right:${Math.round(window.innerWidth - left + PAGE_INSET)}` : "";
  }
  const body = dialog.querySelector(".scroll-region");
  if (!body) return "";
  const lift = Math.round(window.innerHeight - body.getBoundingClientRect().bottom + STACK_GAP);
  return lift > STACK_GAP ? `bottom:${lift}` : "";
}

function subscribeInset(onChange: () => void) {
  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(onChange);
  };
  // Panels open, switch, change mode and mount their footer while a toast is up.
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "data-mode"] });
  window.addEventListener("resize", schedule);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener("resize", schedule);
  };
}
const NO_SUBSCRIPTION = () => () => {};
const NO_INSET = () => "";

/** The stack's inline offset, measured only while toasts show. */
function insetStyle(inset: string): CSSProperties | undefined {
  const [side, value] = inset.split(":");
  if (side === "right") return { right: `${value}px` };
  if (side === "bottom") return { bottom: `max(var(--toast-bottom), ${value}px)` };
  return undefined;
}

function ToastItem({ record, hold }: { record: ToastRecord; hold: boolean }) {
  const { id, tone, message, detail, actions = [], version } = record;
  const shown = clipMessage(message);
  const duration = record.duration ?? (tone === "loading" ? Infinity : actions.length ? 6000 : 5000);
  const remaining = useRef(duration);
  // Hover holds this toast; the state leaves with it, so nothing stays paused. A hidden tab and
  // keyboard focus anywhere in the stack (`hold`) hold every toast.
  const [held, setHeld] = useState(false);
  const paused = held || hold;

  useEffect(() => {
    remaining.current = duration;
  }, [version, duration]);
  useEffect(() => {
    if (paused || !Number.isFinite(duration)) return;
    const started = Date.now();
    const t = window.setTimeout(() => close(id, "timeout"), remaining.current);
    return () => {
      window.clearTimeout(t);
      remaining.current -= Date.now() - started;
    };
  }, [paused, duration, id, version]);

  return (
    <div
      data-toast={id}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      className={cx(
        // On phones the actions are 44px tall, so the row centres on them instead of the first line.
        "pointer-events-auto flex w-full items-start gap-2.5 rounded-lg px-3.5 py-3 shadow-pop max-md:items-center",
        raisedPlane,
        "transition-[opacity,translate] duration-200 ease-out starting:opacity-0 motion-safe:starting:translate-y-2",
      )}
    >
      {tone !== "plain" && (
        <span className="flex h-4.5 shrink-0 items-center">
          {tone === "loading" ? (
            <Spinner className="text-fg-3" />
          ) : (
            <Icon
              icon={tone === "error" ? CircleAlert : Check}
              className={tone === "error" ? "text-bad" : "text-fg-2"}
            />
          )}
        </span>
      )}
      {/* A long word breaks instead of widening the toast; a long message shows clipped (clipMessage)
          and is read whole. The detail, which says how to fix a failure, is never cut. */}
      <p className="min-w-0 flex-1 text-ui text-fg [overflow-wrap:anywhere]">
        {shown === message ? (
          message
        ) : (
          <>
            <span aria-hidden>{shown}</span>
            <span className="sr-only">{message}</span>
          </>
        )}
        {detail && <span className="text-fg-3"> {detail}</span>}
      </p>
      {actions.length > 0 && (
        <span className="-my-[5px] -mr-1.5 flex shrink-0 gap-0.5">
          {actions.slice(0, 2).map((action) => (
            <Button
              key={action.label}
              data-toast-action=""
              variant="ghost"
              size="sm"
              kbd={action.label === "Undo" ? "mod+z" : undefined}
              onClick={(e) => {
                // An action taken from the keyboard hands focus back to where ⌥N found it.
                const fromKeyboard = e.currentTarget.matches(":focus-visible");
                close(id, "action");
                action.onClick();
                if (fromKeyboard) giveFocusBack();
              }}
            >
              {action.label}
            </Button>
          ))}
        </span>
      )}
    </div>
  );
}

/**
 * Mount once in the shell; it also shows the data layer's toasts. Bottom-right of the content pane,
 * above the docked composer of /ai and /welcome (--composer-h); on phones, full width above the tab bar and
 * mini-player, whose combined height the shell sets as --dock-h. While a modal is open the stack moves into it, so Undo stays clickable. While the
 * Inspector is open the stack moves beside it (pushed) or above its footer (overlay, sheet).
 */
export function Toaster() {
  const list = useSyncExternalStore(
    subscribe,
    () => toasts,
    () => NONE,
  );
  // Failures and Undo prompts from the data layer (mutate, deferCommit).
  useEffect(
    () =>
      onToast(({ message, detail, tone, actions, duration, onClose }) => {
        toast(message, {
          detail,
          duration,
          onClose,
          tone: tone ?? "done",
          actions: actions?.map((a) => ({ label: a.label, onClick: a.run })),
        });
      }),
    [],
  );
  const hidden = useSyncExternalStore(
    subscribeVisibility,
    () => document.hidden,
    () => false,
  );
  const showing = list.length > 0;
  const inset = useSyncExternalStore(
    showing ? subscribeInset : NO_SUBSCRIPTION,
    showing ? readInset : NO_INSET,
    NO_INSET,
  );
  // Keyboard focus anywhere in the stack holds every toast, so tabbing between them never races a
  // timer. Read from the document, so a focused toast that leaves releases the hold.
  const focused = useSyncExternalStore(subscribeFocus, focusInToasts, () => false);

  // ⌘Z undoes the newest change that offers Undo. Declined when none does, and never inside a text
  // field, so the field's own undo keeps working.
  useShortcut("global", "mod+z", () => runNewest("Undo"), { label: "Undo the last change" });
  useShortcut("global", "alt+n", () => focusNewest(), { label: "Go to the newest toast" });

  const root = useLayerRoot();
  // Toasts sit above menus and popovers (z-70), except while one is open: then they drop below it
  // (z-55, still above dialogs), so a popover's footer is never under a toast.
  const yielding = useFloatingOpen();
  if (!root) return null;
  // A live region, not a landmark: Settings has its own Notifications section, and toasts need no
  // place in the landmark list. Insets keep the stack clear of a landscape phone's notch.
  return createPortal(
    <div
      aria-live="polite"
      data-toasts=""
      style={insetStyle(inset)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !focusReturn) return;
        e.stopPropagation();
        giveFocusBack();
      }}
      className={cx(
        // A docked composer (/ai and /welcome publish --composer-h) lifts the stack 8px above it, so Send stays clickable.
        "pointer-events-none fixed right-[calc(24px+env(safe-area-inset-right))] bottom-(--toast-bottom) flex w-90 flex-col gap-2 [--toast-bottom:max(24px,calc(var(--composer-h,0px)+8px))]",
        yielding ? "z-55" : "z-70",
        "max-md:right-[max(16px,env(safe-area-inset-right))] max-md:left-[max(16px,env(safe-area-inset-left))] max-md:w-auto max-md:[--toast-bottom:calc(var(--dock-h,56px)+var(--composer-h,0px)+var(--kb,0px)+env(safe-area-inset-bottom)+8px)]",
      )}
    >
      {list.map((record) => (
        <ToastItem key={record.id} record={record} hold={hidden || focused} />
      ))}
    </div>,
    root,
  );
}

