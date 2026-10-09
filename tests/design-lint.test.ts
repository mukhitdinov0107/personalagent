import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";

// Design lint (docs/DESIGN.md §7.2): patterns the design system bans anywhere in src/.
// Debt that predates the redesign is frozen per file and rule in tests/legacy-allowlist.json,
// which only shrinks. `DESIGN_LINT_PRUNE=1 npm test` drops entries a file no longer needs.

const ROOT = path.resolve(__dirname, "..");
const ALLOWLIST_FILE = "tests/legacy-allowlist.json";

/** Shared folders built on the new system from day one; never allowlisted. */
const STRICT_DIRS = ["ui", "shell", "today", "task", "assistant", "charts"].map((d) => `src/components/${d}/`);

type Scope =
  | "code" // source with comments removed (TS and CSS)
  | "literal" // string literal contents and JSX text
  | "copy" // JSX text and strings rendered through JSX
  | "class"; // single className tokens, variant prefixes removed

type Rule = { id: string; scope: Scope; pattern: RegExp; fix: string; allow?: string[] };

const GLYPHS = "✦✨🔔◉☐▦▤◫◎◭♥⚙◔◈⇪📄🚀🧠🎬🎓⏱⏸⚠✓✗✕▶▲▼↗→←";

const RULES: Rule[] = [
  {
    id: "icon-glyphs",
    scope: "code",
    pattern: new RegExp(`[${GLYPHS}]|\\p{Emoji_Presentation}`, "u"),
    fix: "Glyphs and emoji are not icons. Use lucide or ui/glyphs (§2.10).",
    allow: ["src/components/ui/Kbd.tsx"],
  },
  { id: "separators", scope: "literal", pattern: /[·│]| \| /, fix: "No separator strings. Use columns, a context line or a sentence (§4.5)." },
  { id: "uppercase", scope: "code", pattern: /\buppercase\b|\btracking-wide(?:r|st)?\b/, fix: "Nothing is uppercase or tracked wide (§2.5)." },
  { id: "old-accent", scope: "code", pattern: /(?:indigo|violet|purple)-\d{2,3}|#4f46e5|#8b87ff/i, fix: "The indigo accent is gone. Accent means now (§2.2)." },
  {
    id: "gradient",
    scope: "code",
    pattern: /gradient|(?<![\w-])bg-(?:linear|radial|conic)\b/i,
    fix: "No gradients anywhere (§2.4).",
    // The 24px edge fade on scrolling tab strips (§4.3) is a transparency mask, not a color fill.
    allow: ["src/components/ui/scrollFade.ts"],
  },
  {
    id: "transition",
    scope: "code",
    pattern: /transition-all|\btransition\b(?![-:])|animate-(?:ping|pulse|bounce)/,
    fix: "Name what moves (transition-colors, transition-opacity). No ping, pulse or bounce (§2.9).",
  },
  {
    id: "type-scale",
    scope: "code",
    pattern: /(?<![\w-])text-(?:xs|sm|base|lg|xl|[2-9]xl)\b|(?<![\w-])text-\[/,
    fix: "Use the type scale: text-caption, meta, ui, body, heading, reading, title, stat, display (§2.5).",
  },
  {
    id: "font-mono",
    scope: "code",
    pattern: /(?<![\w-])font-mono\b/,
    fix: "Mono is only for code in assistant replies. Numbers use the tabular utility (§2.5).",
    allow: ["src/components/assistant/Markdown.tsx"],
  },
  { id: "important", scope: "literal", pattern: /(?:^|\s)![a-z]/, fix: "No ! overrides. Add a variant prop to the primitive instead (§4)." },
  { id: "viewport-height", scope: "code", pattern: /100vh|\bh-screen\b/, fix: "The shell owns height. Use the page's scroll region (§2.11)." },
  { id: "native-confirm", scope: "code", pattern: /window\.confirm|\bconfirm\(/, fix: "Defer the change with an Undo toast, or use ConfirmDialog (law 6)." },
  { id: "retired-names", scope: "code", pattern: /Good morning|Geist|next\/font/, fix: "Retired: the greeting and the Geist webfont (§2.5, §6)." },
  {
    id: "banned-icons",
    scope: "code",
    pattern:
      /import\s*(?:type\s*)?\{[^}]*\b(?:Lucide)?(?:Sparkles?|Wand\w*|Bot(?:[A-Z]\w*)?|Zap(?:[A-Z]\w*)?|\w+Sparkles?)(?:Icon)?\b[^}]*\}\s*from\s*["']lucide-react["']/,
    fix: "The assistant never wears a sparkle, wand, bot or bolt (§2.10).",
  },
  {
    id: "native-select",
    scope: "code",
    pattern: /<select\b/,
    fix: "Use NativeSelect from ui/Field, and only inside a Dialog or EntityForm (§4.2).",
    allow: ["src/components/ui/Field.tsx"],
  },
  { id: "ascii-ellipsis", scope: "copy", pattern: /\.\.\./, fix: "Write the ellipsis character … in copy (§6)." },
  { id: "default-shadow", scope: "code", pattern: /(?<![\w-])shadow-(?:2xs|xs|sm|md|lg|xl|2xl)\b/, fix: "Use shadow-now, shadow-pop or shadow-dialog (§2.8)." },
  {
    id: "raw-shadow",
    scope: "code",
    pattern: /(?<![\w-])box-shadow\s*:|\bboxShadow\b|--sh-[\w-]+\s*:\s*none\b/,
    fix: "Tailwind builds one box-shadow from the ring, inset-ring and shadow utilities; a raw box-shadow or a shadow token of none erases all of them. Use the utilities, and write no shadow as 0 0 #0000 (§2.8).",
  },
  {
    id: "decimal-hours",
    scope: "code",
    // "1.5 h" from Math.round((min / 60) * 10) / 10 or (minutes / 60).toFixed(1). A bare toFixed is
    // fine: Fitness writes kilograms with it (73.3 kg).
    pattern: /\/\s*60\)?\s*\*\s*10\b|min\w*\s*\/\s*60\b[^;\n]*toFixed/i,
    fix: "Durations go through fmtDuration, never decimal hours (§2.5).",
  },
  {
    id: "legacy-classes",
    scope: "class",
    pattern: /^(?:card|chip|section-title|btn|btn-primary|btn-ghost|input|label)$/,
    fix: "Legacy class. Compose the src/components/ui primitives instead (§8.1).",
  },
];

/** A run of source text that starts at offset `at`. */
type Chunk = { at: number; text: string };
type Scanned = Record<Scope, Chunk[]>;
type Hit = { file: string; rule: Rule; line: number; col: number; excerpt: string };

const blank = (s: string) => s.replace(/[^\n]/g, " ");

/** Blanks comments while keeping offsets stable; `keep` ranges (literals) are never treated as comments. */
function stripComments(text: string, comments: RegExp, keep: Array<[number, number]> = []): string {
  let masked = "";
  let cursor = 0;
  for (const [start, end] of [...keep].sort((a, b) => a[0] - b[0])) {
    masked += text.slice(cursor, start) + blank(text.slice(start, end));
    cursor = end;
  }
  masked += text.slice(cursor);
  let out = "";
  let last = 0;
  for (const m of masked.matchAll(comments)) {
    out += text.slice(last, m.index) + blank(m[0]);
    last = m.index + m[0].length;
  }
  return out + text.slice(last);
}

function literalChunk(node: ts.Node, sf: ts.SourceFile): Chunk | null {
  if (ts.isJsxText(node)) return { at: node.pos, text: sf.text.slice(node.pos, node.end) };
  const quoted = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateTail(node);
  const opensSubstitution = ts.isTemplateHead(node) || ts.isTemplateMiddle(node);
  if (!quoted && !opensSubstitution) return null;
  const at = node.getStart(sf) + 1;
  return { at, text: sf.text.slice(at, node.end - (opensSubstitution ? 2 : 1)) };
}

/** True when a literal's value reaches the DOM as copy: a JSX child or an attribute value. */
function rendersInJsx(node: ts.Node): boolean {
  let n = node;
  while (
    ts.isParenthesizedExpression(n.parent) ||
    ts.isConditionalExpression(n.parent) ||
    ts.isBinaryExpression(n.parent) ||
    ts.isTemplateSpan(n.parent) ||
    ts.isTemplateExpression(n.parent)
  ) {
    n = n.parent;
  }
  return ts.isJsxExpression(n.parent) || ts.isJsxAttribute(n.parent);
}

function isClassName(node: ts.Node): boolean {
  return (ts.isJsxAttribute(node) || ts.isPropertyAssignment(node)) && node.name.getText() === "className";
}

function scanTs(file: string, text: string): Scanned {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const scanned: Scanned = { code: [], literal: [], copy: [], class: [] };
  const literals: Array<[number, number]> = [];

  const visit = (node: ts.Node, inClass: boolean) => {
    const chunk = literalChunk(node, sf);
    if (chunk) {
      scanned.literal.push(chunk);
      if (inClass) scanned.class.push(chunk);
      else if (ts.isJsxText(node) || rendersInJsx(node)) scanned.copy.push(chunk);
    }
    if (chunk || ts.isRegularExpressionLiteral(node)) literals.push([ts.isJsxText(node) ? node.pos : node.getStart(sf), node.end]);
    const childInClass = inClass || isClassName(node);
    ts.forEachChild(node, (child) => visit(child, childInClass));
  };
  visit(sf, false);

  scanned.code.push({ at: 0, text: stripComments(text, /\/\/[^\n]*|\/\*[\s\S]*?\*\//g, literals) });
  return scanned;
}

function scanCss(text: string): Scanned {
  return { code: [{ at: 0, text: stripComments(text, /\/\*[\s\S]*?\*\//g) }], literal: [], copy: [], class: [] };
}

function locate(text: string, offset: number) {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  const lineEnd = text.indexOf("\n", offset);
  const excerpt = text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd).trim();
  return {
    line: text.slice(0, offset).split("\n").length,
    col: offset - lineStart + 1,
    excerpt: excerpt.length > 120 ? `${excerpt.slice(0, 117)}…` : excerpt,
  };
}

function lint(file: string, source = fs.readFileSync(path.join(ROOT, file), "utf8")): Hit[] {
  const scanned = file.endsWith(".css") ? scanCss(source) : scanTs(file, source);
  const hits: Hit[] = [];
  const seen = new Set<string>();
  const hit = (rule: Rule, offset: number) => {
    const at = locate(source, offset);
    const key = `${rule.id}:${at.line}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ file, rule, ...at });
  };

  for (const rule of RULES) {
    for (const chunk of scanned[rule.scope]) {
      if (rule.scope === "class") {
        for (const token of chunk.text.matchAll(/\S+/g)) {
          const base = token[0].slice(token[0].lastIndexOf(":") + 1).replace(/^!|!$/g, "");
          if (rule.pattern.test(base)) hit(rule, chunk.at + token.index);
        }
        continue;
      }
      const global = new RegExp(rule.pattern.source, `${rule.pattern.flags}g`);
      for (const m of chunk.text.matchAll(global)) hit(rule, chunk.at + m.index);
    }
  }
  return hits;
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(rel);
    return /\.(tsx?|css)$/.test(entry.name) ? [rel] : [];
  });
}

const allowlist: Record<string, string[]> = JSON.parse(fs.readFileSync(path.join(ROOT, ALLOWLIST_FILE), "utf8"));
const hits = sourceFiles("src").flatMap((file) => lint(file));
const isAllowed = (h: Hit) => h.rule.allow?.includes(h.file) || allowlist[h.file]?.includes(h.rule.id);

test("design lint: src/ has no new violations (docs/DESIGN.md §7.2)", () => {
  const fresh = hits.filter((h) => !isAllowed(h));
  if (fresh.length === 0) return;
  const lines = fresh.map((h) => `${h.file}:${h.line}:${h.col}  ${h.rule.id}  ${h.rule.fix}\n    ${h.excerpt}`);
  assert.fail(
    `Design lint found ${fresh.length} new violation${fresh.length === 1 ? "" : "s"}:\n\n${lines.join("\n\n")}\n\n` +
      `Fix them in place. ${ALLOWLIST_FILE} only holds debt from before the redesign and must not grow.`,
  );
});

test("design lint: the allowlist is empty since release (§8.5 Wave 4 gate)", () => {
  assert.deepEqual(allowlist, {}, `${ALLOWLIST_FILE} must stay {}. Fix violations in place instead of allowlisting them.`);
});

test("design lint: the allowlist only shrinks", (t) => {
  const ruleIds = new Set(RULES.map((r) => r.id));
  const problems = Object.entries(allowlist).flatMap(([file, rules]) => [
    ...(STRICT_DIRS.some((dir) => file.startsWith(dir)) ? [`${file} is new code and is never allowlisted`] : []),
    ...rules.filter((id) => !ruleIds.has(id)).map((id) => `${file} names an unknown rule "${id}"`),
  ]);
  assert.deepEqual(problems, []);

  const needed = new Set(hits.map((h) => `${h.file}\0${h.rule.id}`));
  const pruned = Object.fromEntries(
    Object.entries(allowlist)
      .map(([file, rules]) => [file, rules.filter((id) => needed.has(`${file}\0${id}`))] as const)
      .filter(([, rules]) => rules.length > 0),
  );
  const stale = Object.entries(allowlist).flatMap(([file, rules]) =>
    rules.filter((id) => !pruned[file]?.includes(id)).map((id) => `${file} ${id}`),
  );
  if (stale.length === 0) return;
  if (process.env.DESIGN_LINT_PRUNE) {
    fs.writeFileSync(path.join(ROOT, ALLOWLIST_FILE), `${JSON.stringify(pruned, null, 2)}\n`);
    t.diagnostic(`Pruned ${stale.length} allowlist entries.`);
  } else {
    t.diagnostic(`${stale.length} allowlist entries are paid off. Run DESIGN_LINT_PRUNE=1 npm test to drop them:`);
    for (const entry of stale) t.diagnostic(`  ${entry}`);
  }
});

test("design lint: rules catch violations and spare look-alikes", () => {
  const found = (file: string, source: string) => lint(file, source).map((h) => `${h.line} ${h.rule.id}`).sort();
  const tsx = [
    'import { Sparkles, Check } from "lucide-react";',
    'type Kind = "a" | "b";',
    "// uppercase · → text-sm Good morning bg-linear-to-r",
    'const url = "https://example.com/" + "Good morning";',
    "export const F = ({ on }: { on: boolean }) => (",
    '  <div className="uppercase max-md:text-sm !mt-2 card shadow-pop" style={{ transition: "opacity 1s", boxShadow: "none" }}>',
    "    Saving... ✓ done · later",
    '    <input placeholder="Search..." className={on ? "label" : "bg-radial"} onClick={() => confirm("x")} />',
    "  </div>",
    ");",
  ].join("\n");
  assert.deepEqual(
    found("fixture.tsx", tsx),
    [
      "1 banned-icons",
      "4 retired-names",
      ...["uppercase", "type-scale", "important", "legacy-classes", "raw-shadow"].map((id) => `6 ${id}`),
      ...["ascii-ellipsis", "icon-glyphs", "separators"].map((id) => `7 ${id}`),
      ...["ascii-ellipsis", "legacy-classes", "gradient", "native-confirm"].map((id) => `8 ${id}`),
    ].sort(),
  );
  const durations = [
    "const a = Math.round((min / 60) * 10) / 10;",
    "const b = (minutes / 60).toFixed(1);",
    "const c = `${(totalMin/60).toFixed(1)} h`;",
    "const d = latest.value.toFixed(1);",
    "const e = fmtDuration(min);",
    "const f = Math.round(min / 60);",
  ].join("\n");
  assert.deepEqual(found("fixture.ts", durations), ["1 decimal-hours", "2 decimal-hours", "3 decimal-hours"]);
  const css = [
    "/* text-xs uppercase */",
    ":root { --font-mono: x; --text-meta: 12px; }",
    ".a { transition: opacity 1s; background: url(https://x.test/a.png); }",
    ".b { @apply transition-all font-mono h-screen; color: #4F46E5; }",
    ":root { transition-property: box-shadow; --tw-box-shadow: x; --sh-now: 0 0 #0000; --shadow-now: var(--sh-now); }",
    ".c:focus-visible { box-shadow: 0 0 0 2px blue; }",
    "@media (x) { :root { --sh-now: none; } }",
  ].join("\n");
  assert.deepEqual(found("fixture.css", css), [
    "4 font-mono",
    "4 old-accent",
    "4 transition",
    "4 viewport-height",
    "6 raw-shadow",
    "7 raw-shadow",
  ]);
});
