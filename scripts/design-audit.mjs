#!/usr/bin/env node
// Rendered design audit (docs/DESIGN.md §7.3) over the Chrome DevTools Protocol. No npm dependencies.
//
//   node scripts/design-audit.mjs --base http://localhost:3200 --routes /,/tasks \
//     --widths 1440,390 --themes light,dark --out /tmp/audit
//
// Every route is captured at every width and theme. Each capture writes a PNG and runs the §7.3
// assertions; report.json collects them all. Exit code 0 means every capture passed, 1 means at
// least one assertion failed, 2 means the audit itself could not run.
//
// Run it against a sample-data server (`npm run dev` on a scratch DB). It only reads: POST
// /api/chat is blocked, and the Today fold check seeds its plan blocks and approval by rewriting
// API responses in the browser, never the database.
//
// Layout and focus (desktop viewports): the docked Assistant leaves the page at least 1136px
// (dock-room), so Today keeps its rail, Tasks its reason column and Calendar its rail; at 1440×900
// Today's Coming up starts above the fold (today-rail; a panel pushed by --panel folds Today into
// one column, §5.1, so there it only reports where Coming up sits); every /tasks row the engine
// gave a reason shows one (tasks-reasons); and, without --panel, focus doesn't start in the Inspector
// (focus-on-load) and the first Tab lands on "Skip to content" (first-tab).
//
// Text contrast (every viewport, text-contrast): WCAG 1.4.3 over every visible text run and
// placeholder, 4.5:1 (3:1 large) against the backgrounds composited behind it. Inactive controls,
// decoration (aria-hidden text in --fg-4 or with no letter or digit) and visually hidden text are
// exempt; text over an image or gradient is counted as not measured.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";

const ROUTES = [
  "/", "/tasks", "/calendar", "/university", "/projects", "/projects/[id]", "/goals",
  "/learning", "/content", "/fitness", "/ai", "/analytics", "/memory", "/settings",
];
const HEIGHTS = { 1440: 900, 390: 844 };
const ACCENT = { light: "#1C66C9", dark: "#5CA4F5" };
const ACCENT_TOLERANCE = 24; // per channel
const ACCENT_MAX_SHARE = 0.03;
const MOBILE_MAX = 767;
const USER_TABLES = [
  "tasks", "projects", "goals", "courses", "assessments", "events", "memories", "habits", "metrics",
  "experiments", "content_items", "skills", "resources", "workouts", "calendar_sources",
];
const CONTROL_ROLES = new Set([
  "button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio",
  "option", "combobox", "textbox", "searchbox", "slider", "spinbutton", "listbox", "treeitem",
]);
const SAMPLES = 8;

// ---------- CLI ----------

function parseArgs(argv) {
  const opts = {
    base: "http://localhost:3200",
    routes: ROUTES.join(","),
    widths: "1440,390",
    themes: "light,dark",
    out: path.join(tmpdir(), `design-audit-${new Date().toISOString().replace(/[:.]/g, "-")}`),
    chrome: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    timeout: "60000",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") usage(0);
    const m = arg.match(/^--([a-z]+)(?:=(.*))?$/);
    if (!m || !(m[1] in opts)) usage(2, `Unknown argument ${arg}`);
    const value = m[2] ?? argv[++i];
    if (value === undefined) usage(2, `--${m[1]} needs a value`);
    opts[m[1]] = value;
  }
  const list = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
  const viewports = list(opts.widths).map((w) => {
    const [width, height] = w.split("x").map(Number);
    if (!width) usage(2, `Bad width "${w}"`);
    return { width, height: height || HEIGHTS[width] || (width <= MOBILE_MAX ? 844 : 900), mobile: width <= MOBILE_MAX };
  });
  const themes = list(opts.themes);
  for (const t of themes) if (!(t in ACCENT)) usage(2, `Bad theme "${t}" (light or dark)`);
  return { ...opts, base: opts.base.replace(/\/$/, ""), routes: list(opts.routes), viewports, themes, timeout: Number(opts.timeout) };
}

function usage(code, error) {
  if (error) console.error(`${error}\n`);
  console.error(
    "Usage: node scripts/design-audit.mjs [--base URL] [--routes /,/tasks] [--widths 1440,390|WxH]\n" +
      "                                   [--themes light,dark] [--out DIR] [--chrome PATH] [--timeout MS]\n" +
      "Routes default to all 14; /projects/[id] resolves to the first project.",
  );
  process.exit(code);
}

// ---------- Chrome and CDP ----------

async function launchChrome(binary) {
  if (!existsSync(binary)) throw new Error(`Chrome not found at ${binary}. Pass --chrome or set CHROME_PATH.`);
  const profile = mkdtempSync(path.join(tmpdir(), "design-audit-chrome-"));
  const proc = spawn(
    binary,
    [
      "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
      "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-gpu",
      "--hide-scrollbars", "--force-color-profile=srgb", "--mute-audio", "about:blank",
    ],
    { stdio: "ignore" },
  );
  const exited = new Promise((resolve) => proc.once("exit", resolve));
  const stop = async () => {
    proc.kill();
    await Promise.race([exited, sleep(5000)]);
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      console.error(`Could not remove the temporary Chrome profile at ${profile}.`);
    }
  };
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) {
    await stop();
    throw new Error("Chrome did not open a debugging port.");
  }
  const port = readFileSync(portFile, "utf8").split("\n")[0];
  const http = `http://127.0.0.1:${port}`;
  const version = (await (await fetch(`${http}/json/version`)).json()).Browser;
  const page = (await (await fetch(`${http}/json/list`)).json()).find((t) => t.type === "page");
  return { version, wsUrl: page.webSocketDebuggerUrl, stop };
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("Could not connect to Chrome."));
  });
  let seq = 0;
  const calls = new Map();
  const handlers = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id) {
      const call = calls.get(msg.id);
      calls.delete(msg.id);
      if (msg.error) call?.reject(new Error(`${call.method}: ${msg.error.message}`));
      else call?.resolve(msg.result);
    } else {
      for (const fn of handlers.get(msg.method) ?? []) fn(msg.params);
    }
  };
  return {
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        calls.set(++seq, { resolve, reject, method });
        ws.send(JSON.stringify({ id: seq, method, params }));
      });
    },
    on(method, fn) {
      handlers.set(method, [...(handlers.get(method) ?? []), fn]);
      return () => handlers.set(method, (handlers.get(method) ?? []).filter((f) => f !== fn));
    },
    /** The next `method` event, or null after `ms`. */
    once(method, ms) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => done(null), ms);
        const off = this.on(method, (params) => done(params));
        const done = (value) => {
          clearTimeout(timer);
          off();
          resolve(value);
        };
      });
    },
    close: () => ws.close(),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Network: idle tracking, chat blocking, Today seeding ----------

function trackNetwork(cdp, capture) {
  const inflight = new Map();
  let lastChange = Date.now();
  const settle = (id) => {
    if (inflight.delete(id)) lastChange = Date.now();
  };
  cdp.on("Network.requestWillBeSent", ({ requestId, request }) => {
    if (request.url.startsWith("data:")) return;
    inflight.set(requestId, request.url);
    lastChange = Date.now();
  });
  cdp.on("Network.loadingFinished", ({ requestId }) => settle(requestId));
  cdp.on("Network.loadingFailed", ({ requestId }) => settle(requestId));
  cdp.on("Network.responseReceived", ({ type, response }) => {
    const c = capture.current;
    if (!c) return;
    if (response.status >= 500 || (type === "Document" && response.status >= 400))
      c.http.push(`${response.status} ${new URL(response.url).pathname}`);
  });
  return {
    reset() {
      inflight.clear();
      lastChange = Date.now();
    },
    /** Resolves once no request has been in flight for `quiet` ms, or after `max` ms. */
    async idle(quiet, max) {
      const start = Date.now();
      while (Date.now() - start < max) {
        if (inflight.size === 0 && Date.now() - lastChange >= quiet) return true;
        await sleep(50);
      }
      return false;
    },
  };
}

function interceptApi(cdp, capture, { simulateNoKey }) {
  cdp.on("Fetch.requestPaused", async ({ requestId, request, responseStatusCode, responseHeaders }) => {
    const c = capture.current;
    const { pathname } = new URL(request.url);
    try {
      if (responseStatusCode === undefined) {
        if (pathname === "/api/chat" && request.method === "POST") {
          c?.chatPosts.push(pathname);
          await cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
        } else {
          await cdp.send("Fetch.continueRequest", { requestId });
        }
        return;
      }
      const seeds = c?.seed && (pathname === "/api/dashboard" || pathname === "/api/shell");
      const keyless = simulateNoKey && (pathname === "/api/shell" || pathname === "/api/status");
      if ((!seeds && !keyless) || responseStatusCode !== 200) return await cdp.send("Fetch.continueRequest", { requestId });
      const { body, base64Encoded } = await cdp.send("Fetch.getResponseBody", { requestId });
      let json = JSON.parse(base64Encoded ? Buffer.from(body, "base64").toString("utf8") : body);
      if (seeds) json = pathname === "/api/dashboard" ? seedDashboard(json) : seedShell(json);
      if (keyless) json = { ...json, hasApiKey: false };
      await cdp.send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        responseHeaders: responseHeaders.filter((h) => !/^content-(length|encoding)$/i.test(h.name)),
        body: Buffer.from(JSON.stringify(json)).toString("base64"),
      });
    } catch {
      await cdp.send("Fetch.continueRequest", { requestId }).catch(() => {});
    }
  });
  return cdp.send("Fetch.enable", {
    patterns: [
      { urlPattern: "*/api/chat*", requestStage: "Request" },
      { urlPattern: "*/api/dashboard", requestStage: "Response" },
      { urlPattern: "*/api/shell", requestStage: "Response" },
      { urlPattern: "*/api/status", requestStage: "Response" },
    ],
  });
}

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Eight upcoming plan blocks and one pending approval: the worst case for Today's fold (§7.3). */
function seedDashboard(snapshot) {
  const now = new Date();
  const start = Math.min(Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 15) * 15, 23 * 60 + 45 - 8 * 60);
  const tasks = snapshot.topTasks ?? [];
  const blocks = Array.from({ length: 8 }, (_, i) => {
    const task = tasks[i % Math.max(tasks.length, 1)];
    return {
      start: hhmm(start + i * 60),
      end: hhmm(start + i * 60 + 45),
      title: task?.title ?? `Plan block ${i + 1}`,
      kind: "task",
      task_id: task?.id ?? null,
    };
  });
  const victim = tasks.at(-1);
  const approval = {
    id: 900001,
    tool: "delete_task",
    input: JSON.stringify({ id: victim?.id ?? 0 }),
    description: `Delete task "${victim?.title ?? "Old task"}"`,
    status: "pending",
    created_at: now.toISOString().slice(0, 19).replace("T", " "),
  };
  return {
    ...snapshot,
    plan: { id: 0, date: snapshot.today, blocks, summary: null, created_at: approval.created_at },
    // The server's window was built from the real plan; later task blocks end it (§4.18), so the
    // Now block recomputes it from the seeded plan, as the server would have.
    freeWindow: null,
    pending: snapshot.pending?.length ? snapshot.pending : [approval],
  };
}

function seedShell(shell) {
  return { ...shell, inbox: { ...shell.inbox, pending: Math.max(1, shell.inbox?.pending ?? 0) } };
}

// ---------- Pixels ----------

/** Minimal PNG decoder for Chrome screenshots: 8-bit RGB or RGBA, not interlaced. */
function decodePng(buf) {
  let width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  for (let pos = 8; pos < buf.length; ) {
    const len = buf.readUInt32BE(pos);
    const name = buf.toString("latin1", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === "IHDR") [width, height, depth, type, interlace] = [data.readUInt32BE(0), data.readUInt32BE(4), data[8], data[9], data[12]];
    else if (name === "IDAT") idat.push(data);
    else if (name === "IEND") break;
    pos += 12 + len;
  }
  if (depth !== 8 || (type !== 2 && type !== 6) || interlace) throw new Error(`Unsupported PNG (depth ${depth}, type ${type})`);
  const bpp = type === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = y * (stride + 1) + 1;
    const out = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[out + x - bpp] : 0;
      const b = y ? px[out - stride + x] : 0;
      const c = x >= bpp && y ? px[out - stride + x - bpp] : 0;
      let v = raw[line + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[out + x] = v;
    }
  }
  return { width, height, bpp, px };
}

function parseColor(value) {
  const s = value.trim();
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((ch) => ch + ch).join("") : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  const rgb = s.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  return rgb ? rgb.slice(1, 4).map(Number) : null;
}

function accentShare(png, [r, g, b]) {
  const { width, height, bpp, px } = decodePng(png);
  let hits = 0;
  for (let i = 0; i < px.length; i += bpp) {
    if (Math.abs(px[i] - r) <= ACCENT_TOLERANCE && Math.abs(px[i + 1] - g) <= ACCENT_TOLERANCE && Math.abs(px[i + 2] - b) <= ACCENT_TOLERANCE) hits++;
  }
  return hits / (width * height);
}

// ---------- In-page checks (serialized into the page; no closures) ----------

function pageChecks({ userText, width, mobile, foldRoute, noKey }) {
  const SAMPLE = 8;
  const FLOATING = "dialog, [popover], [data-inspector], [role=dialog], [role=menu], [role=tooltip]";
  const visible = (el) => el.checkVisibility({ checkVisibilityCSS: true });
  const describe = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += `#${el.id}`;
    const classes = [...el.classList].slice(0, 3);
    if (classes.length) s += `.${classes.join(".")}`;
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    return text ? `${s} "${text}"` : s;
  };
  const result = (failures, detail) => ({ ok: failures.length === 0, count: failures.length, detail, samples: failures.slice(0, SAMPLE) });
  const DEV_TOOLS = "nextjs-portal"; // Next's dev overlay host, absent in production
  const all = [...document.querySelectorAll("body *")].filter((el) => !el.closest(DEV_TOOLS));
  const out = {};

  // Against the emulated width: a mobile browser zooms out to fit, which would stretch innerWidth.
  const de = document.documentElement;
  const wide = [
    ...(de.scrollWidth > width ? [`document ${de.scrollWidth}px wide in a ${width}px viewport`] : []),
    ...[...document.querySelectorAll(".scroll-region")]
      .filter((el) => visible(el) && el.scrollWidth > el.clientWidth)
      .map((el) => `${describe(el)} scrolls ${el.scrollWidth - el.clientWidth}px sideways`),
  ];
  out["horizontal-scroll"] = result(wide);

  const h1s = [...document.querySelectorAll("h1")].filter(visible);
  out["one-h1"] = { ...result(h1s.length === 1 ? [] : h1s.map(describe)), detail: `${h1s.length} visible h1` };
  const primaries = [...document.querySelectorAll('[data-variant="primary"]')].filter((el) => visible(el) && !el.closest(FLOATING));
  out["one-primary"] = { ...result(primaries.length <= 1 ? [] : primaries.map(describe)), detail: `${primaries.length} primary buttons` };
  const raised = [...document.querySelectorAll("[data-raised]")].filter((el) => visible(el) && !el.closest(FLOATING));
  out["one-raised"] = { ...result(raised.length <= 1 ? [] : raised.map(describe)), detail: `${raised.length} raised in flow` };

  // Copy: separators, arrows and "AI". The user's own data (a project named "AI Engineering",
  // a fragment of a rendered message, their About text in a field) is exempt, as are code samples
  // and the values of form controls, which hold what the user typed.
  const banned = /[·│✦→]|\bAI\b/g;
  const isUserText = (text, index) =>
    (text.trim().length >= 12 && userText.some((u) => u.includes(text.trim()))) ||
    userText.some((u) => {
      for (let at = text.indexOf(u); at !== -1; at = text.indexOf(u, at + 1)) if (index >= at && index < at + u.length) return true;
      return false;
    });
  const copy = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(`script, style, noscript, template, pre, code, textarea, select, ${DEV_TOOLS}`)) continue;
    const text = node.data;
    for (const m of text.matchAll(banned)) {
      if (isUserText(text, m.index)) continue;
      copy.push(`"${m[0]}" in ${describe(node.parentElement)}`);
      break;
    }
  }
  out["copy"] = result(copy);

  // Inherited styles are reported once, at the element that introduces them.
  const uppercase = [];
  const geist = [];
  const tiny = [];
  for (const el of [de, document.body, ...all]) {
    const style = getComputedStyle(el);
    const parent = el.parentElement && getComputedStyle(el.parentElement);
    if (style.textTransform === "uppercase" && parent?.textTransform !== "uppercase") uppercase.push(describe(el));
    if (/geist/i.test(style.fontFamily) && !/geist/i.test(parent?.fontFamily ?? "")) geist.push(`${describe(el)}: ${style.fontFamily}`);
    const ownText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.data.trim());
    if (ownText && parseFloat(style.fontSize) < 11 && visible(el)) tiny.push(`${describe(el)} at ${style.fontSize}`);
  }
  out["uppercase"] = result(uppercase);
  out["no-geist"] = result(geist);
  out["min-font-size"] = result(tiny);

  if (mobile) {
    // A row's visible ⋯ is 32×44 (§3.9): a menu trigger, or one marked data-touch="row-more".
    const rowMore = (el, r) => el.matches('[aria-haspopup="menu"], [data-touch="row-more"]') && r.width >= 31.5 && r.height >= 43.5;
    const small = [...document.querySelectorAll("[data-touch]")]
      .filter(visible)
      .map((el) => [el, el.getBoundingClientRect()])
      .filter(([el, r]) => (r.width < 43.5 || r.height < 43.5) && !rowMore(el, r))
      .map(([el, r]) => `${describe(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    out["touch-targets"] = result(small);
    const fields = [...document.querySelectorAll("input, textarea, select")]
      .filter((el) => visible(el) && !/^(checkbox|radio|range|color|file|hidden|button|submit|reset|image)$/.test(el.type))
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
      .map((el) => `${describe(el)} at ${getComputedStyle(el).fontSize}`);
    out["input-font-size"] = result(fields);
  }

  const title = document.title;
  const titled = / – Personal OS$/.test(title) && !title.startsWith(" ") ? true : /^\d+:\d{2}(?::\d{2})? \S/.test(title);
  out["document-title"] = { ...result(titled ? [] : [title || "(empty)"]), detail: title };

  if (foldRoute) {
    const row = document.querySelector("[data-fold]");
    const bottom = row?.getBoundingClientRect().bottom;
    const fails = !row ? ["no [data-fold] element (first Up next row)"] : bottom > innerHeight ? [`${describe(row)} ends at ${Math.round(bottom)}px`] : [];
    out["fold"] = { ...result(fails), detail: row ? `first Up next row ends at ${Math.round(bottom)}px of ${innerHeight}px` : "missing" };
  }

  if (noKey) {
    const live = [...document.querySelectorAll("[data-ask]")].filter((el) => !el.matches(":disabled") && el.getAttribute("aria-disabled") !== "true");
    out["ask-disabled"] = result(live.map(describe));
  }

  return { out, accent: getComputedStyle(de).getPropertyValue("--accent"), title };
}

// ---------- Text contrast (every viewport) ----------

/**
 * WCAG 2.x 1.4.3 over the rendered page (§2.1): every visible text run, and every placeholder on
 * show, is at least 4.5:1 against what is painted behind it, 3:1 when large (24px, or 18.66px
 * bold). Behind is the element's own background and its ancestors', composited down to the first
 * opaque one; alpha and opacity fade the text into it. Exempt, as WCAG exempts them: inactive
 * controls (disabled, aria-disabled, inert), decoration (aria-hidden text in --fg-4, the
 * decoration token, or with no letter or digit, like a breadcrumb's "/"), visually hidden text
 * (.sr-only), and transparent text (a highlight backdrop). Text over an image or gradient can't be
 * measured this way and is counted in the detail instead. --fg-4 anywhere else is information in
 * the decoration color, so it fails, as §2.1 says it must never be.
 */
async function contrastChecks() {
  const SAMPLE = 8;
  const DEV_TOOLS = "nextjs-portal";
  // A fade still running (a panel or a toast arriving) would read as faint text: let finite ones end.
  const finite = document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity);
  await Promise.race([Promise.all(finite.map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 1000))]);

  const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const colors = new Map();
  /** A computed CSS color as sRGB 0–255 and alpha 0–1: rgb() read exactly, any other syntax through a canvas. */
  const parse = (css) => {
    if (colors.has(css)) return colors.get(css);
    let c = null;
    const m = /^rgba?\(([^)]+)\)$/.exec(css.trim());
    if (m) {
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
      c = { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    } else if (ctx) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "rgba(0, 0, 0, 0)";
      ctx.fillStyle = css; // an unreadable value leaves it transparent
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      c = { r, g, b, a: a / 255 };
    }
    colors.set(css, c);
    return c;
  };
  const blend = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });
  const channel = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const luminance = (c) => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
  const ratio = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const rgb = (c) => `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`;
  const describe = (el) => {
    const classes = [...el.classList].slice(0, 3).join(".");
    return `${el.tagName.toLowerCase()}${classes ? `.${classes}` : ""}`;
  };

  const styles = new Map();
  const style = (el) => {
    let s = styles.get(el);
    if (!s) styles.set(el, (s = getComputedStyle(el)));
    return s;
  };
  // Below the body: the browser's canvas for the scheme (the body paints --canvas, so it is rarely reached).
  const base = matchMedia("(prefers-color-scheme: dark)").matches ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  const backgrounds = new Map();
  /** What is painted behind an element's text; null when an image or a gradient is in the way. */
  const behind = (el) => {
    if (!el) return base;
    if (backgrounds.has(el)) return backgrounds.get(el);
    const s = style(el);
    const own = parse(s.backgroundColor);
    let bg;
    if (s.backgroundImage !== "none") bg = null;
    else if (own && own.a >= 1) bg = own;
    else {
      const under = behind(el.parentElement);
      bg = under && own && own.a > 0 ? blend(own, under) : under;
    }
    backgrounds.set(el, bg);
    return bg;
  };
  const opacities = new Map();
  const opacity = (el) => {
    if (!el) return 1;
    if (!opacities.has(el)) opacities.set(el, parseFloat(style(el).opacity) * opacity(el.parentElement));
    return opacities.get(el);
  };
  const clipped = new Map();
  /** Inside a visually hidden box: .sr-only (or a responsive max-md:sr-only), a 1px clipped box. */
  const hiddenBox = (el) => {
    if (!el || el === document.body) return false;
    if (clipped.has(el)) return clipped.get(el);
    const s = style(el);
    const r = el.getBoundingClientRect();
    const hidden =
      ((r.width <= 1 || r.height <= 1) && s.overflow !== "visible" && s.display !== "contents") ||
      s.clipPath === "inset(50%)" ||
      /^rect\(0px,? 0px,? 0px,? 0px\)$/.test(s.clip) ||
      hiddenBox(el.parentElement);
    clipped.set(el, hidden);
    return hidden;
  };
  const fg4 = parse(getComputedStyle(document.documentElement).getPropertyValue("--fg-4").trim() || "transparent");
  const isFg4 = (c) => Boolean(fg4 && fg4.a > 0 && Math.abs(c.r - fg4.r) <= 1 && Math.abs(c.g - fg4.g) <= 1 && Math.abs(c.b - fg4.b) <= 1);
  const visible = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const inactive = (el) => Boolean(el.closest(':disabled, [aria-disabled="true"], [inert]'));

  const failures = [];
  const seen = new Set();
  let checked = 0;
  let unmeasured = 0;
  let worst = null;
  /** Measures one run of text; `label` names it in a sample. */
  const measure = (el, color, text, label) => {
    const alpha = color.a * opacity(el);
    if (alpha < 0.05) return; // transparent text, such as a highlight backdrop's mirror of a field
    const bg = behind(el);
    if (!bg) {
      unmeasured++;
      return;
    }
    const s = style(el);
    const size = parseFloat(s.fontSize);
    const need = size >= 24 || (size >= 18.66 && parseFloat(s.fontWeight) >= 700) ? 3 : 4.5;
    const fg = blend({ ...color, a: alpha }, bg);
    const value = Math.round(ratio(fg, bg) * 100) / 100;
    checked++;
    if (!worst || value < worst.value) worst = { value, text };
    if (value >= need) return;
    const key = `${text}|${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    failures.push(`${label} in ${describe(el)}: ${value.toFixed(2)}:1, needs ${need} (${rgb(fg)} on ${rgb(bg)})`);
  };

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.data.replace(/\s+/g, " ").trim();
    const el = node.parentElement;
    if (!text || !el || el.closest(`script, style, noscript, template, title, ${DEV_TOOLS}`)) continue;
    if (!visible(el) || inactive(el) || hiddenBox(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) continue;
    const s = style(el);
    const color = parse(el instanceof SVGElement ? s.fill : s.color);
    if (!color) continue;
    if (el.closest('[aria-hidden="true"]') && (isFg4(color) || !/[\p{L}\p{N}]/u.test(text))) continue; // decoration
    measure(el, color, text, `"${text.slice(0, 40)}"`);
  }
  for (const field of document.querySelectorAll("input[placeholder], textarea[placeholder]")) {
    const text = field.placeholder.trim();
    if (!text || field.value || inactive(field) || !visible(field) || hiddenBox(field)) continue;
    const color = parse(getComputedStyle(field, "::placeholder").color);
    if (color) measure(field, color, text, `placeholder "${text.slice(0, 40)}"`);
  }

  const lowest = worst ? `; lowest ${worst.value.toFixed(2)}:1 "${worst.text.slice(0, 30)}"` : "";
  return {
    ok: failures.length === 0,
    count: failures.length,
    detail: `${checked} text runs measured${lowest}${unmeasured ? `; ${unmeasured} over an image or gradient not measured` : ""}`,
    samples: failures.slice(0, SAMPLE),
  };
}

// ---------- Layout and focus (desktop) ----------

/** The room a docked Assistant leaves the page, and Today's rail at 1440×900 (§3.4, §5.1). */
function layoutChecks({ height, todayFold }) {
  const ROOM = 1136; // the Board and List templates' content width at 1440 with nothing docked
  const result = (fails, detail) => ({ ok: fails.length === 0, count: fails.length, detail, samples: fails });
  const out = {};
  const dock = document.querySelector("[data-inspector][data-docked]");
  const room = document.getElementById("content")?.clientWidth ?? 0;
  const docked = Boolean(dock?.checkVisibility());
  out["dock-room"] = result(
    docked && room < ROOM ? [`the docked Assistant leaves the page ${room}px (needs ${ROOM})`] : [],
    docked ? `docked beside ${room}px of page` : "not docked",
  );
  if (todayFold) {
    const heading = document.getElementById("coming-up-title");
    const top = heading ? Math.round(heading.getBoundingClientRect().top) : null;
    // A panel pushed beside the page (?panel= at a 1440 window: 400px of a 1200px pane) leaves
    // Today under 1040px, where §5.1 folds the board into one column with Coming up after Up next,
    // so the rail and its fold apply only with nothing pushed. The docked Assistant is no excuse:
    // DOCK_AT leaves the page room for the rail beside it (dock-room).
    const pushed = [...document.querySelectorAll('[data-inspector][data-mode="push"]:not([data-docked])')].some((el) => el.checkVisibility());
    out["today-rail"] = pushed
      ? result([], `one column beside the pushed panel (${room}px of page): Coming up at ${top ?? "none"}${top === null ? "" : "px"}`)
      : result(top !== null && top >= height ? [`Coming up starts at ${top}px of ${height}px`] : [], top === null ? "no Coming up" : `Coming up at ${top}px`);
  }
  return out;
}

/** Every /tasks row whose ranked task has a reason shows one on screen (§5.2: why each task sits where it does). */
async function reasonChecks() {
  const SKIP = new Set(["already in progress", "blocked by another task", "longer than your free time"]);
  const ranked = await fetch("/api/tasks/ranked").then((r) => r.json()).catch(() => null);
  if (!Array.isArray(ranked)) return { ok: true, count: 0, detail: "no ranked list", samples: [] };
  const byId = new Map(ranked.map((t) => [String(t.id), t]));
  const missing = [];
  let expected = 0;
  for (const row of document.querySelectorAll("[data-task-row]")) {
    if (!row.checkVisibility()) continue;
    const t = byId.get(row.dataset.taskId ?? "");
    if (!t || (t.status !== "todo" && t.status !== "in_progress")) continue;
    if (!(t.reasons ?? []).some((r) => !SKIP.has(r.trim())) && !(t.reschedule_count >= 3) && !t.blocked) continue;
    expected++;
    const shown = [...row.querySelectorAll("[data-reason]")].some((el) => el.checkVisibility({ checkVisibilityCSS: true }) && el.textContent.trim());
    if (!shown) missing.push(`"${t.title.slice(0, 50)}" (${(t.reasons ?? []).join(", ")}) shows no reason`);
  }
  return { ok: missing.length === 0, count: missing.length, detail: `${expected - missing.length} of ${expected} rows with a reason show it`, samples: missing.slice(0, 8) };
}

/** Where focus is, in a form the report can read. */
function activeInfo() {
  const el = document.activeElement;
  const body = !el || el === document.body || el === document.documentElement;
  const label = el?.getAttribute?.("aria-label") ?? (el?.textContent ?? "").trim().slice(0, 40);
  return {
    body,
    inInspector: Boolean(el?.closest?.("[data-inspector]")),
    skipLink: Boolean(el?.matches?.('a[href="#content"]')),
    describe: body ? "body" : `${el.tagName.toLowerCase()}${label ? ` "${label}"` : ""}${el.closest("[data-inspector]") ? " in the Inspector" : ""}`,
  };
}

/**
 * Focus after a load (§3.4: the docked Assistant gives no focus on arrival), then one Tab: it must
 * reach "Skip to content" first. Focus goes back to the page afterwards.
 */
async function focusChecks(cdp) {
  const result = (fails, detail) => ({ ok: fails.length === 0, count: fails.length, detail, samples: fails });
  const out = {};
  const before = await evaluate(cdp, activeInfo, {});
  out["focus-on-load"] = result(before.inInspector ? [`focus starts on ${before.describe}`] : [], `focus on ${before.describe}`);
  if (before.body) {
    const key = { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 };
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    const after = await evaluate(cdp, activeInfo, {});
    out["first-tab"] = result(after.skipLink ? [] : [`the first Tab lands on ${after.describe}`], `first Tab: ${after.describe}`);
    await cdp.send("Runtime.evaluate", { expression: "document.activeElement && document.activeElement.blur()" });
  }
  return out;
}

// ---------- Accessible names (from Chrome's accessibility tree) ----------

async function unnamedControls(cdp) {
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const unnamed = nodes.filter((n) => !n.ignored && CONTROL_ROLES.has(n.role?.value) && !String(n.name?.value ?? "").trim());
  const samples = [];
  for (const n of unnamed.slice(0, SAMPLES)) {
    let html = `${n.role.value} (no DOM node)`;
    if (n.backendDOMNodeId) {
      const { object } = await cdp.send("DOM.resolveNode", { backendNodeId: n.backendDOMNodeId });
      const { result } = await cdp.send("Runtime.callFunctionOn", {
        objectId: object.objectId,
        functionDeclaration: "function () { return this.outerHTML.replace(/\\s+/g, ' ').slice(0, 160); }",
        returnByValue: true,
      });
      html = `${n.role.value}: ${result.value}`;
    }
    samples.push(html);
  }
  return { ok: unnamed.length === 0, count: unnamed.length, samples };
}

// ---------- Capture ----------

async function captureOne(cdp, net, capture, { base, route, viewport, theme, noKey, panel, userText, outDir, timeout }) {
  const c = { http: [], chatPosts: [], exceptions: [], notes: [], seed: route === "/" };
  capture.current = c;
  const { width, height, mobile } = viewport;
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: theme },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });

  const started = Date.now();
  net.reset();
  const loaded = cdp.once("Page.loadEventFired", timeout);
  const url = new URL(base + route);
  if (panel) url.searchParams.set("panel", panel);
  const nav = await cdp.send("Page.navigate", { url: url.href });
  const assertions = {};
  if (nav.errorText) {
    assertions["navigation"] = { ok: false, count: 1, samples: [nav.errorText] };
  } else {
    await loaded;
    // Hydrated (AppShell publishes --dock-h), so focus, the dock and the rows are the client's.
    await cdp.send("Runtime.evaluate", {
      expression: `new Promise((r) => { const t = Date.now(); (function wait() { if (document.documentElement.style.getPropertyValue("--dock-h") || Date.now() - t > ${timeout}) r(); else setTimeout(wait, 50); })(); })`,
      awaitPromise: true,
    });
    const settled = await net.idle(500, timeout);
    await cdp.send("Runtime.evaluate", {
      expression: "document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))",
      awaitPromise: true,
    });
    await sleep(350); // skeletons hold for at least 300ms (§3.11)
    if (!settled) c.notes.push(`network still busy after ${timeout}ms`);

    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    const png = Buffer.from(data, "base64");
    const file = `${slug(route)}${panel ? `-panel-${slug(panel)}` : ""}-${width}-${theme}.png`;
    writeFileSync(path.join(outDir, file), png);
    c.screenshot = file;

    const args = { userText, width, mobile, foldRoute: route === "/" && width === 1440 && height === 900, noKey };
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
      expression: `(${pageChecks.toString()})(${JSON.stringify(args)})`,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(`Page checks threw: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    const page = result.value;
    Object.assign(assertions, page.out);
    c.title = page.title;

    assertions["accessible-names"] = await unnamedControls(cdp);
    assertions["text-contrast"] = await evaluate(cdp, contrastChecks, {});

    const rgb = parseColor(page.accent) ?? parseColor(ACCENT[theme]);
    const share = accentShare(png, rgb);
    assertions["accent-share"] = {
      ok: share < ACCENT_MAX_SHARE,
      count: share < ACCENT_MAX_SHARE ? 0 : 1,
      detail: `${(share * 100).toFixed(2)}% of pixels within ${ACCENT_TOLERANCE} of rgb(${rgb.join(", ")})`,
      samples: [],
    };

    if (!mobile) {
      Object.assign(assertions, await evaluate(cdp, layoutChecks, { height, todayFold: args.foldRoute }));
      if (route === "/tasks") assertions["tasks-reasons"] = await evaluate(cdp, reasonChecks, {});
      // An Inspector opened from the URL takes focus by design (§3.4).
      if (!panel) Object.assign(assertions, await focusChecks(cdp));
    }
  }
  assertions["http-errors"] = { ok: c.http.length === 0, count: c.http.length, samples: c.http.slice(0, SAMPLES) };
  assertions["exceptions"] = { ok: c.exceptions.length === 0, count: c.exceptions.length, samples: c.exceptions.slice(0, SAMPLES) };
  assertions["no-chat-post"] = { ok: c.chatPosts.length === 0, count: c.chatPosts.length, samples: c.chatPosts.slice(0, SAMPLES) };
  capture.current = null;

  const failed = Object.entries(assertions).filter(([, a]) => !a.ok).map(([id]) => id);
  return {
    route,
    width,
    height,
    theme,
    mobile,
    seeded: c.seed,
    ok: failed.length === 0,
    failed,
    title: c.title ?? null,
    screenshot: c.screenshot ?? null,
    ms: Date.now() - started,
    assertions,
    notes: c.notes.slice(0, SAMPLES * 2),
  };
}

const slug = (route) => route.replace(/^\/+/, "").replace(/[^a-z0-9]+/gi, "_").replace(/_+$/, "") || "today";

// ---------- Setup and run ----------

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

/** Strings the user authored, which may legitimately contain "AI" or an arrow. */
async function collectUserText(base) {
  const values = [];
  const walk = (v) => {
    if (typeof v === "string") values.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const table of USER_TABLES) walk(await getJson(`${base}/api/data/${table}`).catch(() => []));
  walk((await getJson(`${base}/api/chat`).catch(() => [])).map?.((m) => m.content) ?? []);
  const profile = (await getJson(`${base}/api/profile`).catch(() => null))?.profile;
  walk([profile?.name, profile?.about]);
  const banned = /[·│✦→]|\bAI\b/;
  return [...new Set(values.flatMap((v) => v.split(/\n+/)).map((v) => v.trim()).filter((v) => banned.test(v)))];
}

async function resolveRoutes(base, routes) {
  const resolved = [];
  for (const route of routes) {
    if (!route.includes("[id]")) {
      resolved.push(route);
      continue;
    }
    const projects = await getJson(`${base}/api/data/projects`).catch(() => []);
    if (projects[0]) resolved.push(route.replace("[id]", String(projects[0].id)));
    else console.error(`Skipping ${route}: no projects in the database.`);
  }
  return resolved;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const status = await getJson(`${opts.base}/api/shell`)
    .catch(() => getJson(`${opts.base}/api/status`))
    .catch(() => null);
  if (!status) throw new Error(`No server at ${opts.base}. Start the sample-data server first.`);
  const noKey = opts.simulateNoKey || status.hasApiKey === false;
  const routes = await resolveRoutes(opts.base, opts.routes);
  const userText = await collectUserText(opts.base);
  mkdirSync(opts.out, { recursive: true });

  const chrome = await launchChrome(opts.chrome);
  const quit = () => chrome.stop().then(() => process.exit(130));
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);

  const cdp = await connect(chrome.wsUrl);
  const capture = { current: null };
  const net = trackNetwork(cdp, capture);
  cdp.on("Runtime.exceptionThrown", ({ exceptionDetails: d }) =>
    capture.current?.exceptions.push((d.exception?.description ?? d.text ?? "").split("\n")[0].slice(0, 300)),
  );
  cdp.on("Runtime.consoleAPICalled", ({ type, args }) => {
    if (type === "error") capture.current?.notes.push(`console.error: ${args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300)}`);
  });
  await Promise.all(["Page.enable", "Runtime.enable", "Network.enable", "DOM.enable", "Accessibility.enable"].map((m) => cdp.send(m)));
  // A headless page is never the focused window; the focus checks need Tab to move as it would.
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await interceptApi(cdp, capture, opts);

  const report = {
    base: opts.base,
    chrome: chrome.version,
    startedAt: new Date().toISOString(),
    hasApiKey: !noKey,
    simulatedNoKey: opts.simulateNoKey,
    panel: opts.panel || null,
    matrix: { routes, viewports: opts.viewports, themes: opts.themes },
    userTextExemptions: userText,
    summary: null,
    captures: [],
  };
  const reportFile = path.join(opts.out, "report.json");
  const total = routes.length * opts.viewports.length * opts.themes.length;
  const mode = [noKey && (opts.simulateNoKey ? "simulated no API key" : "no API key"), opts.panel && `panel ${opts.panel}`].filter(Boolean).join(", ");
  console.log(`Auditing ${total} captures of ${opts.base}${mode ? ` (${mode})` : ""} into ${opts.out}`);

  try {
    for (const viewport of opts.viewports) {
      for (const theme of opts.themes) {
        for (const route of routes) {
          const result = await captureOne(cdp, net, capture, { ...opts, route, viewport, theme, noKey, userText, outDir: opts.out });
          report.captures.push(result);
          const label = `${route} ${viewport.width} ${theme}`.padEnd(32);
          console.log(`${result.ok ? "pass" : "FAIL"}  ${label}${result.failed.join(", ")}`);
          writeFileSync(reportFile, JSON.stringify(report, null, 2));
        }
      }
    }
  } finally {
    cdp.close();
    await chrome.stop();
  }

  const byAssertion = {};
  for (const c of report.captures) for (const id of c.failed) byAssertion[id] = (byAssertion[id] ?? 0) + 1;
  const failed = report.captures.filter((c) => !c.ok).length;
  report.finishedAt = new Date().toISOString();
  report.summary = { captures: report.captures.length, passed: report.captures.length - failed, failed, failuresByAssertion: byAssertion };
  writeFileSync(reportFile, JSON.stringify(report, null, 2));

  console.log(`\n${report.summary.passed} of ${report.summary.captures} captures passed.`);
  for (const [id, n] of Object.entries(byAssertion).sort((a, b) => b[1] - a[1])) console.log(`  ${id.padEnd(20)} failed in ${n}`);
  console.log(`Report: ${reportFile}`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((err) => {
  console.error(`design-audit: ${err.message}`);
  process.exit(2);
});
