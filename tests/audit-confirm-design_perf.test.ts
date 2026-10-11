import "./setup";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Composer, focusAction } from "../src/components/assistant/Composer";
import { AssistantProvider, AssistantStore, useAssistantKeyKnown } from "../src/components/assistant/store";

// Confirmation pass 4, design and performance: the design audit's first-tab gate failed now and then
// on /ai with no API key. /ai asks the composer to take focus on arrival, and the composer focused
// its field before /api/shell said there was no key. The field then turned into the offline line,
// focus dropped to the body with the browser's Tab starting point still inside the composer, and
// the first Tab went to the line's Settings link instead of "Skip to content". A focus request now
// waits, unclaimed, until the key is known (focusAction, §5.11).

const src = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
/** createElement for a component that takes children, passed as arguments (react/no-children-prop). */
function withChildren<P extends { children?: ReactNode }>(type: ComponentType<P>, props: Omit<P, "children">, ...children: ReactNode[]) {
  return createElement(type as unknown as ComponentType<Omit<P, "children">>, props, ...children);
}
const newStore = () => new AssistantStore({ history: async () => [], afterRun: () => {} });

// ---------- the arrival request waits for the key ----------

test("/ai with no key: the arrival request waits for the shell, then is claimed with no field to focus", () => {
  const store = newStore();
  store.focusComposer(); // AssistantView's effect on a desktop
  const nonce = store.getState().focusNonce;
  const step = (known: boolean, field: boolean) => focusAction({ nonce, known, takeFocus: store.takeFocus, field, moved: false });

  // The first commit: the field is on screen, but the shell hasn't answered, so it may yet become the
  // offline line. Focusing it then is what left the Tab starting point in the composer.
  assert.equal(step(false, true), "wait");
  assert.equal(step(false, true), "wait", "a second run (StrictMode, a re-render) still waits");
  // The shell says no key: the field is gone in the same commit. The request is claimed; nothing is
  // focused, so focus stays on the body at the top of the page and the first Tab reaches the skip link.
  assert.equal(step(true, false), "none");
  // A composer that mounts later (⌘J opens the panel with the offline line) finds nothing to take.
  assert.equal(store.takeFocus(), false);
});

test("/ai with a key: the arrival request focuses the field once the shell answers, and only once", () => {
  const store = newStore();
  store.focusComposer();
  const nonce = store.getState().focusNonce;
  assert.equal(focusAction({ nonce, known: false, takeFocus: store.takeFocus, field: true, moved: false }), "wait");
  assert.equal(focusAction({ nonce, known: true, takeFocus: store.takeFocus, field: true, moved: false }), "focus");
  // The docked Assistant mounting after /ai (or a wider window) doesn't take it again (§3.4).
  assert.equal(focusAction({ nonce, known: true, takeFocus: store.takeFocus, field: true, moved: false }), "none");

  // On a client navigation the shell has already answered: the request is taken at once, as before.
  store.focusComposer();
  const next = store.getState().focusNonce;
  assert.equal(focusAction({ nonce: next, known: true, takeFocus: store.takeFocus, field: true, moved: false }), "focus");
});

test("a request that waited doesn't pull focus from where the person moved it, but is still claimed", () => {
  const store = newStore();
  store.focusComposer();
  const nonce = store.getState().focusNonce;
  assert.equal(focusAction({ nonce, known: false, takeFocus: store.takeFocus, field: true, moved: false }), "wait");
  // A slow /api/shell (a dev server compiling it): the person has tabbed to "Skip to content" meanwhile.
  assert.equal(focusAction({ nonce, known: true, takeFocus: store.takeFocus, field: true, moved: true }), "none");
  assert.equal(store.takeFocus(), false, "claimed, so no composer takes focus later either");
});

test("no request, no claim; a composer without takeFocus (the kit's) focuses on any request once known", () => {
  const store = newStore();
  store.focusComposer();
  let asked = 0;
  const takeFocus = () => (asked++, store.takeFocus());
  assert.equal(focusAction({ nonce: 0, known: true, takeFocus, field: true, moved: false }), "none");
  assert.equal(asked, 0, "a composer that saw no request leaves a pending one alone");
  assert.equal(focusAction({ nonce: 1, known: false, field: true, moved: false }), "wait");
  assert.equal(focusAction({ nonce: 1, known: true, field: true, moved: false }), "focus");
  assert.equal(focusAction({ nonce: 1, known: true, field: false, moved: false }), "none");
});

// ---------- when the key counts as known ----------

test("the key is known once the shell answers, or at once where a provider forces the offline state", () => {
  function Known() {
    return createElement("i", null, String(useAssistantKeyKnown()));
  }
  // Server render (the first paint): the shell hasn't answered.
  assert.equal(renderToStaticMarkup(createElement(Known)), "<i>false</i>");
  // Kit specimens force it either way, and never wait.
  assert.equal(renderToStaticMarkup(withChildren(AssistantProvider, { offline: true }, createElement(Known))), "<i>true</i>");
  assert.equal(renderToStaticMarkup(withChildren(AssistantProvider, { offline: false }, createElement(Known))), "<i>true</i>");
  // The shell's hook counts an answer or a failed request (which keeps the key assumed).
  const shell = src("src/components/shell/useShell.ts");
  const hook = shell.slice(shell.indexOf("export function useAssistantKeyKnown"));
  assert.match(hook, /useData<ShellData>\(SHELL_URL, \{ refreshMs: 30_000 \}\)/, "the same cache entry and poll as useShell");
  assert.match(hook, /return data !== null \|\| error !== null;/);
});

test("the composer still renders its field before the shell answers; with no key, the line has no field", () => {
  const props = { value: "", onChange: () => {}, onSend: () => {}, onStop: () => {}, busy: false };
  // Never flashes the offline line while the shell is loading (useAssistantOffline is false until it says so).
  assert.match(renderToStaticMarkup(createElement(Composer, props)), /<textarea[^>]*aria-label="Message the assistant"/);
  const offline = renderToStaticMarkup(createElement(Composer, { ...props, offline: true }));
  assert.doesNotMatch(offline, /<textarea/);
  assert.match(offline, /The assistant isn(?:'|&#x27;)t connected\. Add your API key in <a[^>]*href="\/settings"/);
});

test("wiring: the focus effect re-runs when the key becomes known and remembers where focus was while it waited", () => {
  const composer = src("src/components/assistant/Composer.tsx");
  assert.match(composer, /const known = forced !== undefined \|\| keyKnown;/, "a forced offline prop needs no shell");
  const effect = composer.slice(composer.indexOf("const action = focusAction({"), composer.indexOf("if (offline) {"));
  assert.match(effect, /known,\s+takeFocus,\s+field: Boolean\(el\),/);
  assert.match(effect, /moved: waited !== undefined && document\.activeElement !== waited,/);
  assert.match(effect, /waitedFrom\.current = action === "wait" \? document\.activeElement : undefined;/);
  assert.match(effect, /if \(action !== "focus" \|\| !el\) return;\s+el\.focus\(\);/);
  assert.match(effect, /\}, \[focusNonce, takeFocus, known\]\);/);
  // /ai and /welcome still ask on a desktop arrival; the wait lives in the one composer both render.
  assert.match(src("src/app/ai/_components/AssistantView.tsx"), /if \(!isPhoneLayout\(\)\) store\.focusComposer\(\);/);
  assert.match(src("src/app/welcome/_components/WelcomeView.tsx"), /store\.focusComposer\(\)/);
  // The audit's gate is unchanged, and the rule is written down.
  assert.match(src("scripts/design-audit.mjs"), /out\["first-tab"\] = result\(after\.skipLink \? \[\] :/);
  assert.match(src("docs/DESIGN.md"), /waits, unclaimed, until `\/api\/shell` has said whether there is a key \(`useAssistantKeyKnown`, `focusAction`\)/);
});
