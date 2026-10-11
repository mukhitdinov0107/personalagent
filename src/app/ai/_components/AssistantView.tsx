"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ChevronDown, Ellipsis, Info, Settings, Trash } from "lucide-react";
import { AssistantComposer, useComposerHeight } from "@/components/assistant/Composer";
import { Starters } from "@/components/assistant/Starters";
import { useAssistantOffline, useAssistantStore, useAssistantThread, type Run } from "@/components/assistant/store";
import { Thread } from "@/components/assistant/Thread";
import { usePageCommands } from "@/components/shell/CommandPalette";
import { openPanel } from "@/components/shell/Inspector";
import { ASSISTANT_SETTINGS_HREF } from "@/components/shell/nav";
import { useShell } from "@/components/shell/useShell";
import { Button, IconButton, buttonClass } from "@/components/ui/Button";
import { ConfirmDialog, Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/glyphs";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { HeaderBar } from "@/components/ui/PageHeader";
import { Popover } from "@/components/ui/Popover";
import { toast } from "@/components/ui/Toast";
import { cx, raisedPlane, shownElement } from "@/components/ui/utils";
import { useData } from "@/lib/client";
import { modelLabel, pluralize } from "@/lib/format";
import type { PendingAction } from "@/lib/types";
import { isPhoneLayout, usePhone } from "@/lib/usePhone";
import { ApprovalTray } from "./ApprovalTray";

/**
 * The pending list the Inbox panel reads too, so a change approved or kept in either place leaves
 * both at once.
 */
const APPROVALS_URL = "/api/notifications?approvals=1";
/** Further than this from the bottom, the thread offers a way back to the latest turn. */
const AWAY_PX = 240;

/** Stored messages a run stands for: the person's turn (or the scheduler's) and the reply. */
function messageCount(runs: readonly Run[]): number {
  let n = 0;
  for (const r of runs) {
    if (r.message) n++;
    if (r.answer.trim() || r.receipts.length || r.error) n++;
  }
  return n;
}

/** The page's scroll region (the shell's pane body): whether it has left the bottom. */
function useScroller(root: RefObject<HTMLElement | null>) {
  const [away, setAway] = useState(false);
  const scroller = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const el = root.current?.closest<HTMLElement>(".scroll-region") ?? null;
    scroller.current = el;
    if (!el) return;
    const measure = () => setAway(el.scrollHeight - el.scrollTop - el.clientHeight > AWAY_PX);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, [root]);

  const toBottom = useCallback(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  return { away, toBottom };
}

/**
 * Phones only (§5.11). While the on-screen keyboard covers the bottom of the pane (the visual
 * viewport ends above the scroll region's bottom), the page sets --kb-lift to that overlap: the
 * dock sticks that far up and the thread is padded by as much, so the chips and Send stay above
 * the keyboard. The thread scrolls by the same amount, so the turn that was just above the
 * composer stays just above it. Pinch zoom also shrinks the visual viewport, so a zoomed page is
 * left alone.
 */
function usePhoneDock(root: RefObject<HTMLElement | null>, phone: boolean) {
  useEffect(() => {
    const page = root.current;
    if (!phone || !page) return;
    const vv = window.visualViewport;
    const region = page.closest<HTMLElement>(".scroll-region");
    let frame = 0;
    let lift = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!vv || !region) return;
        const covered = vv.scale > 1.01 ? 0 : region.getBoundingClientRect().bottom - (vv.offsetTop + vv.height);
        const next = Math.max(0, Math.round(covered));
        const delta = next - lift;
        if (!delta) return;
        lift = next;
        const apply = () => page.style.setProperty("--kb-lift", `${next}px`);
        // Growing: pad first so there is room to scroll into. Shrinking: scroll back first, so the
        // shorter page doesn't clamp the scroll before it moves.
        if (delta > 0) {
          apply();
          region.scrollTop += delta;
        } else {
          region.scrollTop += delta;
          apply();
        }
      });
    };
    measure();
    vv?.addEventListener("resize", measure);
    vv?.addEventListener("scroll", measure);
    return () => {
      cancelAnimationFrame(frame);
      vv?.removeEventListener("resize", measure);
      vv?.removeEventListener("scroll", measure);
      page.style.removeProperty("--kb-lift");
    };
  }, [root, phone]);
}

const CONTEXT_TITLE = "What the assistant reads";

function ContextText() {
  return (
    <>
      <p className="text-ui text-fg-2">
        Your tasks, goals, projects, courses, calendar, recent activity and memory, each time you ask. It also knows
        which page you asked from.
      </p>
      <p className="mt-2 text-ui text-fg-2">
        Changes it makes are listed under each reply. Deleting, archiving and other high-impact changes wait for your
        approval.
      </p>
    </>
  );
}

/** What the assistant reads, in place of the old subtitle (§3.3: explanations live in popovers). */
function ContextPopover({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      label={CONTEXT_TITLE}
      width={320}
      placement="bottom-end"
      trigger={
        <button type="button" data-touch="" className={buttonClass({ variant: "ghost", size: "sm" })}>
          Context
          <Icon icon={ChevronDown} size={12} />
        </button>
      }
    >
      <p className="mb-1 text-ui font-medium text-fg">{CONTEXT_TITLE}</p>
      <ContextText />
      <Link
        href="/memory"
        onClick={() => onOpenChange(false)}
        data-touch=""
        className={buttonClass({ variant: "ghost", size: "sm", className: "mt-2 -ml-2.5" })}
      >
        Open Memory
      </Link>
    </Popover>
  );
}

/**
 * `/ai` (§5.11): the full view of the thread the Inspector panel shows. The header names the
 * model; approvals wait in a tray whose summary line sticks; the thread runs in the pane's one
 * scroll region, bottom-anchored, with the composer docked under it. Header, tray, thread and
 * composer share the 720px Document column, so the title starts on the same edge as on Memory and
 * Settings. On a phone the header bar collapses and its actions move to the top bar's ⋯ (§3.9).
 */
export function AssistantView() {
  const thread = useAssistantThread();
  const offline = useAssistantOffline();
  const shell = useShell();
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const { away, toBottom } = useScroller(root);

  const { data: approvalData } = useData<PendingAction[]>(APPROVALS_URL);
  const [resolved, setResolved] = useState<number[]>([]);
  const [trayHidden, setTrayHidden] = useState(false);
  const [highlight, setHighlight] = useState<number | null>(null);
  const approvals = (approvalData ?? []).filter((a) => a.status === "pending" && !resolved.includes(a.id));

  const [confirming, setConfirming] = useState(false);
  const [context, setContext] = useState(false);
  const phone = usePhone();
  useComposerHeight(dock);
  usePhoneDock(root, phone);
  const count = messageCount(thread.runs);
  const clearTitle = thread.truncated ? "Clear the whole conversation?" : `Clear ${pluralize(count, "message")}?`;

  // On a desktop the composer takes focus on arrival (keeping any draft an ask placed there); a
  // phone keeps its keyboard down until the person taps in.
  const store = useAssistantStore();
  useEffect(() => {
    if (!isPhoneLayout()) store.focusComposer();
  }, [store]);

  // The header's actions, also in ⌘K; on a phone the header bar collapses and they live in the top
  // bar's ⋯ instead (§3.9), so the thread starts right under it. (Memory is already a Go to row.)
  usePageCommands([
    { id: "assistant:context", group: "Suggested", label: CONTEXT_TITLE, icon: Info, run: () => setContext(true) },
    { id: "assistant:settings", group: "Suggested", label: "Assistant settings", icon: Settings, run: () => router.push(ASSISTANT_SETTINGS_HREF) },
    { id: "assistant:clear", group: "Suggested", label: "Clear history…", icon: Trash, destructive: true, disabled: !count, run: () => setConfirming(true) },
  ]);

  /** Review on a pending receipt: the tray row on desktop, the Inbox sheet on a phone. */
  const review = (pendingId: number) => {
    if (isPhoneLayout() || !approvals.some((a) => a.id === pendingId)) {
      openPanel("inbox");
      return;
    }
    setTrayHidden(false);
    setHighlight(pendingId);
    window.setTimeout(() => setHighlight((h) => (h === pendingId ? null : h)), 1500);
    requestAnimationFrame(() => {
      // The tray's row, never the Inbox panel's copy of it or a hidden route's (§3.1).
      const row = shownElement(`#content [data-approval="${pendingId}"] [role="group"]`);
      row?.scrollIntoView({ block: "nearest" });
      row?.focus({ preventScroll: true });
    });
  };

  return (
    // flex-1 fills the shell's pane column, so the composer sits at the bottom of a short thread.
    // --kb-lift (phones, usePhoneDock) pads the end by as much as the dock is lifted over the keyboard.
    <div ref={root} className="flex flex-1 flex-col pb-(--kb-lift) [--kb-lift:0px]">
      <HeaderBar
        title="Assistant"
        width="document"
        // The model is quiet chrome beside the title, not a second title (Readout values pair with a label).
        readouts={shell && !offline ? <span className="truncate text-ui text-fg-3">{modelLabel(shell.model)}</span> : undefined}
        // On a phone the bar collapses at first paint (CSS, no hydration step); the top bar's ⋯ holds these.
        phoneActions={false}
        actions={
          <>
            {/* On a phone, Context opens as a sheet instead (below). */}
            {!phone && <ContextPopover open={context} onOpenChange={setContext} />}
            <Menu label="Assistant actions" placement="bottom-end" trigger={<IconButton icon={Ellipsis} label="More actions" />}>
              <MenuItem icon={Settings} onSelect={() => router.push(ASSISTANT_SETTINGS_HREF)}>
                Assistant settings
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={Trash} destructive disabled={!count} onSelect={() => setConfirming(true)}>
                Clear history…
              </MenuItem>
            </Menu>
          </>
        }
      />

      <div className="flex-1 px-8 pt-6 pb-6 max-lg:px-6 max-md:px-4 max-md:pt-4">
        <div className="mx-auto w-full max-w-180">
          <ApprovalTray
            approvals={approvals}
            hidden={trayHidden}
            highlight={highlight}
            onToggle={() => setTrayHidden((h) => !h)}
            onResolved={(id) => setResolved((ids) => [...ids, id])}
          />
          <Thread variant="page" onReview={review} empty={<Starters variant="page" />} />
        </div>
      </div>

      <div ref={dock} className="sticky bottom-(--kb-lift) z-5 bg-surface px-8 pt-2 pb-4 max-lg:px-6 max-md:px-4 max-md:pb-3">
        <div className="relative mx-auto w-full max-w-180">
          {away && thread.runs.length > 0 && (
            <span className={cx("absolute bottom-full left-1/2 mb-3 -translate-x-1/2 rounded-md shadow-pop", raisedPlane)}>
              <Button variant="ghost" size="sm" icon={ArrowDown} onClick={toBottom}>
                Latest
              </Button>
            </span>
          )}
          <AssistantComposer />
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={clearTitle}
        body="Memories are kept."
        confirmLabel="Clear history"
        onConfirm={async () => {
          await thread.clear();
          toast("History cleared");
        }}
      />
      {phone && (
        <Dialog
          open={context}
          onClose={() => setContext(false)}
          // The desktop trigger's word: the sheet's title row only has room for a short one beside its buttons.
          title="Context"
          width="confirm"
          cancelLabel="Close"
          submitLabel="Open Memory"
          onSubmit={() => {
            setContext(false);
            router.push("/memory");
          }}
        >
          <ContextText />
        </Dialog>
      )}
    </div>
  );
}

