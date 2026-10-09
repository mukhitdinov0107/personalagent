"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { useScopeLayer, useShortcut } from "@/lib/keys";
import { Button, DemotePrimary, IconButton } from "./Button";
import { ErrorRow } from "./States";
import { SHEET_HANDLE, SheetGrabber, useSheetDrag } from "./useSheetDrag";
import { cx } from "./utils";

const WIDTH = {
  confirm: "w-100",
  form: "w-120",
  composer: "w-140",
  wide: "w-180",
} as const;

const FIELDS = "input:not(:disabled):not([type=hidden]), textarea:not(:disabled), select:not(:disabled)";

/**
 * Where focus lands: the element marked data-autofocus, wherever it sits, else the first field. On a
 * touch screen, nowhere inside: landing in a field would raise the keyboard unasked and cover the
 * sheet (Log workout in landscape), so focus rests on the panel, as a touch Popover's does (§4.10,
 * §4.11), and a tap on the field brings the keyboard.
 */
function initialFocus(panel: HTMLElement | null): HTMLElement | null {
  if (window.matchMedia("(pointer: coarse)").matches) return null;
  return panel?.querySelector<HTMLElement>("[data-autofocus]") ?? panel?.querySelector<HTMLElement>(FIELDS) ?? null;
}

/** Scrolls a failure into view once, when it appears. Stable, so re-renders don't scroll again. */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

export type DialogProps = {
  open: boolean;
  /** Called for Esc, the backdrop, Cancel and the close button (after "Discard changes?" when dirty). */
  onClose: () => void;
  title: string;
  /** confirm 400, form 480 (default), composer 560, wide 720. */
  width?: keyof typeof WIDTH;
  children: ReactNode;
  /** The primary action's label, verb plus object ("Save event"). With onSubmit it renders the footer button. */
  submitLabel?: string;
  /**
   * The phone sheet header's short form of it, beside Cancel and the title: the verb alone by
   * default ("Create assessment" → "Create"), so the title keeps the middle. Its accessible name
   * stays the full label.
   */
  sheetSubmitLabel?: string;
  /**
   * Runs on the primary button, ⌘↵ and Enter in a field. A returned promise shows the spinner and
   * blocks repeats. If it throws or rejects, the dialog stays open and says so under the content
   * ("Couldn't save event." plus the error's message). Report a field's own error beside it and
   * return normally instead.
   */
  onSubmit?: () => unknown;
  submitDisabled?: boolean;
  /** danger-solid only for confirm-delete. */
  submitVariant?: "primary" | "danger-solid";
  cancelLabel?: string;
  /** Left side of the footer: a "Create more" switch, or Delete. */
  footerStart?: ReactNode;
  /** Unsaved edits: closing asks "Discard changes?" in the footer first. */
  dirty?: boolean;
  className?: string;
};

/**
 * A modal on a native <dialog> with showModal(): focus trap, inert page, top layer (§4.11).
 * It opens on the field marked `data-autofocus`, else the first field (on a touch screen, the
 * panel). Focus returns to the opener on close and the page behind stops scrolling. Below 768px it is a bottom sheet with a grabber
 * and a sticky Cancel, title, Save header; dragging the grabber or that header down dismisses it.
 */
export function Dialog(props: DialogProps) {
  return props.open ? <DialogLayer {...props} /> : null;
}

function DialogLayer({
  onClose,
  title,
  width = "form",
  children,
  submitLabel,
  sheetSubmitLabel = submitLabel?.split(" ")[0],
  onSubmit,
  submitDisabled = false,
  submitVariant = "primary",
  cancelLabel = "Cancel",
  footerStart,
  dirty = false,
  className,
}: DialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const pressedOutside = useRef(false);
  const [discarding, setDiscarding] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ detail?: string } | null>(null);
  const live = useRef(true);

  useScopeLayer("dialog");

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    live.current = true;
    dialog.showModal();
    (initialFocus(panelRef.current) ?? panelRef.current)?.focus({ preventScroll: true });
    return () => {
      live.current = false;
      root.style.overflow = overflow;
      if (dialog.open) dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  // The discard question takes focus; answering "Keep editing" hands it back to the form.
  const wasDiscarding = useRef(false);
  useEffect(() => {
    if (discarding) keepRef.current?.focus();
    else if (wasDiscarding.current) (initialFocus(panelRef.current) ?? panelRef.current)?.focus();
    wasDiscarding.current = discarding;
  }, [discarding]);

  /**
   * Close, Cancel: closes a clean form; a dirty one asks "Discard changes?" first (§4.11). Asked
   * again while the question is up, they leave it up: only Discard throws edits away.
   */
  const requestClose = () => {
    if (!dirty) onClose();
    else if (!discarding) setDiscarding(true);
    else keepRef.current?.focus();
  };
  /** Esc and a backdrop click: the same, except that with the question up they answer Keep editing. */
  const dismiss = () => {
    if (dirty && discarding) setDiscarding(false);
    else requestClose();
  };

  const submit = async () => {
    if (!onSubmit || busy || submitDisabled) return;
    // A field that says it is invalid (a half-typed date, a time out of range) holds the save:
    // focus goes to it, where its own message already says what is wrong.
    const bad = panelRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (bad) {
      bad.focus();
      return;
    }
    setFailure(null);
    try {
      const result = onSubmit();
      if (result instanceof Promise) {
        setBusy(true);
        await result;
      }
      // Still open after a save that returned normally: a field reported its own error ("This
      // can't be empty."). Focus goes to the first one, so its label, invalid state and message are
      // announced; otherwise focus would stay on the button with nothing said (WCAG 3.3.1).
      requestAnimationFrame(() => {
        if (!live.current) return;
        const invalid = panelRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        if (invalid && !invalid.contains(document.activeElement)) invalid.focus();
      });
    } catch (e) {
      if (live.current) setFailure({ detail: e instanceof Error && e.message ? e.message : undefined });
    } finally {
      if (live.current) setBusy(false);
    }
  };
  // Verb plus object, so "Clear history" reads "Couldn't clear history."
  const failed = `Couldn't ${submitLabel ? submitLabel[0].toLowerCase() + submitLabel.slice(1) : "save"}.`;

  useShortcut("dialog", "mod+enter", () => void submit(), {
    label: submitLabel ?? "Submit",
    enabled: Boolean(onSubmit),
    allowInInput: true,
  });

  const primary = onSubmit && submitLabel && (
    <Button type="submit" variant={submitVariant} kbd="mod+enter" loading={busy} disabled={submitDisabled}>
      {submitLabel}
    </Button>
  );
  const Panel = onSubmit ? "form" : "div";
  // A drag down on the sheet's grabber or header closes it the way Cancel does.
  const onSheetDrag = useSheetDrag(panelRef, requestClose);
  // On a sheet the header carries Cancel and Save, so the footer only shows for its own content.
  const footerOnSheet = Boolean(footerStart) || discarding || !primary;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        dismiss();
      }}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      className={cx(
        "fixed inset-0 m-0 size-full max-h-none max-w-none overflow-y-auto overscroll-contain bg-transparent p-0 text-fg outline-none",
        "[--plane-hover:var(--menu-selected)] [--ring-gap:var(--raised)]",
        "backdrop:bg-[var(--scrim)] backdrop:transition-opacity backdrop:duration-200 starting:backdrop:opacity-0",
      )}
    >
      {/* A dialog is its own view with its own primary (law 3), even when opened from a demoted
          region such as a HeaderBar's actions or the Now block while an Inspector is open. */}
      <DemotePrimary when={false}>
        {/* A sheet clears the status bar (the top inset) and, on iOS, rides above the keyboard,
            which overlaps the layout instead of resizing it (--kb, from AppShell). */}
        <div
          className="flex min-h-full items-start justify-center px-4 pt-[12dvh] pb-6 max-md:items-end max-md:px-0 max-md:pt-[max(8px,env(safe-area-inset-top))] max-md:pb-[var(--kb,0px)]"
          onPointerDown={(e) => {
            pressedOutside.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (pressedOutside.current && e.target === e.currentTarget) dismiss();
            pressedOutside.current = false;
          }}
        >
          <Panel
            ref={(el: HTMLElement | null) => {
              panelRef.current = el;
            }}
            tabIndex={-1}
            onPointerDown={onSheetDrag}
            onSubmit={
              onSubmit
                ? (e: FormEvent) => {
                    e.preventDefault();
                    void submit();
                  }
                : undefined
            }
            className={cx(
              "flex max-h-[76dvh] max-w-full flex-col rounded-xl bg-raised shadow-dialog outline-none",
              "transition-[opacity,scale,translate] duration-200 ease-out starting:opacity-0 motion-safe:starting:scale-98",
              "max-md:max-h-[calc(100dvh-max(8px,env(safe-area-inset-top))-var(--kb,0px))] max-md:w-full max-md:rounded-b-none max-md:duration-240 max-md:ease-drawer motion-safe:max-md:starting:translate-y-full",
              // The plane runs edge to edge; its content clears the notch on a phone held sideways.
              "max-md:pr-[env(safe-area-inset-right)] max-md:pl-[env(safe-area-inset-left)]",
              WIDTH[width],
              className,
            )}
          >
            <SheetGrabber className="md:hidden" />

            {/* Desktop header: title and close. A sheet with a primary swaps in Cancel, title, Save. */}
            <header {...SHEET_HANDLE} className={cx("flex h-13 shrink-0 items-center gap-3 pr-3 pl-5 max-md:touch-none", primary && "max-md:hidden")}>
              <h2 id={titleId} className="min-w-0 flex-1 truncate text-heading text-fg">
                {title}
              </h2>
              <IconButton icon={X} label="Close" kbd="escape" onClick={requestClose} />
            </header>
            {primary && (
              // Cancel, title, Save (§3.9): the two buttons keep their own width and the title takes
              // the middle, centred, truncating only when it must. The verb alone keeps Save short;
              // the footer's full label stays its accessible name. The filled primary ends on the 20px
              // field column; the ghost Cancel's label starts at 20px too (4px plus its 16px padding).
              <header
                {...SHEET_HANDLE}
                className="hidden h-14 shrink-0 touch-none grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-2 pr-5 pl-1 max-md:grid"
              >
                <Button variant="ghost" onClick={requestClose} className="justify-self-start">
                  {cancelLabel}
                </Button>
                <p aria-hidden className="min-w-0 truncate text-center text-heading text-fg">
                  {title}
                </p>
                <Button
                  type="submit"
                  variant={submitVariant}
                  loading={busy}
                  disabled={submitDisabled}
                  aria-label={sheetSubmitLabel !== submitLabel ? submitLabel : undefined}
                  className="justify-self-end"
                >
                  {sheetSubmitLabel}
                </Button>
              </header>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto p-5 max-md:pb-[calc(20px+env(safe-area-inset-bottom))]">
              {children}
              {failure && (
                <div ref={reveal} className="mt-3">
                  <ErrorRow message={failed} detail={failure.detail} />
                </div>
              )}
            </div>

            {(primary || footerStart || discarding) && (
              <footer
                className={cx(
                  "flex h-14 shrink-0 items-center gap-2 border-t border-line px-5",
                  !footerOnSheet && "max-md:hidden",
                  "max-md:h-auto max-md:min-h-14 max-md:pb-[env(safe-area-inset-bottom)]",
                )}
              >
                {discarding ? (
                  <>
                    <p role="alert" className="text-ui text-fg">
                      Discard changes?
                    </p>
                    <span className="ml-auto flex gap-2">
                      <Button ref={keepRef} variant="ghost" onClick={() => setDiscarding(false)}>
                        Keep editing
                      </Button>
                      <Button variant="danger" onClick={onClose}>
                        Discard
                      </Button>
                    </span>
                  </>
                ) : (
                  <>
                    {footerStart}
                    {primary && (
                      <span className="ml-auto flex gap-2 max-md:hidden">
                        <Button variant="ghost" onClick={requestClose}>
                          {cancelLabel}
                        </Button>
                        {primary}
                      </span>
                    )}
                  </>
                )}
              </footer>
            )}
          </Panel>
        </div>
      </DemotePrimary>
    </dialog>
  );
}

export type ConfirmDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Names the object: "Clear 142 messages?" */
  title: string;
  /** One line of consequence: "Memories are kept." */
  body?: string;
  /** Verb plus object: "Clear history". */
  confirmLabel: string;
  /** May return a promise; the button spins until it settles. */
  onConfirm: () => unknown;
};

/**
 * Only for irreversible actions with no undo (§4.11). Everything else defers with an Undo toast.
 * If onConfirm rejects, the dialog stays open and says what failed; the button retries.
 */
export function ConfirmDialog({ open, onClose, title, body, confirmLabel, onConfirm }: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      width="confirm"
      submitLabel={confirmLabel}
      submitVariant="danger-solid"
      onSubmit={async () => {
        await onConfirm();
        onClose();
      }}
    >
      {body && <p className="text-ui text-fg-2">{body}</p>}
    </Dialog>
  );
}

