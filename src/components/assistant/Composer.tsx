"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import Link from "next/link";
import { ArrowUp } from "lucide-react";
import { IconButton } from "@/components/ui/Button";
import { StopFilled } from "@/components/ui/glyphs";
import { cx, focusRing, lastInput } from "@/components/ui/utils";
import { isPhoneLayout } from "@/lib/usePhone";
import { AskButton } from "./AskButton";
import { useAssistantKeyKnown, useAssistantOffline, useAssistantPageContext, useAssistantThread } from "./store";

/** The server modes, as actions (§5.11): each chip runs that mode, with the draft if there is one. */
export const MODES = [
  { mode: "next", label: "What next", message: "What should I do next?" },
  { mode: "plan", label: "Plan my day", message: "Plan my day." },
  { mode: "review", label: "Review today", message: "Review today." },
  { mode: "weekly", label: "Weekly review", message: "Run my weekly review." },
] as const;

export type AssistantMode = (typeof MODES)[number]["mode"];
const ALL_MODES: readonly AssistantMode[] = MODES.map((m) => m.mode);
/** The chips that fit the 400px panel beside Send. */
export const PANEL_MODES: readonly AssistantMode[] = ["next", "plan", "review"];

export type ComposerProps = {
  value: string;
  onChange: (value: string) => void;
  /** Called with the trimmed text on ↵ (desktop) or the Send button. */
  onSend: (text: string) => void;
  onStop: () => void;
  /** A run is streaming: Send becomes Stop. The text stays editable. */
  busy: boolean;
  /** Shows the mode chips. */
  onMode?: (mode: AssistantMode, label: string, message: string) => void;
  /** Which chips, in order. Narrow columns (the panel) show the first three so nothing is cut off. */
  modes?: readonly AssistantMode[];
  /** ↑ in an empty composer puts the last message back to edit. */
  lastMessage?: () => string | null;
  /** "Context: CSC 263", attached to what is sent. */
  context?: string | null;
  /** Change it to move focus into the composer (an ask placed text here). */
  focusNonce?: number;
  /**
   * Claims the request focusNonce announces (the store's takeFocus): only the composer that gets
   * it takes focus, once, so one mounting later never takes focus on arrival (§3.4). Without it,
   * every focusNonce above 0 focuses.
   */
  takeFocus?: () => boolean;
  /** Forces the no-key state; defaults to the shell's hasApiKey. */
  offline?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  /** Marks the textarea `data-autofocus`, so the Inspector focuses it when the panel opens. */
  focusOnOpen?: boolean;
  className?: string;
};

const supportsFieldSizing = () => typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");
const touchLayout = isPhoneLayout;

/**
 * What a composer does with a focus request (focusNonce, §5.11). Until the shell has said whether
 * there is a key (`known`) it waits, leaving the request unclaimed: a field focused before then can
 * turn into the offline line under the cursor, which drops focus to the body but leaves the
 * browser's Tab starting point in the composer, so the first Tab would skip "Skip to content" and
 * the sidebar for the line's Settings link. Once known, the request is claimed with or without a
 * field (one with no key has none), so a composer mounting later finds nothing to take; a request
 * that waited doesn't pull focus from where the person has `moved` it since.
 */
export function focusAction({
  nonce,
  known,
  takeFocus,
  field,
  moved,
}: {
  nonce: number;
  known: boolean;
  takeFocus?: () => boolean;
  field: boolean;
  moved: boolean;
}): "wait" | "focus" | "none" {
  if (!nonce) return "none";
  if (!known) return "wait";
  if (takeFocus && !takeFocus()) return "none";
  return field && !moved ? "focus" : "none";
}

/**
 * The assistant composer (§5.11): autosizing 44 to 200px, ↵ sends, ⇧↵ adds a newline, ↑ on empty
 * edits the last message, IME composition is respected. On phones Return is a newline and the
 * button sends. With no API key it is a single row of copy instead.
 */
export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  busy,
  onMode,
  modes = ALL_MODES,
  lastMessage,
  context,
  focusNonce,
  takeFocus,
  offline: forced,
  placeholder = "Ask, decide, or tell it what changed",
  autoFocus,
  focusOnOpen,
  className,
}: ComposerProps) {
  const shellOffline = useAssistantOffline();
  const offline = forced ?? shellOffline;
  const keyKnown = useAssistantKeyKnown();
  const known = forced !== undefined || keyKnown;
  const ref = useRef<HTMLTextAreaElement>(null);
  // Where focus was when a request had to wait for the key (focusAction); undefined when none waits.
  const waitedFrom = useRef<Element | null | undefined>(undefined);
  const caretToEnd = useRef(false);
  // The accent ring shows only when focus arrives by keyboard (Tab, ⌘J, a key that placed a draft).
  // A text field matches :focus-visible on any focus, so the focus /ai gives it on arrival, or a
  // click into it, would otherwise ring it as if they had tabbed there.
  const [keyFocus, setKeyFocus] = useState(false);

  // Autosize fallback where field-sizing isn't supported.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || supportsFieldSizing()) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !caretToEnd.current) return;
    caretToEnd.current = false;
    el.setSelectionRange(el.value.length, el.value.length);
  }, [value]);

  // A focus request is one-shot: the first composer to run this once the key is known claims it,
  // focused or not, and a composer mounting later finds nothing to take (focusAction).
  useEffect(() => {
    const waited = waitedFrom.current;
    const el = ref.current;
    const action = focusAction({
      nonce: focusNonce ?? 0,
      known,
      takeFocus,
      field: Boolean(el),
      moved: waited !== undefined && document.activeElement !== waited,
    });
    waitedFrom.current = action === "wait" ? document.activeElement : undefined;
    if (action !== "focus" || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focusNonce, takeFocus, known]);

  if (offline) {
    return (
      <div className={className}>
        <p className="flex min-h-11 items-center rounded-xl bg-sunk px-3.5 py-2.5 text-ui text-fg-3 ring-1 ring-edge ring-inset">
          <span>
            The assistant isn&apos;t connected. Add your API key in{" "}
            <Link href="/settings" className={cx("rounded-sm text-fg underline underline-offset-2", focusRing)}>
              Settings
            </Link>
            .
          </span>
        </p>
      </div>
    );
  }

  const submit = () => {
    const text = value.trim();
    if (!text || busy) return;
    onSend(text);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    } else if (e.key === "Enter" && !e.shiftKey && !e.altKey && !touchLayout()) {
      e.preventDefault();
      submit();
    } else if (e.key === "ArrowUp" && value === "" && lastMessage) {
      const last = lastMessage();
      if (!last) return;
      e.preventDefault();
      caretToEnd.current = true;
      onChange(last);
    }
  };

  return (
    // data-composer: the shell keeps focused controls clear of a docked composer (AppShell).
    <div data-composer="" className={className}>
      {context && <p className="mb-1.5 truncate text-meta text-fg-3">Context: {context}</p>}
      <div
        className={cx(
          "rounded-xl bg-field ring-1 ring-edge ring-inset",
          // The accent ring takes the place of the edge ring instead of orbiting it.
          keyFocus && "outline-2 -outline-offset-1 outline-accent",
        )}
      >
        <textarea
          ref={ref}
          value={value}
          rows={1}
          aria-label="Message the assistant"
          placeholder={placeholder}
          autoFocus={autoFocus}
          data-autofocus={focusOnOpen ? "" : undefined}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setKeyFocus(lastInput() === "keyboard")}
          onBlur={() => setKeyFocus(false)}
          className={cx(
            "block max-h-50 min-h-11 w-full resize-none bg-transparent px-3.5 py-2.5 text-reading text-fg outline-none field-sizing-content",
            "placeholder:text-fg-3 max-md:text-input-touch",
          )}
        />
        <div className="flex items-center gap-2 px-2 pb-2">
          {onMode ? (
            // Below 768px the chips can outrun the row: they scroll, end with 8px of room, and a hairline
            // before Send marks the scroller's edge, so a clipped chip reads as more to scroll to.
            <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [contain:inline-size] [scrollbar-width:none] max-md:scroll-px-2 max-md:pr-2">
              {MODES.filter((m) => modes.includes(m.mode)).map((m) => (
                <AskButton
                  key={m.mode}
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => onMode(m.mode, m.label, m.message)}
                >
                  {m.label}
                </AskButton>
              ))}
            </div>
          ) : (
            <span className="flex-1" />
          )}
          {onMode && <span aria-hidden className="h-6 w-px shrink-0 bg-line md:hidden" />}
          {busy ? (
            <IconButton icon={StopFilled} label="Stop" variant="secondary" onClick={onStop} />
          ) : (
            <IconButton icon={ArrowUp} label="Send" kbd="enter" variant="secondary" disabled={!value.trim()} onClick={submit} />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * For a page that docks the composer at the bottom of its pane (/ai, /welcome): publishes the
 * dock's height as --composer-h on the root element while it is mounted, so the toast stack sits
 * above it instead of over Send, on phones and on desktop (§4.12). The ref must be set when the
 * hook's component mounts: a dock that appears later goes in a component of its own.
 */
export function useComposerHeight(dock: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const bar = dock.current;
    if (!bar) return;
    const html = document.documentElement;
    const observer = new ResizeObserver(() => html.style.setProperty("--composer-h", `${Math.round(bar.offsetHeight)}px`));
    observer.observe(bar);
    return () => {
      observer.disconnect();
      html.style.removeProperty("--composer-h");
    };
  }, [dock]);
}

/**
 * The composer bound to the shared thread: draft, send, stop, ↑ and the page context. The panel
 * and /ai both render this, so a draft placed by an ask shows wherever the person is.
 */
export function AssistantComposer({
  modes = ALL_MODES,
  mode: typedMode = "chat",
  placeholder,
  className,
  autoFocus,
  focusOnOpen,
}: {
  /** Mode chips to show; an empty list hides the row's chips. */
  modes?: readonly AssistantMode[];
  /** The server mode typed messages run in: "chat", or "onboarding" on the setup page. */
  mode?: string;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  focusOnOpen?: boolean;
}) {
  const thread = useAssistantThread();
  const context = useAssistantPageContext();
  const send = (text: string, mode = typedMode, label?: string) => {
    const ok = thread.send(text, mode, label ? { label, origin: "ask", context } : { context });
    if (ok) thread.setDraft("");
  };
  return (
    <Composer
      className={className}
      autoFocus={autoFocus}
      focusOnOpen={focusOnOpen}
      placeholder={placeholder}
      value={thread.draft}
      onChange={thread.setDraft}
      onSend={(text) => send(text)}
      onStop={thread.stop}
      busy={thread.busy}
      lastMessage={thread.lastMessage}
      context={context}
      focusNonce={thread.focusNonce}
      takeFocus={thread.takeFocus}
      modes={modes}
      onMode={
        modes.length
          ? (mode, label, message) => {
              const draft = thread.draft.trim();
              if (draft) send(draft, mode);
              else send(message, mode, label);
            }
          : undefined
      }
    />
  );
}
