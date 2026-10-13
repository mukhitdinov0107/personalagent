import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import os from "node:os";
import { hasAppToken } from "./app-token";

/*
 * The request guard src/proxy.ts runs in front of every route (README, "Security"):
 *
 * 1. Host. Without a passcode the app answers only to loopback names (localhost, 127.0.0.1,
 *    [::1]), so a DNS-rebinding page that points its own name at 127.0.0.1 gets nothing. In LAN
 *    mode it also answers to IP addresses, .local names, this computer's name and the names in
 *    PERSONAL_OS_LAN_HOSTS, never to a website's own name, so no website reaches even /unlock.
 * 2. Cross-site writes. A POST, PUT, PATCH or DELETE to /api (or to the unlock form) must come from
 *    the app's own origin. Browsers send Origin with every such request, so a page on another site
 *    is refused even with a CORS-simple text/plain or form body that skips the preflight. A request
 *    with no Origin (curl, a script on this machine) passes only with a JSON body or none.
 * 3. LAN mode (PERSONAL_OS_PASSCODE set, `npm run start:lan`). Every request needs the unlock
 *    cookie, an HMAC of the passcode set by the /unlock form (httpOnly, SameSite=Strict). Until
 *    then pages redirect to /unlock and the API answers 401. A new passcode signs everyone out.
 *    The one exception is a read of the calendar feed's private address (FEED_PATH), whose secret
 *    token is its key, so a phone's calendar app can subscribe.
 * 4. The Mac app. It runs beside the server and has no passcode to type, so in LAN mode a request
 *    addressed to a loopback name (localhost, 127.0.0.1) that carries the app token (lib/app-token:
 *    a secret in a file only this computer's user can read, sent as a Bearer header or the pos_app
 *    cookie) passes step 3 as if unlocked, and its GET /unlock goes straight on to `next`. Sent to
 *    a network name (192.168.1.20:3100) the same token is refused, so a browser on another device
 *    gets nothing from it. Steps 1 and 2 still apply.
 *
 * guard() returns the response that ends the request, or null to let it through.
 */

export const UNLOCK_PATH = "/unlock";
export const UNLOCK_COOKIE = "pos_unlock";
const UNLOCK_DAYS = 90;

/** Fetched without the cookie (the manifest is fetched credentials-free), so never gated. */
const PUBLIC_PATHS = new Set(["/manifest.webmanifest", "/icon.svg", "/apple-icon.png", "/icon-192.png", "/icon-512.png", "/favicon.ico"]);

/**
 * The calendar export's private address, /api/calendar/feed/<43-character token> (lib/feed-token):
 * a calendar app on a phone fetches it without the unlock cookie, so in LAN mode a read of exactly
 * this shape of path passes the passcode step, and the route answers only to the current token.
 * Host checks still apply. Every other path, the plain /api/calendar/feed included, stays locked.
 */
export const FEED_PATH = /^\/api\/calendar\/feed\/[A-Za-z0-9_-]{43}$/;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const passcode = () => process.env.PERSONAL_OS_PASSCODE?.trim() || null;

// ---------- Host and origin ----------

function hostname(host: string): string | null {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** localhost, *.localhost, 127.0.0.0/8 or [::1]: names only this machine can be reached by. */
export function isLoopbackHost(host: string): boolean {
  const name = hostname(host);
  return !!name && (name === "localhost" || name.endsWith(".localhost") || /^127(?:\.\d{1,3}){3}$/.test(name) || name === "[::1]");
}

/**
 * A name a device on the network reaches this computer by in LAN mode: an IP address, a .local
 * (Bonjour) name, this computer's own name, or one listed in PERSONAL_OS_LAN_HOSTS (a Tailscale
 * name, say). A DNS-rebinding page's Host is a name its website controls, which is none of these.
 */
export function isLanHost(host: string): boolean {
  const name = hostname(host);
  if (!name) return false;
  if (isLoopbackHost(host) || isIP(name.replace(/^\[(.*)\]$/, "$1")) || name.endsWith(".local")) return true;
  const own = os.hostname().toLowerCase().replace(/\.local$/, "");
  const listed = (process.env.PERSONAL_OS_LAN_HOSTS ?? "").split(",").map((h) => hostname(h.trim()));
  return name === own || listed.includes(name);
}

/** Is `origin` (an Origin header) the origin the request was addressed to (its Host header)? */
export function isSameOrigin(origin: string, host: string): boolean {
  try {
    const o = new URL(origin);
    return (o.protocol === "http:" || o.protocol === "https:") && o.host === new URL(`http://${host}`).host;
  } catch {
    return false; // Includes Origin: null (sandboxed frames, opaque redirects).
  }
}

const isJsonType = (type: string) => type === "application/json" || type.endsWith("+json");

/** Why a state-changing request can't be trusted to come from the app itself, or null when it can. */
export function crossSiteReason(headers: Headers): string | null {
  const host = headers.get("host") ?? "";
  if (headers.get("sec-fetch-site") === "cross-site") return "cross-site";
  const origin = headers.get("origin");
  if (origin !== null) return isSameOrigin(origin, host) ? null : "foreign origin";
  const type = (headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  return type === "" || isJsonType(type) ? null : "no origin";
}

// ---------- The unlock cookie ----------

const tokenFor = (secret: string) => createHmac("sha256", secret).update("personal-os unlock v1").digest();

function cookieValue(headers: Headers, name: string): string | null {
  for (const part of (headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/** Does the request carry a valid unlock cookie for `secret`? Compared in constant time. */
export function isUnlocked(headers: Headers, secret: string): boolean {
  const value = cookieValue(headers, UNLOCK_COOKIE);
  if (!value) return false;
  const given = Buffer.from(value, "base64url");
  const expected = tokenFor(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The Set-Cookie value that unlocks this browser. Secure only over https: LAN mode is plain http. */
export function unlockCookie(secret: string, secure: boolean): string {
  const value = tokenFor(secret).toString("base64url");
  return `${UNLOCK_COOKIE}=${value}; Path=/; Max-Age=${UNLOCK_DAYS * 86400}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}

/** Passcodes compared in constant time, whatever their lengths. */
function passcodeMatches(given: string, secret: string): boolean {
  const key = "personal-os passcode";
  return timingSafeEqual(createHmac("sha256", key).update(given).digest(), createHmac("sha256", key).update(secret).digest());
}

// Wrong passcodes: five a minute in all, so guessing a passcode from the network takes forever.
const FAILURE_WINDOW_MS = 60_000;
const MAX_FAILURES = 5;
const failures = { since: 0, count: 0 };

export function resetUnlockAttempts() {
  failures.since = 0;
  failures.count = 0;
}

function throttled(now: number): boolean {
  if (now - failures.since > FAILURE_WINDOW_MS) resetUnlockAttempts();
  return failures.count >= MAX_FAILURES;
}

function recordFailure(now: number) {
  if (!failures.count) failures.since = now;
  failures.count++;
}

const HERE = "http://personal-os.invalid";

/**
 * Where to go after unlocking: a path on this app, never another site. A browser drops tabs and
 * line breaks from a URL and reads "\" as "/", so "/<tab>/evil.example" means "//evil.example":
 * the path is resolved the way a browser resolves it and kept only if it stays on this app.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next?.startsWith("/") || /[\u0000- \u007f\\]/.test(next)) return "/";
  let url: URL;
  try {
    url = new URL(next, HERE);
  } catch {
    return "/";
  }
  if (url.origin !== HERE || url.pathname.startsWith("//") || url.pathname === UNLOCK_PATH) return "/";
  return url.pathname + url.search + url.hash;
}

// ---------- Responses ----------

const isApi = (pathname: string) => pathname === "/api" || pathname.startsWith("/api/");

/**
 * Why the guard ended a request, in the words of docs/DESIGN.md §6: what happened (the page's
 * heading) and what to do instead. A refused device sees it too, so it never names an environment
 * variable or a command (§6 rule 8): setup steps live in the README and the start:lan output.
 */
type Refusal = { title: string; detail: string };

const REFUSALS = {
  onlyHere: { title: "Personal OS only answers on this computer", detail: "To open it from another device, start it in LAN mode." },
  unknownName: {
    title: "Personal OS doesn't answer to this name",
    detail: "Open it by the address your computer showed when LAN mode started, which also says how to allow another name.",
  },
  crossSite: { title: "This request came from another site", detail: "Personal OS refused it, so nothing changed." },
  locked: { title: "Personal OS is locked", detail: "Reload the page and enter the passcode." },
} satisfies Record<string, Refusal>;

/** The API gets both sentences as its JSON error; a page gets them as a heading and a line, like the unlock page. */
function refuse(status: number, { title, detail }: Refusal, api: boolean): Response {
  if (api) return Response.json({ error: `${title}. ${detail}` }, { status, headers: { "Cache-Control": "no-store" } });
  return proxyPage("Personal OS", `<h1>${escapeHtml(title)}</h1>\n<p>${escapeHtml(detail)}</p>`, status);
}

/**
 * A 303 to a path on this app; anything that would leave it goes to Today instead. That includes a
 * path starting "//": Next shortens a same-origin Location to its path, and "//evil.example" is a link.
 */
function redirect(to: string, base: string, headers: Record<string, string> = {}): Response {
  const url = new URL(to, base);
  const location = url.origin === new URL(base).origin && !url.pathname.startsWith("//") ? url : new URL("/", base);
  return new Response(null, { status: 303, headers: { Location: location.toString(), "Cache-Control": "no-store", ...headers } });
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * A page the proxy serves itself (the unlock page, a refusal): plain HTML, so nothing of the app
 * (its shell, data or scripts) loads. It mirrors the design tokens (docs/DESIGN.md §2) and works
 * with no JavaScript at all. `main` is trusted markup: escape anything that came with the request.
 */
function proxyPage(title: string, main: string, status: number): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#F3F3F1" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#141413" media="(prefers-color-scheme: dark)">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-icon.png">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; --canvas:#F3F3F1; --field:#FFFFFF; --edge:#8A8983; --fg:#1C1C1A; --fg-2:#4A4944; --fg-3:#65645E;
    --bad:#C1352B; --accent:#1C66C9; --primary:#1C1C1A; --on-primary:#FFFFFF; }
  @media (prefers-color-scheme: dark) { :root { --canvas:#141413; --field:#1F1F1E; --edge:#706F69; --fg:#EDEDEA; --fg-2:#B4B3AD;
    --fg-3:#9A9993; --bad:#F06C64; --accent:#5CA4F5; --primary:#EDEDEA; --on-primary:#141413; } }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: var(--canvas); color: var(--fg);
    font: 14px/20px -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, Roboto, "Helvetica Neue", Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
    padding: max(24px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); }
  main { width: 100%; max-width: 360px; }
  svg { display: block; margin-bottom: 16px; }
  h1 { margin: 0 0 6px; font-size: 20px; line-height: 26px; font-weight: 600; letter-spacing: -0.012em; }
  p { margin: 0; color: var(--fg-2); }
  form { margin-top: 24px; display: flex; flex-direction: column; }
  label { margin-bottom: 6px; font-size: 12px; line-height: 16px; font-weight: 500; color: var(--fg-2); }
  input { height: 44px; width: 100%; border: 1px solid var(--edge); border-radius: 6px; padding: 0 10px; background: var(--field);
    color: var(--fg); font: inherit; font-size: 16px; line-height: 22px; outline: none; caret-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .note { margin-top: 4px; font-size: 12px; line-height: 16px; color: var(--fg-3); }
  .error { margin-top: 4px; font-size: 12px; line-height: 16px; color: var(--bad); }
  button { margin-top: 16px; height: 44px; border: 0; border-radius: 6px; background: var(--primary); color: var(--on-primary);
    font: inherit; font-size: 15px; font-weight: 500; cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
</head>
<body>
<main>
<svg aria-hidden="true" width="28" height="28" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="#141413"/><circle cx="16" cy="16" r="9" fill="none" stroke="#B4B3AD" stroke-width="2"/><rect x="6" y="14.75" width="20" height="2.5" rx="1.25" fill="#5CA4F5"/></svg>
${main}
</main>
</body>
</html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

/** The unlock page: nothing of the app loads before the passcode. */
export function lockPage({ next, error, status = 200 }: { next: string; error?: string; status?: number }): Response {
  const main = `<h1>Enter the passcode</h1>
<p>Personal OS is open to devices on your network, so each one unlocks with the passcode once.</p>
<form method="post" action="${UNLOCK_PATH}">
<input type="hidden" name="next" value="${escapeHtml(next)}">
<label for="passcode">Passcode</label>
<input id="passcode" name="passcode" type="password" autocomplete="current-password" required autofocus${
    error ? ` aria-invalid="true" aria-describedby="passcode-error"` : ""
  }>
${error ? `<p id="passcode-error" class="error" role="alert">${escapeHtml(error)}</p>` : `<p class="note">This device stays unlocked for ${UNLOCK_DAYS} days.</p>`}
<button type="submit">Unlock this device</button>
</form>`;
  return proxyPage("Unlock – Personal OS", main, status);
}

async function unlock(request: Request, secret: string, secure: boolean): Promise<Response> {
  const form = await request.formData().catch(() => null);
  const given = form?.get("passcode");
  const rawNext = form?.get("next");
  const next = safeNext(typeof rawNext === "string" ? rawNext : null);
  const now = Date.now();
  if (throttled(now)) return lockPage({ next, error: "Too many tries. Wait a minute, then try again.", status: 429 });
  if (typeof given !== "string" || !passcodeMatches(given, secret)) {
    recordFailure(now);
    return lockPage({ next, error: "That passcode didn't match. Try again.", status: 401 });
  }
  resetUnlockAttempts();
  return redirect(next, request.url, { "Set-Cookie": unlockCookie(secret, secure) });
}

// ---------- The guard ----------

export async function guard(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const { pathname } = url;
  const api = isApi(pathname);
  const host = request.headers.get("host");
  const secret = passcode();

  // 1. Only names that reach this computer: loopback without a passcode, network names in LAN mode.
  if (!secret && host !== null && !isLoopbackHost(host)) return refuse(403, REFUSALS.onlyHere, api);
  if (secret && host !== null && !isLanHost(host)) return refuse(403, REFUSALS.unknownName, api);

  // 2. State changes only from the app's own pages.
  const writes = !SAFE_METHODS.has(request.method.toUpperCase());
  if (writes && (api || pathname === UNLOCK_PATH) && crossSiteReason(request.headers))
    return refuse(403, REFUSALS.crossSite, api);

  // 3. LAN mode: the passcode, or (4) the Mac app's token on this computer.
  const app = () => host !== null && isLoopbackHost(host) && hasAppToken(request.headers);
  if (pathname === UNLOCK_PATH) {
    if (!secret) return redirect("/", request.url);
    const secure = url.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
    if (writes) return unlock(request, secret, secure);
    const next = safeNext(url.searchParams.get("next"));
    return isUnlocked(request.headers, secret) || app() ? redirect(next, request.url) : lockPage({ next });
  }
  if (!secret || PUBLIC_PATHS.has(pathname) || (!writes && FEED_PATH.test(pathname)) || isUnlocked(request.headers, secret) || app()) return null;
  if (api || writes) return refuse(401, REFUSALS.locked, api);
  return redirect(`${UNLOCK_PATH}?next=${encodeURIComponent(pathname + url.search)}`, request.url);
}
