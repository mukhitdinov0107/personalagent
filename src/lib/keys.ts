import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";

/*
 * Keyboard shortcuts (docs/DESIGN.md §3.10): one registry and a scope stack.
 *
 * Combos are written "c", "?", "mod+k", "mod+shift+enter", "left", or as chords with
 * space-separated steps ("g t"). `mod` is Command on a Mac and Ctrl elsewhere.
 *
 * - When several bindings match, the highest scope wins, then the most recently mounted.
 *   A handler that returns `false` passes the key on to the next match.
 * - A scope layer (useScopeLayer) silences every scope below it: an open dialog stops page
 *   and list keys from firing behind it.
 * - Nothing fires while typing in a text field unless the binding sets allowInInput, modified
 *   combos included: ⌘⌫ in a field deletes a word, not the focused task. Nothing fires while
 *   composing with an IME, and Enter or Space on a focused button or link stays with that control.
 * - Single-key shortcuts (a letter, digit or symbol with no ⌘, Ctrl or ⌥, and chords such as "g t")
 *   can be turned off (WCAG 2.1.4): Settings › General and the ? sheet hold the switch. Named keys
 *   (arrows, Esc, Enter) and modified combos keep working.
 */

export type Scope = "global" | "page" | "list" | "inspector" | "dialog";

export type ShortcutMeta = {
  /** What it does, in sentence case ("New task"). Listed in the shortcut sheet and the palette. */
  label: string;
  /** Heading in the shortcut sheet. Defaults to the scope's heading. */
  group?: string;
  /** A disabled shortcut neither fires nor lists. Defaults to true. */
  enabled?: boolean;
  /**
   * Also fire while focus is in a text field. Off by default for every combo, modified or not, so
   * text-editing keys (⌘⌫, ⌥⌫, ⌘A, ⌘Z) stay with the field. Set it for keys that make sense
   * from anywhere: ⌘K, ⌘J, ⌘↵ submit, ⌘⇧↵ complete focus.
   */
  allowInInput?: boolean;
  /** Also fire on key auto-repeat, for movement keys. */
  repeat?: boolean;
};

/** Return `false` to decline the key so a lower match can take it. */
export type ShortcutHandler = (e: KeyboardEvent) => void | boolean;

export type ShortcutEntry = { scope: Scope; group: string; label: string; combos: readonly string[] };

const RANK: Record<Scope, number> = { global: 0, page: 1, list: 2, inspector: 3, dialog: 4 };
const GROUP: Record<Scope, string> = { global: "General", page: "This page", list: "Lists", inspector: "Panel", dialog: "Dialog" };
const CHORD_MS = 1500;

// ---------- Combos ----------

type Stroke = { key: string; mod: boolean; meta: boolean; ctrl: boolean; alt: boolean; shift: boolean };
type Modifier = "mod" | "meta" | "ctrl" | "alt" | "shift";

const MODIFIERS: Record<string, Modifier> = {
  mod: "mod", cmd: "meta", meta: "meta", ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", shift: "shift",
};
const ALIASES: Record<string, string> = {
  esc: "escape", return: "enter", del: "delete", space: " ",
  up: "arrowup", down: "arrowdown", left: "arrowleft", right: "arrowright",
};
/** Named keys, lowercased, to their KeyboardEvent.key names. */
const NAMED: Record<string, string> = {
  enter: "Enter", escape: "Escape", backspace: "Backspace", delete: "Delete", tab: "Tab", " ": "Space",
  arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft", arrowright: "ArrowRight",
  home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown",
};

function parseCombo(combo: string): Stroke[] {
  return combo.trim().split(/\s+/).map((step) => {
    const parts = step.toLowerCase().split(/\+(?!$)/);
    const name = parts.pop()!;
    const key = ALIASES[name] ?? name;
    if (key.length !== 1 && !(key in NAMED)) throw new Error(`Unknown key "${name}" in shortcut "${combo}"`);
    const stroke: Stroke = { key, mod: false, meta: false, ctrl: false, alt: false, shift: false };
    for (const part of parts) {
      if (!(part in MODIFIERS)) throw new Error(`Unknown modifier "${part}" in shortcut "${combo}"`);
      stroke[MODIFIERS[part]] = true;
    }
    return stroke;
  });
}

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

const CODE_KEYS: Record<string, string> = {
  Period: ".", Comma: ",", Slash: "/", Backslash: "\\", BracketLeft: "[", BracketRight: "]",
  Semicolon: ";", Quote: "'", Minus: "-", Equal: "=", Backquote: "`",
};

/** The key a physical key produces on a US layout, so shortcuts survive Cyrillic and other layouts. */
function codeKey(code: string): string | undefined {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return CODE_KEYS[code];
}

function matches(s: Stroke, e: KeyLike, mac: boolean): boolean {
  if (e.metaKey !== (s.meta || (s.mod && mac)) || e.ctrlKey !== (s.ctrl || (s.mod && !mac)) || e.altKey !== s.alt) return false;
  // A typed symbol carries its own shift ("?" is Shift+/); letters and named keys need an exact shift.
  if (e.key.toLowerCase() === s.key) return e.shiftKey === s.shift || (s.key.length === 1 && !/[a-z]/.test(s.key));
  return codeKey(e.code) === s.key && e.shiftKey === s.shift;
}

// ---------- Platform and display ----------

let mac: boolean | undefined;

/** Command on Apple platforms, Ctrl elsewhere. Without a navigator (server) it assumes a Mac. */
export function isMac(): boolean {
  if (typeof navigator === "undefined") return true;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return (mac ??= /mac|iphone|ipad|ipod/i.test(nav.userAgentData?.platform || nav.platform || nav.userAgent));
}

const subscribeNever = () => () => {};

/** isMac() that hydrates cleanly: the server and first client render assume a Mac. */
export function useIsMac(): boolean {
  return useSyncExternalStore(subscribeNever, isMac, () => true);
}

/**
 * Key caps per chord step as KeyboardEvent.key names, with `mod` resolved for the platform:
 * "mod+shift+enter" is [["Meta", "Shift", "Enter"]] on a Mac and [["Control", "Shift", "Enter"]]
 * elsewhere; "g t" is [["G"], ["T"]]. Kbd turns the names into caps.
 */
export function comboCaps(combo: string, onMac = isMac()): string[][] {
  return parseCombo(combo).map((s) => [
    ...(s.meta || (s.mod && onMac) ? ["Meta"] : []),
    ...(s.ctrl || (s.mod && !onMac) ? ["Control"] : []),
    ...(s.alt ? ["Alt"] : []),
    ...(s.shift ? ["Shift"] : []),
    NAMED[s.key] ?? s.key.toUpperCase(),
  ]);
}

/** The aria-keyshortcuts value ("Meta+K"). Chords have no ARIA form, so they are left out. */
export function ariaKeyShortcuts(combo: string | readonly string[], onMac = isMac()): string | undefined {
  const values = (typeof combo === "string" ? [combo] : combo)
    .map((c) => comboCaps(c, onMac))
    .filter((steps) => steps.length === 1)
    .map(([caps]) => caps.join("+"));
  return values.length ? values.join(" ") : undefined;
}

// ---------- Single-key shortcuts (WCAG 2.1.4) ----------

const SINGLE_KEY = "pos:keys:single";
const singleListeners = new Set<() => void>();
/** The choice when storage is blocked; it holds for this page. */
let singleOverride: boolean | null = null;

/** True unless they turned single-key shortcuts off on this device. */
export function singleKeyShortcutsOn(): boolean {
  try {
    return localStorage.getItem(SINGLE_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Turns single-key shortcuts on or off on this device (localStorage), for every open tab. */
export function setSingleKeyShortcuts(on: boolean): void {
  try {
    if (on) localStorage.removeItem(SINGLE_KEY);
    else localStorage.setItem(SINGLE_KEY, "off");
  } catch {
    // Storage blocked: the choice holds for this page.
    singleOverride = on;
  }
  pending = null;
  singleListeners.forEach((l) => l());
  changed();
}

const singleOn = () => singleOverride ?? singleKeyShortcutsOn();

function subscribeSingle(l: () => void) {
  singleListeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === SINGLE_KEY) {
      l();
      changed();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    singleListeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

/** The setting, live. The server and first client render assume on. */
export function useSingleKeyShortcuts(): boolean {
  return useSyncExternalStore(subscribeSingle, singleOn, () => true);
}

/** A stroke with no ⌘, Ctrl or ⌥ on a printable key: what the setting turns off. Shift alone ("?") counts. */
const isSingleKey = (s: Stroke) => !s.mod && !s.meta && !s.ctrl && !s.alt && s.key.length === 1 && s.key !== " ";

/** True when `combo` is a single-key shortcut ("c", "?", "g t"), which the setting can turn off. */
export function isSingleKeyCombo(combo: string): boolean {
  return isSingleKey(parseCombo(combo)[0]);
}

/**
 * `combo` while it works, else undefined: with single-key shortcuts off, a button's "F" cap and its
 * aria-keyshortcuts go away with the key itself.
 */
export function useLiveCombo(combo: string | undefined): string | undefined {
  const single = useSingleKeyShortcuts();
  return combo && (single || !isSingleKeyCombo(combo)) ? combo : undefined;
}

// ---------- Registry ----------

type Binding = {
  scope: Scope;
  combos: readonly string[];
  sequences: Stroke[][];
  handler: ShortcutHandler;
  label: string;
  group: string;
  allowInInput: boolean;
  repeat: boolean;
  order: number;
};

const bindings = new Set<Binding>();
const layers = new Set<{ scope: Scope }>();
const listeners = new Set<() => void>();
let entries: readonly ShortcutEntry[] = [];
let registered = 0;
let pending: { steps: KeyLike[]; at: number } | null = null;
let listening = false;

function changed() {
  const seen = new Set<string>();
  const single = typeof window === "undefined" || singleOn();
  entries = [...bindings]
    .sort((a, b) => RANK[a.scope] - RANK[b.scope] || a.order - b.order)
    .flatMap(({ scope, group, label, combos: all }) => {
      // With single-key shortcuts off, the sheet and the palette list only what still works.
      const combos = single ? all : all.filter((c) => !isSingleKeyCombo(c));
      if (!combos.length) return [];
      const id = [scope, label, ...combos].join("\n");
      if (seen.has(id)) return [];
      seen.add(id);
      return [{ scope, group, label, combos }];
    });
  for (const l of listeners) l();
}

/** Register a shortcut outside React. Returns the unregister function. */
export function registerShortcut(
  scope: Scope,
  combo: string | readonly string[],
  handler: ShortcutHandler,
  meta: ShortcutMeta,
): () => void {
  if (meta.enabled === false) return () => {};
  const combos = typeof combo === "string" ? [combo] : [...combo];
  const binding: Binding = {
    scope,
    combos,
    sequences: combos.map(parseCombo),
    handler,
    label: meta.label,
    group: meta.group ?? GROUP[scope],
    allowInInput: meta.allowInInput ?? false,
    repeat: meta.repeat ?? false,
    order: ++registered,
  };
  bindings.add(binding);
  if (!listening && typeof window !== "undefined") {
    window.addEventListener("keydown", onKeyDown);
    listening = true;
  }
  changed();
  return () => {
    bindings.delete(binding);
    changed();
  };
}

/** Silence every scope below `scope` until the returned function runs. */
export function pushScopeLayer(scope: Scope): () => void {
  const layer = { scope };
  layers.add(layer);
  pending = null;
  return () => {
    layers.delete(layer);
  };
}

// ---------- Dispatch ----------

const ACTIVATES = "a[href], button, summary, [role=button], [role=link], [role=menuitem]";
/** Inputs that take typing; a focused checkbox, radio or range still lets shortcuts through. */
const NOT_TEXT = /^(?:checkbox|radio|range|color|file|button|submit|reset|image|hidden)$/;

/** True when keys typed at `el` edit text: a text input, textarea, select or contenteditable. */
function isTextField(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.isContentEditable || el.matches("textarea, select")) return true;
  return el.matches("input") && !NOT_TEXT.test((el as HTMLInputElement).type ?? "");
}
const MODIFIER_KEYS = new Set(["Shift", "Meta", "Control", "Alt", "AltGraph", "CapsLock", "Fn", "FnLock", "Hyper", "Super"]);

/** Bindings whose sequence matches `steps` exactly (best first), and whether any sequence continues past them. */
function resolve(live: Binding[], steps: KeyLike[], onMac: boolean) {
  const exact: Binding[] = [];
  let prefix = false;
  for (const b of live) {
    let hit = false;
    for (const seq of b.sequences) {
      if (seq.length < steps.length || !steps.every((step, i) => matches(seq[i], step, onMac))) continue;
      if (seq.length === steps.length) hit = true;
      else prefix = true;
    }
    if (hit) exact.push(b);
  }
  exact.sort((a, b) => RANK[b.scope] - RANK[a.scope] || b.order - a.order);
  return { exact, prefix };
}

function run(found: Binding[], e: KeyboardEvent): boolean {
  for (const b of found) {
    if (b.handler(e) !== false) {
      e.preventDefault();
      return true;
    }
  }
  return false;
}

function onKeyDown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !e.key || MODIFIER_KEYS.has(e.key)) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  const bare = !(e.metaKey || e.ctrlKey || e.altKey);
  if (bare && (e.key === "Enter" || e.key === " ") && target?.matches(ACTIVATES)) return;

  const typing = isTextField(target);
  const floor = Math.max(0, ...[...layers].map((l) => RANK[l.scope]));
  const single = singleOn();
  const live = [...bindings]
    .filter((b) => RANK[b.scope] >= floor && (!typing || b.allowInInput))
    .map((b) => (single ? b : { ...b, sequences: b.sequences.filter((seq) => !isSingleKey(seq[0])) }))
    .filter((b) => b.sequences.length > 0);
  const onMac = isMac();
  const step: KeyLike = { key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey };

  // Held keys only repeat movement, and never advance or break a chord.
  if (e.repeat) {
    run(resolve(live.filter((b) => b.repeat), [step], onMac).exact, e);
    return;
  }

  const now = Date.now();
  const history = pending && now - pending.at < CHORD_MS ? pending.steps : [];
  pending = null;
  let steps = [...history, step];
  let found = resolve(live, steps, onMac);
  if (history.length && !found.exact.length && !found.prefix) {
    // The chord went nowhere; read this key on its own.
    steps = [step];
    found = resolve(live, steps, onMac);
  }
  if (run(found.exact, e)) return;
  if (found.prefix) {
    pending = { steps, at: now };
    e.preventDefault();
  }
}

// ---------- Hooks ----------

/** Bind `combo` in `scope` while the component is mounted. The handler may change on every render. */
export function useShortcut(
  scope: Scope,
  combo: string | readonly string[],
  handler: ShortcutHandler,
  meta: ShortcutMeta,
): void {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  const combos = typeof combo === "string" ? combo : combo.join("\n");
  const { label, group, enabled, allowInInput, repeat } = meta;
  useEffect(
    () => registerShortcut(scope, combos.split("\n"), (e) => latest.current(e), { label, group, enabled, allowInInput, repeat }),
    [scope, combos, label, group, enabled, allowInInput, repeat],
  );
}

/** Push `scope` onto the stack while active. Dialogs, the palette and sheets push "dialog". */
export function useScopeLayer(scope: Scope, active = true): void {
  useEffect(() => (active ? pushScopeLayer(scope) : undefined), [scope, active]);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const NONE: readonly ShortcutEntry[] = [];

/** Every enabled shortcut, lowest scope first, for the shortcut sheet and the palette. */
export function useShortcutList(): readonly ShortcutEntry[] {
  return useSyncExternalStore(subscribe, () => entries, () => NONE);
}


// ---------- The page's own keys, from elsewhere ----------

/** The page's own binding for `combo`: the most recently mounted page-scope one. */
function pageBinding(combo: string): Binding | null {
  let found: Binding | null = null;
  for (const b of bindings) if (b.scope === "page" && b.combos.includes(combo) && (!found || b.order > found.order)) found = b;
  return found;
}

/**
 * The label of the mounted page's binding for `combo` ("New project" for N on Projects), or null.
 * Unlike useShortcutList it ignores the single-key setting: the phone top bar's + runs the page's
 * N whether or not the letter itself fires (§3.9, §3.10).
 */
export function usePageShortcutLabel(combo: string): string | null {
  return useSyncExternalStore(subscribe, () => pageBinding(combo)?.label ?? null, () => null);
}

/** Runs the mounted page's binding for `combo` as if it were pressed. False when the page has none. */
export function runPageShortcut(combo: string): boolean {
  const b = pageBinding(combo);
  if (!b) return false;
  return b.handler(new KeyboardEvent("keydown", { key: combo })) !== false;
}
