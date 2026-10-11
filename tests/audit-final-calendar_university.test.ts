import "./setup";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseGrade } from "../src/app/university/_components/data";
import { LaterSteps } from "../src/app/university/_components/PrepPlan";

// Final re-verification (audit Oct 10), calendar_university regressions.

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const POSITIONED = /(^|\s)(relative|absolute|fixed|sticky)(\s|$)/;

/**
 * Each sr-only element in a static render, with whether an ancestor inside that render is
 * positioned (by class). One that isn't anchors to whatever positioned box sits above the component,
 * which in the pushed Inspector is the page itself.
 */
function srOnlyAnchors(html: string): { text: string; anchored: boolean }[] {
  const stack: { tag: string; cls: string }[] = [];
  const out: { text: string; anchored: boolean; at: number; depth: number }[] = [];
  const open: { text: string; anchored: boolean; at: number; depth: number }[] = [];
  const re = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const [, close, tag, attrs, selfClose] = m;
    if (close) {
      const depth = stack.length;
      stack.pop();
      const done = open.findIndex((o) => o.depth === depth);
      if (done >= 0) {
        const o = open.splice(done, 1)[0];
        o.text = html.slice(o.at, m.index).replace(/<[^>]*>/g, "");
        out.push(o);
      }
      continue;
    }
    const cls = /class="([^"]*)"/.exec(attrs)?.[1] ?? "";
    if (/(^|\s)sr-only(\s|$)/.test(cls)) {
      open.push({ text: "", anchored: stack.some((s) => POSITIONED.test(s.cls)), at: re.lastIndex, depth: stack.length + 1 });
    }
    if (!selfClose && !VOID.has(tag.toLowerCase())) stack.push({ tag, cls });
  }
  return out.map(({ text, anchored }) => ({ text, anchored }));
}

test("regression: a course panel's later prep steps anchor their sr-only date label to the row", () => {
  const html = renderToStaticMarkup(
    createElement(LaterSteps, {
      label: "Later prep for Final project",
      steps: [
        { id: 1, title: "Playtest with two friends", day: "2026-10-26" },
        { id: 2, title: "Check against the brief", day: "2026-10-28" },
      ],
    }),
  );
  const rows = html.match(/<li [^>]*class="([^"]*)"/g) ?? [];
  assert.equal(rows.length, 2);
  for (const row of rows) assert.match(row, /class="relative /, "each later step's row is positioned");

  const labels = srOnlyAnchors(html);
  assert.equal(labels.length, 2, "each row says what its date is to a screen reader");
  for (const l of labels) {
    assert.equal(l.text, "Planned for ");
    assert.ok(l.anchored, "the sr-only label has a positioned ancestor inside the row, not the page");
  }
});

test("srOnlyAnchors flags an sr-only label with no positioned ancestor", () => {
  // The helper itself: the pre-fix markup shape (an unpositioned li) is caught.
  const before = '<ul class="flex flex-col"><li class="grid min-h-9"><span class="truncate"><span class="sr-only">Planned for </span>Oct 26</span></li></ul>';
  assert.deepEqual(srOnlyAnchors(before), [{ text: "Planned for ", anchored: false }]);
  const after = before.replace('class="grid', 'class="relative grid');
  assert.deepEqual(srOnlyAnchors(after), [{ text: "Planned for ", anchored: true }]);
});

test("regression: a grade just over 100 never reads \"That's 100%, over 100%\"", () => {
  // Kept to one decimal, as 99.96 is: the check reads the value that would be saved.
  assert.deepEqual(parseGrade("100.04"), { grade: 100 });
  assert.deepEqual(parseGrade("99.96"), { grade: 100 });
  assert.deepEqual(parseGrade("100.0"), { grade: 100 });
  assert.deepEqual(parseGrade("20.0004/20"), { grade: 100 });
  // Over at that precision, it says by how much.
  assert.deepEqual(parseGrade("100.05"), { error: "That's 100.1%, over 100%. Check the mark and type it again." });
  assert.deepEqual(parseGrade("20.01/20"), { error: "That's 100.1%, over 100%. Check the mark and type it again." });
  assert.deepEqual(parseGrade("105"), { error: "That's 105%, over 100%. Check the mark and type it again." });
  assert.deepEqual(parseGrade("21/20"), { error: "That's 105%, over 100%. Check the mark and type it again." });

  // Every value from 100.001 to 101 by thousandths: either saved as 100, or its sentence names a
  // number over 100.
  for (let i = 1; i <= 1000; i++) {
    const typed = (100 + i / 1000).toFixed(3);
    const r = parseGrade(typed);
    if ("grade" in r) {
      assert.equal(r.grade, 100, `${typed} saves as 100`);
      continue;
    }
    const said = /^That's ([\d.]+)%, over 100%\./.exec(r.error);
    assert.ok(said, `${typed}: ${r.error}`);
    assert.ok(Number(said[1]) > 100, `${typed} reads "${r.error}"`);
  }
});
