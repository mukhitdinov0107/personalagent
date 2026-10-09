// Markdown for assistant replies (docs/DESIGN.md §4.19). Escape first, then format: every piece of
// the source reaches the HTML escaped, and the only tags are the ones written here. Supports
// paragraphs, h2/h3, nested lists, blockquotes, fenced and inline code, tables, rules, bold,
// italic, strikethrough and links (http and https only, opened with rel="noopener noreferrer").

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

const CLS = {
  root: "space-y-3 text-reading text-fg [overflow-wrap:anywhere]",
  h2: "pt-2 text-heading text-fg",
  h3: "pt-1 text-body font-semibold text-fg",
  ul: "list-disc space-y-1 pl-5 marker:text-fg-3",
  ol: "list-decimal space-y-1 pl-5 marker:text-fg-3",
  nested: "mt-1",
  quote: "space-y-3 border-l-2 border-line-strong pl-3 text-fg-2",
  pre: "overflow-x-auto rounded-md bg-sunk p-3 font-mono text-meta text-fg",
  code: "rounded-sm bg-sunk px-1 py-px font-mono text-ui text-fg",
  link: "focus-ring rounded-sm text-fg underline decoration-fg-4 underline-offset-2 hover:decoration-fg",
  strong: "font-semibold",
  tableWrap: "overflow-x-auto",
  table: "w-full border-collapse",
  th: "h-8 border-b border-line px-3 text-left align-middle text-meta font-medium text-fg-3 first:pl-0 last:pr-0",
  td: "h-9 border-b border-line px-3 align-middle text-ui text-fg first:pl-0 last:pr-0",
  hr: "border-line",
} as const;

// ---------- Inline ----------

const HOLE = "\u0000";

/** Code spans and links become placeholders first, so emphasis never reaches inside them. */
function inline(raw: string): string {
  const held: string[] = [];
  const hold = (html: string) => `${HOLE}${held.push(html) - 1}${HOLE}`;
  let s = raw.replace(/\u0000/g, "");

  s = s.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_all, _ticks, code: string) =>
    hold(`<code class="${CLS.code}">${escape(code)}</code>`),
  );
  s = s.replace(/\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g, (_all, text: string, url: string) =>
    hold(/^https?:\/\//i.test(url) ? link(url, inline(text)) : inline(text)),
  );
  s = s.replace(/\bhttps?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/gi, (url) => hold(link(url, escape(url))));

  s = escape(s)
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, `<strong class="${CLS.strong}">$1</strong>`)
    .replace(/__(?=\S)([\s\S]*?\S)__/g, `<strong class="${CLS.strong}">$1</strong>`)
    .replace(/(^|[^*\w])\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/(^|[^\w])_(?=[^\s_])([\s\S]*?[^\s_])_(?![\w])/g, "$1<em>$2</em>")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>");

  for (let i = held.length - 1; i >= 0; i--) s = s.split(`${HOLE}${i}${HOLE}`).join(held[i]);
  return s;
}

function link(url: string, html: string): string {
  return `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer" class="${CLS.link}">${html}</a>`;
}

// ---------- Blocks ----------

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const ITEM = /^(\s*)([-*+•]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

const isTableRow = (line: string) => line.includes("|") && line.trim() !== "|";
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i];
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    ITEM.test(line) ||
    (isTableRow(line) && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes("-"))
  );
}

type ListBlock = { ordered: boolean; start: number; indent: number; items: ListItem[] };
type ListItem = { lines: string[]; children: ListBlock[] };

function renderList(block: ListBlock, nested: boolean): string {
  const tag = block.ordered ? "ol" : "ul";
  const start = block.ordered && block.start !== 1 ? ` start="${block.start}"` : "";
  const cls = `${block.ordered ? CLS.ol : CLS.ul}${nested ? ` ${CLS.nested}` : ""}`;
  const items = block.items
    .map((it) => `<li>${it.lines.map(inline).join("<br>")}${it.children.map((c) => renderList(c, true)).join("")}</li>`)
    .join("");
  return `<${tag}${start} class="${cls}">${items}</${tag}>`;
}

/** Reads a list starting at line i; returns its HTML and the next line index. */
function readList(lines: string[], i: number): [string, number] {
  const stack: ListBlock[] = [];
  let root: ListBlock | null = null;
  while (i < lines.length) {
    const line = lines[i];
    const m = ITEM.exec(line);
    if (m) {
      const indent = m[1].replace(/\t/g, "    ").length;
      const ordered = /\d/.test(m[2]);
      while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
      const top = stack[stack.length - 1];
      // A bullet list followed by a numbered one (or the reverse) at the top level is two lists.
      if (top && stack.length === 1 && indent < top.indent + 2 && ordered !== top.ordered) break;
      if (!top) {
        root = { ordered, start: ordered ? parseInt(m[2], 10) : 1, indent, items: [] };
        stack.push(root);
      } else if (indent >= top.indent + 2 && top.items.length) {
        const child: ListBlock = { ordered, start: ordered ? parseInt(m[2], 10) : 1, indent, items: [] };
        top.items[top.items.length - 1].children.push(child);
        stack.push(child);
      }
      stack[stack.length - 1].items.push({ lines: [m[3]], children: [] });
      i++;
      continue;
    }
    if (line.trim() === "") {
      // A blank line ends the list unless the next line carries on with an item or an indent.
      const next = lines[i + 1];
      if (next !== undefined && (ITEM.test(next) || (/^\s{2,}\S/.test(next) && stack.length))) {
        i++;
        continue;
      }
      break;
    }
    if (/^\s+\S/.test(line) && stack.length && !startsBlock(lines, i)) {
      const top = stack[stack.length - 1];
      top.items[top.items.length - 1].lines.push(line.trim());
      i++;
      continue;
    }
    break;
  }
  return [root ? renderList(root, false) : "", i];
}

function readTable(lines: string[], i: number): [string, number] {
  const head = cells(lines[i]);
  const align = cells(lines[i + 1]).map((c) => (/^:?-+:$/.test(c) ? (/^:/.test(c) ? "center" : "right") : "left"));
  const style = (j: number) => (align[j] && align[j] !== "left" ? ` style="text-align:${align[j]}"` : "");
  const rows: string[][] = [];
  i += 2;
  while (i < lines.length && isTableRow(lines[i]) && lines[i].trim() !== "") rows.push(cells(lines[i++]));
  const th = head.map((c, j) => `<th scope="col" class="${CLS.th}"${style(j)}>${inline(c)}</th>`).join("");
  const body = rows
    .map((r) => `<tr>${head.map((_h, j) => `<td class="${CLS.td}"${style(j)}>${inline(r[j] ?? "")}</td>`).join("")}</tr>`)
    .join("");
  return [`<div class="${CLS.tableWrap}"><table class="${CLS.table}"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></div>`, i];
}

function blocks(lines: string[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i++;
      continue;
    }
    let m: RegExpExecArray | null;
    if ((m = FENCE.exec(line))) {
      const marker = m[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(marker)) body.push(lines[i++]);
      i++;
      out.push(`<pre class="${CLS.pre}"><code>${escape(body.join("\n"))}</code></pre>`);
      continue;
    }
    if ((m = HEADING.exec(line))) {
      const tag = m[1].length <= 2 ? "h2" : "h3";
      out.push(`<${tag} class="${tag === "h2" ? CLS.h2 : CLS.h3}">${inline(m[2])}</${tag}>`);
      i++;
      continue;
    }
    if (RULE.test(line)) {
      out.push(`<hr class="${CLS.hr}">`);
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) inner.push(lines[i++].replace(QUOTE, ""));
      out.push(`<blockquote class="${CLS.quote}">${blocks(inner)}</blockquote>`);
      continue;
    }
    if (ITEM.test(line)) {
      const [html, next] = readList(lines, i);
      out.push(html);
      i = next;
      continue;
    }
    if (isTableRow(line) && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const [html, next] = readTable(lines, i);
      out.push(html);
      i = next;
      continue;
    }
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() !== "" && !startsBlock(lines, i)) para.push(lines[i++].trim());
    out.push(`<p>${para.map(inline).join("<br>")}</p>`);
  }
  return out.join("");
}

/** Markdown to safe HTML. */
export function toHtml(md: string): string {
  return blocks(md.replace(/\r\n?/g, "\n").split("\n"));
}

/** An assistant reply: text-reading, max 34em, about 75 characters a line (§4.19). */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div
      className={className ? `${CLS.root} max-w-[34em] ${className}` : `${CLS.root} max-w-[34em]`}
      dangerouslySetInnerHTML={{ __html: toHtml(text) }}
    />
  );
}
