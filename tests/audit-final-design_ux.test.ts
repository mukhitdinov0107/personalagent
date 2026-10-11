import "./setup";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryInspector } from "../src/app/memory/_components/MemoryPanel";
import { ProfileSection } from "../src/app/settings/_components/SettingsPage";
import { CoursesTable } from "../src/app/university/_components/CoursesTable";
import { TaskList, TaskRow } from "../src/components/task/TaskRow";
import { DEFAULT_PROFILE } from "../src/lib/profile";
import type { Assessment, Course, Memory, ScoredTask } from "../src/lib/types";

// Final re-verification (audit Oct 10), area design_ux: memories and About you read in the second
// person wherever they are shown, editable fields included (design_ux-7); the rendered audit's
// WCAG text-contrast pass (design_ux-13); course coverage never cut short at 1440; and the phone
// row's ⋯ announcing the dialog it opens.

const src = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
/** createElement for a component that takes children, passed as arguments (react/no-children-prop). */
function withChildren<P extends { children?: ReactNode }>(type: ComponentType<P>, props: Omit<P, "children">, ...children: ReactNode[]) {
  return createElement(type as unknown as ComponentType<Omit<P, "children">>, props, ...children);
}
const textareaValue = (html: string, label: RegExp) => {
  const m = new RegExp(`<textarea[^>]*${label.source}[^>]*>([^<]*)</textarea>`).exec(html);
  return m ? m[1].replace(/&#x27;/g, "'").replace(/&amp;/g, "&") : null;
};

// ---------- design_ux-7: the second person in editable fields too ----------

const memory = (over: Partial<Memory>): Memory => ({
  id: 4, type: "preference", content: "", importance: 0.7, source: "ai", project_id: null, course_id: null,
  created_at: "2026-10-01 10:00:00", last_confirmed: "2026-10-01 10:00:00", ...over,
});

test("memory Inspector: a row stored as 'User prefers…' opens as 'You prefer…', as the list shows it", () => {
  const open = (content: string) =>
    textareaValue(
      renderToStaticMarkup(createElement(MemoryInspector, { m: memory({ content }), always: false, about: null, courses: [], projects: [] })),
      /aria-label="Memory"/,
    );
  assert.equal(open("User prefers 45–90 min focus sessions."), "You prefer 45–90 min focus sessions.");
  assert.equal(open("User tends to postpone startup validation work."), "You tend to postpone startup validation work.");
  // Only what it reads with confidence: "User interviews…" is about users, and stays as written.
  assert.equal(open("User interviews for ZamonPrep showed a format mismatch."), "User interviews for ZamonPrep showed a format mismatch.");
  assert.equal(open("You decided to ship the demo first."), "You decided to ship the demo first.");
  // It saves only an edit: the field compares the draft with what it shows, never the stored words.
  assert.match(src("src/app/memory/_components/MemoryPanel.tsx"), /<ContentText key=\{`\$\{m\.id\}-\$\{m\.content\}`\} value=\{memoryText\(m\)\}/);
  assert.match(src("src/app/memory/_components/MemoryPanel.tsx"), /draft\.trim\(\) !== value\) onSave/);
});

test("Settings › About you and Setup's Profile line read in the second person; only an edit saves", () => {
  const about = (text: string) =>
    textareaValue(renderToStaticMarkup(createElement(ProfileSection, { profile: { ...DEFAULT_PROFILE, about: text } })), /id="[^"]*"/);
  assert.equal(about("User is a 2nd-year CS student at UofT. User works part-time."), "You are a 2nd-year CS student at UofT. You work part-time.");
  assert.equal(about("I study CS at UofT."), "I study CS at UofT.");
  assert.equal(about(""), "");
  const settings = src("src/app/settings/_components/SettingsPage.tsx");
  assert.match(settings, /const aboutShown = secondPerson\(profile\.about\)/);
  assert.match(settings, /aboutDraft !== null && aboutDraft !== aboutShown\) void about\.run/);
  assert.match(src("src/app/welcome/_components/WelcomeView.tsx"), /\{secondPerson\(profile\.about\)\}/);
});

// ---------- Regression: course coverage at 1440 ----------

const course = (over: Partial<Course> = {}): Course => ({
  id: 5, code: "CCT211H5 F", name: "Fundamentals of Data Structures", professor: null, schedule: null, location: null,
  difficulty: 3, target_grade: 80, notes: null, project_id: null, section: null, created_at: "2026-09-01 10:00:00", ...over,
});
const item = (id: number, weight: number): Assessment => ({
  id, course_id: 5, kind: "assignment", title: `A${id}`, due_at: "2026-11-01", weight, grade: null, topics: null,
  status: "upcoming", notes: null, created_at: "2026-09-01 10:00:00",
});

test("courses: coverage is stated in full, beside the bar when it fits and under it when not, never truncated", () => {
  const html = renderToStaticMarkup(createElement(CoursesTable, { courses: [course()], assessments: [item(1, 50), item(2, 30), item(3, 22.3)], onAdd: () => {} }));
  const span = /<span data-coverage="" class="([^"]*)">([^<]*)<\/span>/.exec(html);
  assert.ok(span, "the desktop coverage line");
  assert.equal(span[2], "0% graded, weights add up to 102.3%", "the over-weight fact, whole");
  assert.doesNotMatch(span[1], /\btruncate\b/);
  assert.match(span[1], /@max-\[16rem\]:hidden/, "the narrow column (Inspector open) still leaves it to the row's label");
  // The bar and the coverage share a wrapping line: the text moves under the bar instead of being cut.
  assert.match(html, /<span class="flex flex-wrap items-center gap-x-3 gap-y-1">/);
  assert.match(html, /aria-label="[^"]*0% graded, weights add up to 102\.3%"/);
});

// ---------- Regression: the phone ⋯ announces a dialog ----------

const task = (over: Partial<ScoredTask>): ScoredTask =>
  ({
    id: 1, title: "Email Prof. Lee", description: null, project_id: null, goal_id: null, course_id: null, assessment_id: null,
    category: null, priority: 3, deadline: null, scheduled_for: null, estimate_min: 10, difficulty: null, energy: null,
    status: "todo", depends_on: null, recurrence: null, ai_notes: null, reschedule_count: 0, started_at: null,
    completed_at: null, created_at: "2026-10-01 10:00:00", updated_at: "2026-10-01 10:00:00", score: 40, reasons: [], ...over,
  }) as ScoredTask;

test("task row: the phone's ⋯ opens the action sheet, a modal dialog, and says so", () => {
  const html = renderToStaticMarkup(
    withChildren(TaskList, { lookups: { projects: [], courses: [], goals: [] } }, createElement(TaskRow, { task: task({}), density: "compact" })),
  );
  const triggers = html.match(/<button[^>]*aria-label="Task actions"[^>]*>/g) ?? [];
  assert.equal(triggers.length, 2, "the phone's visible ⋯ and the desktop hover ⋯");
  const phone = triggers.filter((b) => b.includes('aria-haspopup="dialog"'));
  assert.equal(phone.length, 1, "the visible phone ⋯ opens a dialog");
  assert.match(phone[0], /aria-expanded="false"/);
  // The desktop hover ⋯ is still a popover menu.
  assert.equal(triggers.filter((b) => b.includes('aria-haspopup="menu"')).length, 1);
  // The design audit's touch rule needs no exemption for it: it is a full 44px IconButton on phones.
  assert.match(phone[0], /max-md:size-11/);
});

// ---------- design_ux-13: the rendered audit's text-contrast pass ----------

const AUDIT = src("scripts/design-audit.mjs");

test("design audit: today-rail holds with nothing pushed, and only reports beside a pushed panel (--panel)", () => {
  const fn = AUDIT.slice(AUDIT.indexOf("function layoutChecks"), AUDIT.indexOf("/** Every /tasks row whose ranked task"));
  const rail = (comingUpTop: number, panel: "push" | "docked" | null) => {
    const el = (rect: object, extra: object = {}) => ({ getBoundingClientRect: () => rect, checkVisibility: () => true, ...extra });
    const inspector = panel && el({}, panel === "docked" ? { docked: true } : {});
    const document = {
      getElementById: (id: string) => (id === "content" ? { clientWidth: panel ? 800 : 1136 } : id === "coming-up-title" ? el({ top: comingUpTop }) : null),
      querySelector: (s: string) => (s === "[data-inspector][data-docked]" && inspector && "docked" in inspector ? inspector : null),
      querySelectorAll: (s: string) => (s === '[data-inspector][data-mode="push"]:not([data-docked])' && inspector && !("docked" in inspector) ? [inspector] : []),
    };
    const out = vm.runInContext(`(${fn})({ height: 900, todayFold: true })`, vm.createContext({ document }));
    return JSON.parse(JSON.stringify(out["today-rail"])) as { ok: boolean; detail: string };
  };
  // The verifier's --panel inbox run at 1440: one column beside the pushed Inbox, as §5.1 folds it.
  assert.deepEqual(rail(1194, "push"), { ok: true, count: 0, detail: "one column beside the pushed panel (800px of page): Coming up at 1194px", samples: [] });
  // With nothing pushed the fold still holds, so the original regression still fails the gate.
  assert.equal(rail(1194, null).ok, false);
  assert.equal(rail(82, null).ok, true);
  // A docked Assistant is not a pushed panel: the rail must hold beside it (dock-room keeps the room).
  assert.equal(rail(1194, "docked").ok, false);
});

test("design audit: text-contrast runs on every capture, phones included", () => {
  const capture = AUDIT.slice(AUDIT.indexOf("async function captureOne"), AUDIT.indexOf("async function evaluate"));
  const at = capture.indexOf('assertions["text-contrast"] = await evaluate(cdp, contrastChecks, {});');
  assert.ok(at > 0, "wired into captureOne");
  assert.ok(at < capture.indexOf("if (!mobile) {"), "outside the desktop-only checks");
  assert.match(AUDIT, /Text contrast \(every viewport, text-contrast\)/, "documented in the header");
  assert.match(src("docs/DESIGN.md"), /`text-contrast`: WCAG 1\.4\.3 over the rendered page/);
});

/**
 * A tiny DOM for the audit's in-page contrastChecks: elements with computed styles, a tree walker
 * over their text, ranges, and a 2D canvas that reads hex colors (as Chrome's does for a token).
 */
type Fake = {
  tagName: string;
  classList: string[];
  attrs: Record<string, string>;
  disabled?: boolean;
  css: Record<string, string>;
  parentElement: Fake | null;
  text?: string;
  rect: { width: number; height: number };
};
function contrastOf(children: Array<{ text: string; css?: Record<string, string>; attrs?: Record<string, string>; disabled?: boolean; tag?: string }>) {
  const body: Fake = { tagName: "BODY", classList: [], attrs: {}, css: { backgroundColor: "rgb(243, 243, 241)" }, parentElement: null, rect: { width: 1440, height: 900 } };
  const main: Fake = { tagName: "MAIN", classList: [], attrs: {}, css: { backgroundColor: "rgb(255, 255, 255)" }, parentElement: body, rect: { width: 1200, height: 800 } };
  const els = children.map(
    (c): Fake => ({ tagName: (c.tag ?? "span").toUpperCase(), classList: [], attrs: c.attrs ?? {}, disabled: c.disabled, css: c.css ?? {}, parentElement: main, text: c.text, rect: { width: 120, height: 18 } }),
  );
  const DEFAULTS: Record<string, string> = {
    color: "rgb(28, 28, 26)", backgroundColor: "rgba(0, 0, 0, 0)", backgroundImage: "none", opacity: "1", fontSize: "13px",
    fontWeight: "400", overflow: "visible", display: "block", clipPath: "none", clip: "auto", fill: "rgb(0, 0, 0)",
  };
  const matches = (el: Fake, selector: string) =>
    selector.split(",").some((raw) => {
      const s = raw.trim();
      if (s === ":disabled") return Boolean(el.disabled);
      const attr = /^\[([a-z-]+)(?:="([^"]*)")?\]$/.exec(s);
      if (attr) return attr[2] === undefined ? attr[1] in el.attrs : el.attrs[attr[1]] === attr[2];
      return el.tagName.toLowerCase() === s;
    });
  const decorate = (el: Fake) =>
    Object.assign(el, {
      closest(selector: string) {
        for (let e: Fake | null = el; e; e = e.parentElement) if (matches(e, selector)) return e;
        return null;
      },
      checkVisibility: () => el.css.opacity !== "0",
      getBoundingClientRect: () => el.rect,
    });
  [body, main, ...els].forEach(decorate);
  const nodes = els.map((el) => ({ data: el.text, parentElement: el }));
  const hex = (v: string) => {
    const m = /^#([0-9a-f]{6})$/i.exec(v.trim());
    return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null;
  };
  let fill = [0, 0, 0, 0];
  const ctx = {
    clearRect() {},
    fillRect() {},
    set fillStyle(v: string) {
      const c = hex(v);
      fill = c ? [...c, 255] : v.startsWith("rgba(0, 0, 0, 0)") ? [0, 0, 0, 0] : fill;
    },
    getImageData: () => ({ data: fill }),
  };
  const documentElement = { tagName: "HTML" };
  const document = {
    body,
    documentElement,
    getAnimations: () => [],
    createElement: () => ({ getContext: () => ctx }),
    createRange: () => {
      let node: { parentElement: Fake } | null = null;
      return { selectNodeContents: (n: { parentElement: Fake }) => (node = n), getBoundingClientRect: () => node!.parentElement.rect };
    },
    createTreeWalker: () => {
      let i = -1;
      return { nextNode: () => nodes[++i] ?? null };
    },
    querySelectorAll: () => [],
  };
  const context = vm.createContext({
    document,
    NodeFilter: { SHOW_TEXT: 4 },
    SVGElement: class {},
    matchMedia: () => ({ matches: false }),
    setTimeout,
    getComputedStyle: (el: Fake | typeof documentElement) =>
      el === documentElement
        ? { getPropertyValue: (name: string) => (name === "--fg-4" ? "#9C9B95" : "") }
        : { ...DEFAULTS, ...(el as Fake).css },
  });
  const fn = AUDIT.slice(AUDIT.indexOf("async function contrastChecks"), AUDIT.indexOf("// ---------- Layout and focus"));
  // Through JSON, as the audit gets it from the page (and out of the VM's realm).
  return (vm.runInContext(`(${fn})()`, context) as Promise<unknown>).then(
    (r) => JSON.parse(JSON.stringify(r)) as { ok: boolean; count: number; detail: string; samples: string[] },
  );
}

test("design audit: text-contrast measures WCAG ratios and exempts only what WCAG does", async () => {
  const FG3 = "rgb(101, 100, 94)"; // light --fg-3, 5.94:1 on surface
  const FG4 = "rgb(156, 155, 149)"; // light --fg-4, 2.79:1 on surface (§2.1)
  const EDGE = "rgb(138, 137, 131)"; // light --edge, 3.51:1
  const r = await contrastOf([
    { text: "Meta in fg-3", css: { color: FG3 } },
    { text: "Due on Friday", css: { color: FG4 } },
    { text: "M", css: { color: FG4 }, attrs: { "aria-hidden": "true" } }, // a future day's initial: decoration
    { text: "/", css: { color: FG3 }, attrs: { "aria-hidden": "true" } }, // a separator: no letter or digit
    { text: "Course", css: { color: FG3 }, attrs: { "aria-hidden": "true" } }, // a column header hidden from AT is still read by eye
    { text: "Plan prep", css: { color: FG4, opacity: "0.45" }, disabled: true, tag: "button" },
    { text: "Ask", css: { color: FG4 }, attrs: { "aria-disabled": "true" } },
    { text: "Large heading", css: { color: EDGE, fontSize: "24px" } }, // 3:1 is enough at 24px
    { text: "Small edge text", css: { color: EDGE } },
    { text: "Faded", css: { opacity: "0.5" } }, // --fg at half opacity
    { text: "On a photo", css: { color: "rgb(255, 255, 255)", backgroundImage: "url(x.png)" } },
    { text: "Hover actions", css: { color: FG4, opacity: "0" } },
  ]);
  assert.equal(r.ok, false);
  assert.deepEqual(
    r.samples.map((s) => s.replace(/ \(rgb.*$/, "")),
    ['"Due on Friday" in span: 2.79:1, needs 4.5', '"Small edge text" in span: 3.51:1, needs 4.5', '"Faded" in span: 3.30:1, needs 4.5'],
  );
  assert.match(r.detail, /^6 text runs measured; lowest 2\.79:1 "Due on Friday"; 1 over an image or gradient not measured$/);

  const clean = await contrastOf([{ text: "Primary" }, { text: "Meta", css: { color: FG3 } }]);
  assert.deepEqual({ ok: clean.ok, count: clean.count }, { ok: true, count: 0 });
  assert.match(clean.detail, /^2 text runs measured; lowest 5\.94:1 "Meta"$/);
});
