"use client";

import { useId, useSyncExternalStore } from "react";
import { setSingleKeyShortcuts, useShortcutList, useSingleKeyShortcuts, type ShortcutEntry } from "@/lib/keys";
import { Dialog } from "@/components/ui/Dialog";
import { Kbd } from "@/components/ui/Kbd";
import { Switch } from "@/components/ui/Switch";
import { cx } from "@/components/ui/utils";

/*
 * The ? sheet (docs/DESIGN.md §3.10). Built from the shortcut registry, so it lists exactly what
 * is bound right now: the app's keys, the G chords, and whatever the page, list or panel adds.
 */

let open = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function openShortcutSheet() {
  open = true;
  emit();
}

function closeShortcutSheet() {
  open = false;
  emit();
}

const ORDER = ["General", "Go to", "This page", "Lists", "Panel"];

function groupEntries(list: readonly ShortcutEntry[]) {
  const groups = new Map<string, ShortcutEntry[]>();
  for (const e of list) {
    if (e.scope === "dialog") continue;
    groups.set(e.group, [...(groups.get(e.group) ?? []), e]);
  }
  const rank = (g: string) => (ORDER.includes(g) ? ORDER.indexOf(g) : ORDER.length);
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
}

/**
 * The "Single-key shortcuts" switch (WCAG 2.1.4), for Settings › Your day and the foot of this
 * sheet: off, letters and chords such as C, F, X and G T stop firing, and their caps go away; ⌘
 * and Ctrl combos keep working. Saved on this device.
 */
export function SingleKeyShortcutsSetting({ className }: { className?: string }) {
  const on = useSingleKeyShortcuts();
  const labelId = useId();
  const hintId = useId();
  return (
    <div className={cx("flex items-start gap-3", className)}>
      <div className="min-w-0 flex-1">
        <p id={labelId} className="text-ui font-medium text-fg">
          Single-key shortcuts
        </p>
        <p id={hintId} className="mt-0.5 text-meta text-fg-3">
          Letters such as C, F and X act on their own. Turn this off if you use speech input or press keys by accident.
        </p>
      </div>
      <Switch checked={on} onChange={setSingleKeyShortcuts} aria-labelledby={labelId} aria-describedby={hintId} className="mt-0.5" />
    </div>
  );
}

/** Mounted once by AppShell; ? opens it. */
export function ShortcutSheet() {
  const isOpen = useSyncExternalStore(subscribe, () => open, () => false);
  const list = useShortcutList();
  return (
    <Dialog open={isOpen} onClose={closeShortcutSheet} title="Keyboard shortcuts" width="composer">
      <div className="flex flex-col gap-5">
        {groupEntries(list).map(([group, entries]) => (
          <section key={group}>
            <h3 className="mb-1 flex h-6 items-center text-meta font-medium text-fg-3">{group}</h3>
            <ul className={group === "Go to" ? "grid grid-cols-2 gap-x-8 max-md:grid-cols-1" : "flex flex-col"}>
              {entries.map((e) => (
                <li key={`${e.scope}:${e.label}:${e.combos.join(",")}`} className="flex min-h-8 items-center gap-3">
                  <span className="min-w-0 flex-1 text-ui text-fg-2">{e.label}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    {e.combos.map((c, i) => (
                      <span key={c} className="flex items-center gap-2">
                        {i > 0 && <span className="text-caption text-fg-3">or</span>}
                        <Kbd combo={c} />
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <SingleKeyShortcutsSetting className="border-t border-line pt-4" />
      </div>
    </Dialog>
  );
}
