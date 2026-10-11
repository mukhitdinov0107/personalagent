import "./setup";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { test } from "node:test";
import { checkFeed, syncErrorSentence } from "../src/lib/calendar";
import { db } from "../src/lib/db";
import { guard, isLanHost, isLoopbackHost, isSameOrigin, resetUnlockAttempts, safeNext, UNLOCK_COOKIE, unlockCookie } from "../src/lib/guard";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES, readJson, toId, uploadHeaders } from "../src/lib/http";
import { BLOCKED_ADDRESS, fetchPublicText, isPrivateAddress, TOO_LARGE, UNSUPPORTED_ADDRESS } from "../src/lib/net";
import { getDocument, importSyllabus } from "../src/lib/syllabus";

// Oct 10 2026 audit, security cluster: the Origin/CSRF proxy, upload serving, the feed SSRF guard,
// security headers, 400s for malformed requests, and LAN mode behind a passcode.

// Next's server modules read globalThis.AsyncLocalStorage when they load (next start sets it), so
// anything that imports next/server is loaded after this, with a dynamic import.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

/** Runs a route handler where connection() resolves, as it does inside a real request. */
async function inRequest<T>(fn: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  return workAsyncStorage.run({ forceStatic: true, route: "/test" } as never, fn);
}

const APP = "http://127.0.0.1:3100";

function req(pathname: string, init: { method?: string; headers?: Record<string, string>; body?: BodyInit } = {}) {
  return new Request(`${APP}${pathname}`, {
    method: init.method ?? "GET",
    headers: { host: "127.0.0.1:3100", ...init.headers },
    body: init.body,
  });
}

/** A local HTTP server for the feed tests; counts every request that reaches it. */
async function serve(handler: http.RequestListener) {
  let hits = 0;
  const server = http.createServer((rq, rs) => {
    hits++;
    handler(rq, rs);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { base: `http://127.0.0.1:${port}`, port, hits: () => hits, close: () => new Promise<void>((r) => server.close(() => r())) };
}

async function withPrivateFeeds<T>(fn: () => Promise<T>): Promise<T> {
  process.env.PERSONAL_OS_ALLOW_PRIVATE_FEEDS = "1";
  try {
    return await fn();
  } finally {
    delete process.env.PERSONAL_OS_ALLOW_PRIVATE_FEEDS;
  }
}

async function withPasscode<T>(passcode: string, fn: () => Promise<T>): Promise<T> {
  process.env.PERSONAL_OS_PASSCODE = passcode;
  resetUnlockAttempts();
  try {
    return await fn();
  } finally {
    delete process.env.PERSONAL_OS_PASSCODE;
    resetUnlockAttempts();
  }
}

// ---------- security-1, assistant-7: cross-site writes ----------

test("security-1: a cross-site text/plain POST to the API is refused before any handler runs", async () => {
  const evil = req("/api/data/tasks", {
    method: "POST",
    headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site", "content-type": "text/plain;charset=UTF-8" },
    body: JSON.stringify({ title: "CSRF probe task" }),
  });
  const res = await guard(evil);
  assert.equal(res?.status, 403);
  assert.match((await res!.json()).error, /another site/);

  // The same request from the app's own page goes through, on every loopback name.
  for (const host of ["127.0.0.1:3100", "localhost:3100", "[::1]:3100"]) {
    const own = new Request(`http://${host}/api/data/tasks`, {
      method: "POST",
      headers: { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(await guard(own), null, host);
  }
});

test("assistant-7: every way a foreign page can send a write is refused; tools without Origin need JSON", async () => {
  const write = (headers: Record<string, string>, method = "POST", pathname = "/api/chat") => guard(req(pathname, { method, headers, body: method === "DELETE" ? undefined : "{}" }));
  // Another local app (homeos on :3000) is a different origin even though it is same-site.
  assert.equal((await write({ origin: "http://127.0.0.1:3000", "sec-fetch-site": "same-site", "content-type": "text/plain" }))?.status, 403);
  // Sandboxed frames and opaque redirects send Origin: null.
  assert.equal((await write({ origin: "null", "content-type": "application/json" }))?.status, 403);
  // Sec-Fetch-Site alone is enough to refuse.
  assert.equal((await write({ "sec-fetch-site": "cross-site", "content-type": "application/json" }))?.status, 403);
  // No Origin (curl, scripts): a form or text body is refused, JSON or no body passes.
  assert.equal((await write({ "content-type": "text/plain" }))?.status, 403);
  assert.equal((await write({ "content-type": "multipart/form-data; boundary=x" }, "POST", "/api/syllabus"))?.status, 403);
  assert.equal((await write({ "content-type": "application/x-www-form-urlencoded" }, "POST", "/api/pending/1"))?.status, 403);
  assert.equal(await write({ "content-type": "application/json" }), null);
  assert.equal(await write({}, "DELETE", "/api/data/tasks/1"), null);
  // Every write method is covered, and only writes: reads stay open to the app (CORS keeps them private).
  for (const method of ["PUT", "PATCH", "DELETE"]) assert.equal((await write({ origin: "https://evil.example" }, method, "/api/data/tasks/1"))?.status, 403, method);
  assert.equal(await guard(req("/api/data/tasks", { headers: { origin: "https://evil.example" } })), null);
});

test("security-1: the proxy is wired to the guard, and only static build files skip it", async () => {
  const { NextRequest } = await import("next/server");
  const testing = (await import("next/experimental/testing/server")) as Record<string, unknown>;
  // Named for proxy in the docs; this release still ships the middleware name.
  const doesMatch = (testing.unstable_doesProxyMatch ?? testing.unstable_doesMiddlewareMatch) as (o: { config: unknown; url: string }) => boolean;
  const { proxy, config } = await import("../src/proxy");
  for (const url of ["/", "/tasks", "/api/data/tasks", "/api/chat", "/unlock", "/manifest.webmanifest"]) assert.equal(doesMatch({ config, url }), true, url);
  for (const url of ["/_next/static/chunks/main.js", "/_next/image"]) assert.equal(doesMatch({ config, url }), false, url);

  const evil = new NextRequest(`${APP}/api/seed`, { method: "POST", headers: { host: "127.0.0.1:3100", origin: "https://evil.example", "content-type": "text/plain" } });
  assert.equal((await proxy(evil)).status, 403);
  const own = new NextRequest(`${APP}/api/seed`, { method: "POST", headers: { host: "127.0.0.1:3100", origin: APP } });
  assert.equal((await proxy(own)).headers.get("x-middleware-next"), "1", "passes through to the route");
});

test("security-1: without a passcode only loopback hosts are served (DNS rebinding reads nothing)", async () => {
  const rebound = new Request("http://127.0.0.1:3100/api/data/memories", { headers: { host: "attacker.example:3100" } });
  assert.equal((await guard(rebound))?.status, 403);
  const page = await guard(new Request("http://127.0.0.1:3100/", { headers: { host: "192.168.1.20:3100" } }));
  assert.equal(page?.status, 403);
  // Says to start LAN mode without naming the command (docs/DESIGN.md §6 rule 8; tests/audit-final-security).
  assert.match(await page!.text(), /start it in LAN mode/);
  assert.equal(isLoopbackHost("localhost:3100"), true);
  assert.equal(isLoopbackHost("app.localhost"), true);
  assert.equal(isLoopbackHost("127.1:3100"), true, "WHATWG shorthand still means loopback");
  assert.equal(isLoopbackHost("0.0.0.0:3100"), false);
  assert.equal(isLoopbackHost("localhost.attacker.example"), false);
  assert.equal(isSameOrigin("http://127.0.0.1:3100", "127.0.0.1:3100"), true);
  assert.equal(isSameOrigin("http://127.0.0.1:3101", "127.0.0.1:3100"), false);
  assert.equal(isSameOrigin("file://", "127.0.0.1:3100"), false);
});

// ---------- gapfill-5: LAN mode behind a passcode ----------

test("gapfill-5: LAN mode locks pages and the API until the passcode sets an httpOnly SameSite=Strict cookie", async () => {
  await withPasscode("correct horse battery", async () => {
    const lan = (pathname: string, init: { method?: string; headers?: Record<string, string>; body?: BodyInit } = {}) =>
      req(pathname, { ...init, headers: { host: "192.168.1.20:3100", ...init.headers } });

    // Locked: a page goes to /unlock (keeping where it was going), the API says 401.
    const page = await guard(lan("/tasks?view=today"));
    assert.equal(page?.status, 303);
    assert.equal(new URL(page!.headers.get("location")!).pathname + new URL(page!.headers.get("location")!).search, "/unlock?next=%2Ftasks%3Fview%3Dtoday");
    const api = await guard(lan("/api/data/memories"));
    assert.equal(api?.status, 401);
    assert.match((await api!.json()).error, /locked/);
    // The manifest and icons are fetched without cookies, so they stay public.
    for (const p of ["/manifest.webmanifest", "/icon.svg", "/apple-icon.png", "/icon-192.png"]) assert.equal(await guard(lan(p)), null, p);

    // The unlock page itself: plain HTML, a form, no app.
    const lock = await guard(lan("/unlock?next=%2Ftasks"));
    assert.equal(lock?.status, 200);
    const html = await lock!.text();
    assert.match(html, /<form method="post" action="\/unlock">/);
    assert.match(html, /name="next" value="\/tasks"/);
    assert.match(html, /Unlock this device/);

    const post = (passcode: string, headers: Record<string, string> = {}) =>
      guard(
        lan("/unlock", {
          method: "POST",
          headers: { origin: "http://192.168.1.20:3100", "content-type": "application/x-www-form-urlencoded", ...headers },
          body: new URLSearchParams({ passcode, next: "/tasks" }).toString(),
        }),
      );
    const wrong = await post("guess");
    assert.equal(wrong?.status, 401);
    assert.match(await wrong!.text(), /didn&#39;t match/);
    // Login CSRF: another site can't post guesses either.
    assert.equal((await post("correct horse battery", { origin: "https://evil.example" }))?.status, 403);

    const right = await post("correct horse battery");
    assert.equal(right?.status, 303);
    assert.equal(new URL(right!.headers.get("location")!).pathname, "/tasks");
    const cookie = right!.headers.get("set-cookie")!;
    assert.match(cookie, new RegExp(`^${UNLOCK_COOKIE}=`));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.doesNotMatch(cookie, /correct horse/, "the cookie never carries the passcode");

    // Unlocked: everything goes through, from any host the phone uses.
    const jar = { cookie: cookie.split(";")[0] };
    assert.equal(await guard(lan("/tasks", { headers: jar })), null);
    assert.equal(await guard(lan("/api/data/memories", { headers: jar })), null);
    // Still not a way around the CSRF check.
    assert.equal((await guard(lan("/api/data/tasks", { method: "POST", headers: { ...jar, origin: "https://evil.example" } })))?.status, 403);
    // A cookie for another passcode (or a forged one) is worthless.
    assert.equal((await guard(lan("/tasks", { headers: { cookie: unlockCookie("old passcode", false).split(";")[0] } })))?.status, 303);
    assert.equal((await guard(lan("/tasks", { headers: { cookie: `${UNLOCK_COOKIE}=AAAA` } })))?.status, 303);
  });
});

test("gapfill-5: wrong passcodes are throttled, and the redirect after unlocking stays on this app", async () => {
  await withPasscode("correct horse battery", async () => {
    const attempt = (passcode: string) =>
      guard(
        req("/unlock", {
          method: "POST",
          headers: { origin: APP, "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ passcode, next: "//evil.example/steal" }).toString(),
        }),
      );
    for (let i = 0; i < 5; i++) assert.equal((await attempt(`guess ${i}`))?.status, 401);
    assert.equal((await attempt("correct horse battery"))?.status, 429, "even the right passcode waits out the window");
    resetUnlockAttempts();
    const ok = await attempt("correct horse battery");
    assert.equal(ok?.status, 303);
    assert.equal(new URL(ok!.headers.get("location")!).host, "127.0.0.1:3100", "an off-site next is ignored");
  });
  assert.equal(safeNext("/goals?x=1"), "/goals?x=1");
  assert.equal(safeNext("/tasks?view=today#now"), "/tasks?view=today#now");
  assert.equal(safeNext("/%2F/evil.example"), "/%2F/evil.example", "an encoded slash stays a path on this app");
  for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "", null, "/unlock"]) assert.equal(safeNext(bad), "/");
  // Browsers drop tabs and line breaks from URLs and read "\" as "/": each of these is //evil.example.
  for (const bad of ["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/ /evil.example", "\t//evil.example", "/.//evil.example", "/x/..//evil.example", "/./\\evil.example", "/unlock?next=/"])
    assert.equal(safeNext(bad), "/", JSON.stringify(bad));
  // Without a passcode there is nothing to unlock.
  assert.equal((await guard(req("/unlock")))?.status, 303);
});

test("gapfill-5: no next sends an unlocked device off the app, before or after the passcode", async () => {
  await withPasscode("correct horse battery", async () => {
    // Next shortens a same-origin Location to its path before sending it, so check that form too:
    // "http://app//evil.example" would go out as "//evil.example".
    const { getRelativeURL } = await import("next/dist/shared/lib/router/utils/relativize-url");
    const phishing = ["/\t/evil.example/phish", "/\n/evil.example/phish", "/\r/evil.example/phish", "/.//evil.example/phish", "/x/..//evil.example", "/\\/evil.example/phish"];
    const stays = (res: Response | null, label: string) => {
      assert.equal(res?.status, 303, label);
      const location = res!.headers.get("location")!;
      assert.equal(new URL(location, APP).origin, APP, label);
      assert.equal(getRelativeURL(location, `${APP}/unlock`), "/", label);
    };
    // POST /unlock with the right passcode.
    for (const next of phishing) {
      resetUnlockAttempts();
      const res = await guard(
        req("/unlock", {
          method: "POST",
          headers: { origin: APP, "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ passcode: "correct horse battery", next }).toString(),
        }),
      );
      stays(res, `POST ${JSON.stringify(next)}`);
    }
    // GET /unlock from a device that is already unlocked, with the next percent-encoded in the link.
    const jar = { cookie: unlockCookie("correct horse battery", false).split(";")[0] };
    for (const query of ["/%09/evil.example/phish", "/%0A/evil.example/phish", "/%0D/evil.example/phish", "%2F%09%2Fevil.example", "/%5C/evil.example"])
      stays(await guard(req(`/unlock?next=${query}`, { headers: jar })), `GET ${query}`);
    // The lock page never carries such a next into its form either.
    const page = await guard(req("/unlock?next=/%09/evil.example/phish"));
    assert.match(await page!.text(), /name="next" value="\/"/);
  });
});

test("gapfill-5: in LAN mode a website's own name (DNS rebinding) can't reach /unlock or burn the tries", async () => {
  await withPasscode("correct horse battery", async () => {
    const rebound = "rebind.attacker.example:3100";
    const guess = (host: string, passcode: string) =>
      guard(
        new Request(`http://${host}/unlock`, {
          method: "POST",
          headers: { host, origin: `http://${host}`, "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ passcode, next: "/" }).toString(),
        }),
      );
    for (let i = 0; i < 10; i++) assert.equal((await guess(rebound, `guess ${i}`))?.status, 403);
    assert.equal((await guard(new Request(`http://${rebound}/unlock`, { headers: { host: rebound } })))?.status, 403);
    const api = await guard(new Request(`http://${rebound}/api/data/memories`, { headers: { host: rebound } }));
    assert.equal(api?.status, 403);
    // Points to the address start:lan printed, never to the setting (docs/DESIGN.md §6 rule 8; tests/audit-final-security).
    assert.match((await api!.json()).error, /doesn't answer to this name/);
    // The real phone's passcode still works: the tries above never reached the form.
    assert.equal((await guess("192.168.1.20:3100", "correct horse battery"))?.status, 303);

    // The names a phone does use: IP addresses, .local names, this computer's name, listed names.
    for (const host of ["192.168.1.20:3100", "100.101.102.103:3100", "[fe80::1]:3100", "[::1]:3100", "localhost:3100", "macbook.local:3100", `${os.hostname()}:3100`])
      assert.equal(isLanHost(host), true, host);
    for (const host of ["rebind.attacker.example", "192.168.1.20.nip.io", "local.attacker.example", "macbook.local.attacker.example", "", "a b"])
      assert.equal(isLanHost(host), false, host);
    assert.equal(isLanHost("mac.tail1234.ts.net"), false);
    process.env.PERSONAL_OS_LAN_HOSTS = "mac.tail1234.ts.net, studio.home";
    try {
      assert.equal(isLanHost("mac.tail1234.ts.net:3100"), true);
      assert.equal(isLanHost("Studio.Home"), true);
      assert.equal(isLanHost("evil.ts.net"), false);
    } finally {
      delete process.env.PERSONAL_OS_LAN_HOSTS;
    }
  });
});

test("gapfill-5: start:lan is opt-in, start stays on 127.0.0.1, and the app installs from a manifest", async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts.start, "next start -H 127.0.0.1");
  assert.equal(pkg.scripts.dev, "next dev -H 127.0.0.1");
  assert.equal(pkg.scripts["start:lan"], "node scripts/start-lan.mjs");
  const script = fs.readFileSync(path.join(__dirname, "..", "scripts", "start-lan.mjs"), "utf8");
  assert.match(script, /PERSONAL_OS_PASSCODE/);
  assert.match(script, /process\.exit\(1\)/);

  const { default: manifest } = await import("../src/app/manifest");
  const m = manifest();
  assert.equal(m.display, "standalone");
  assert.equal(m.start_url, "/");
  for (const icon of m.icons ?? []) {
    const file = icon.src === "/icon.svg" ? "src/app/icon.svg" : `public${icon.src}`;
    assert.ok(fs.existsSync(path.join(__dirname, "..", file)), file);
  }
  assert.ok(fs.existsSync(path.join(__dirname, "..", "src/app/apple-icon.png")));
});

// ---------- security-4: headers ----------

test("security-4: every response gets CSP with frame-ancestors 'none', XFO DENY, nosniff and a referrer policy", async () => {
  const { default: config } = await import("../next.config");
  const { getPathMatch } = await import("next/dist/shared/lib/router/utils/path-match");
  const rules = await config.headers!();
  const headersFor = (pathname: string) =>
    Object.fromEntries(rules.filter((r) => getPathMatch(r.source, { removeUnnamedParams: true, strict: true })(pathname)).flatMap((r) => r.headers.map((h) => [h.key, h.value])));

  for (const pathname of ["/", "/tasks", "/api/data/tasks", "/unlock", "/api/syllabus/3"]) {
    const h = headersFor(pathname);
    assert.equal(h["X-Frame-Options"], "DENY", pathname);
    assert.equal(h["X-Content-Type-Options"], "nosniff", pathname);
    assert.equal(h["Referrer-Policy"], "same-origin", pathname);
    const csp = h["Content-Security-Policy"] ?? "";
    for (const part of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) assert.ok(csp.includes(part), `${pathname}: ${part}`);
    assert.doesNotMatch(csp, /upgrade-insecure-requests/, "LAN mode is plain http");
  }
  // The uploaded-file route keeps its own policy (config headers would override it).
  const file = headersFor("/api/syllabus/3/file");
  assert.equal(file["Content-Security-Policy"], undefined);
  assert.equal(file["X-Content-Type-Options"], "nosniff");
  // The proxy buffers bodies up to this size: a full syllabus upload must fit.
  const limit = String(config.experimental?.proxyClientMaxBodySize);
  assert.ok(Number.parseInt(limit, 10) * 1024 * 1024 > MAX_UPLOAD_BYTES, limit);
});

// ---------- security-2: uploads ----------

const UPLOADS = path.join(path.dirname(process.env.PERSONAL_OS_DB!), "uploads");

test("security-2: uploads never come back with the uploader's type: SVG and HTML download inside a sandbox", () => {
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><script>fetch('/api/data/memories')</script></svg>`);
  const html = Buffer.from(`<!doctype html><script>alert(1)</script>`);
  for (const [buf, name] of [
    [svg, "xss.svg"],
    [html, "syllabus.html"],
    [Buffer.from("plain notes"), "notes.txt"],
  ] as const) {
    const h = uploadHeaders(buf, name);
    assert.equal(h["Content-Type"], "application/octet-stream", name);
    assert.match(h["Content-Disposition"], /^attachment; /, name);
    assert.equal(h["X-Content-Type-Options"], "nosniff");
    assert.match(h["Content-Security-Policy"], /sandbox/);
  }
  const pdf = uploadHeaders(Buffer.from("%PDF-1.7\n..."), "CSC 263 syllabus.pdf");
  assert.equal(pdf["Content-Type"], "application/pdf");
  assert.match(pdf["Content-Disposition"], /^inline; filename="CSC 263 syllabus.pdf"; filename\*=UTF-8''CSC%20263%20syllabus\.pdf$/);
  assert.equal(pdf["Content-Security-Policy"], undefined, "a sandbox would block the PDF viewer");
  const png = uploadHeaders(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]), "photo.png");
  assert.equal(png["Content-Type"], "image/png");
  // A quote or non-ASCII character can't break out of the header.
  assert.match(uploadHeaders(html, 'a"bé.html')["Content-Disposition"], /filename="a_b_\.html"/);
});

test("security-2: GET /api/syllabus/:id/file ignores the stored MIME type", async () => {
  fs.mkdirSync(UPLOADS, { recursive: true });
  const stored = path.join(UPLOADS, "900-evil.svg");
  fs.writeFileSync(stored, `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.domain)</script></svg>`);
  const id = Number(
    db().prepare(`INSERT INTO documents (kind, filename, mime, size, path, status) VALUES ('syllabus', 'evil.svg', 'image/svg+xml', 80, ?, 'imported')`).run(stored)
      .lastInsertRowid,
  );
  const { GET } = await import("../src/app/api/syllabus/[id]/file/route");
  const res = await inRequest(() => GET(req(`/api/syllabus/${id}/file`), { params: Promise.resolve({ id: String(id) }) }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/octet-stream");
  assert.match(res.headers.get("content-disposition")!, /^attachment/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  const missing = await inRequest(() => GET(req("/api/syllabus/abc/file"), { params: Promise.resolve({ id: "abc" }) }));
  assert.equal(missing.status, 404);
});

test("security-2: a file the importer rejects is not kept on disk", async () => {
  const doc = await importSyllabus({ buf: Buffer.from("<svg><script>alert(1)</script></svg>"), mime: "image/svg+xml", filename: "xss.svg" }, null);
  assert.equal(doc.status, "failed");
  assert.equal(doc.path, "");
  assert.deepEqual(
    fs.readdirSync(UPLOADS).filter((f) => f.startsWith(`${doc.id}-`)),
    [],
    "the upload is gone",
  );
  assert.equal(getDocument(doc.id)?.error, "It isn't a PDF, Word file, photo or text. Export it as a PDF and import it again.");
});

// ---------- security-6: upload limits ----------

test("security-6: a syllabus upload is capped in files and bytes before anything is read", async () => {
  // An empty key (the offline env) is no key, and the route would answer 503 first.
  const savedKey = process.env.ANTHROPIC_API_KEY;
  if (!savedKey) process.env.ANTHROPIC_API_KEY = "test-key-never-sent";
  const { POST } = await import("../src/app/api/syllabus/route");
  const many = new FormData();
  for (let i = 0; i <= MAX_UPLOAD_FILES; i++) many.append("file", new File([`syllabus ${i}`], `s${i}.txt`, { type: "text/plain" }));
  const tooMany = await POST(new Request(`${APP}/api/syllabus`, { method: "POST", body: many }));
  assert.equal(tooMany.status, 400);
  assert.equal((await tooMany.json()).error, `Import at most ${MAX_UPLOAD_FILES} files at a time.`);

  const huge = await POST(new Request(`${APP}/api/syllabus`, { method: "POST", headers: { "content-length": String(MAX_UPLOAD_BYTES + 1) }, body: "x" }));
  assert.equal(huge.status, 413);
  const broken = await POST(new Request(`${APP}/api/syllabus`, { method: "POST", headers: { "content-type": "multipart/form-data; boundary=zz" }, body: "--zz\r\nnot a part" }));
  assert.equal(broken.status, 400);
  const badCourse = new FormData();
  badCourse.append("file", new File(["x"], "s.txt", { type: "text/plain" }));
  badCourse.append("course_id", "abc");
  assert.equal((await POST(new Request(`${APP}/api/syllabus`, { method: "POST", body: badCourse }))).status, 400);
  if (process.env.ANTHROPIC_API_KEY === "test-key-never-sent") {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
  }
});

// ---------- security-5, code_correctness-19, assistant-8: 400s, not 500s ----------

const json = (pathname: string, body: string, method = "POST") => req(pathname, { method, headers: { origin: APP, "content-type": "application/json" }, body });
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

test("security-5: malformed bodies get a 400 with a sentence on every JSON route", async () => {
  const data = await import("../src/app/api/data/[table]/route");
  const dataId = await import("../src/app/api/data/[table]/[id]/route");
  const action = await import("../src/app/api/tasks/[id]/action/route");
  const habits = await import("../src/app/api/habits/route");
  const focus = await import("../src/app/api/focus/route");
  const notifications = await import("../src/app/api/notifications/route");
  const pending = await import("../src/app/api/pending/[id]/route");
  const profile = await import("../src/app/api/profile/route");
  const syllabusId = await import("../src/app/api/syllabus/[id]/route");
  const onboarding = await import("../src/app/api/onboarding/route");
  const shell = await import("../src/app/api/shell/route");
  const sync = await import("../src/app/api/calendar/sync/route");

  const calls: [string, (body: string) => Promise<Response>][] = [
    ["POST /api/data/tasks", (b) => data.POST(json("/api/data/tasks", b), params({ table: "tasks" }))],
    ["PATCH /api/data/tasks/1", (b) => dataId.PATCH(json("/api/data/tasks/1", b, "PATCH"), params({ table: "tasks", id: "1" }))],
    ["POST /api/tasks/1/action", (b) => action.POST(json("/api/tasks/1/action", b), params({ id: "1" }))],
    ["POST /api/habits", (b) => habits.POST(json("/api/habits", b))],
    ["POST /api/focus", (b) => focus.POST(json("/api/focus", b))],
    ["POST /api/notifications", (b) => notifications.POST(json("/api/notifications", b))],
    ["POST /api/pending/1", (b) => pending.POST(json("/api/pending/1", b), params({ id: "1" }))],
    ["PUT /api/profile", (b) => profile.PUT(json("/api/profile", b, "PUT"))],
    ["POST /api/syllabus/1", (b) => syllabusId.POST(json("/api/syllabus/1", b), params({ id: "1" }))],
    ["POST /api/onboarding", (b) => onboarding.POST(json("/api/onboarding", b))],
    ["POST /api/shell", (b) => shell.POST(json("/api/shell", b))],
    ["POST /api/calendar/sync", (b) => sync.POST(json("/api/calendar/sync", b))],
  ];
  for (const [name, call] of calls) {
    for (const body of ["not json{", "[1,2]", "null", '"text"']) {
      const res = await call(body);
      assert.equal(res.status, 400, `${name} ${body}`);
      const { error } = (await res.json()) as { error: string };
      assert.match(error, /^[A-Z].*\.$/, `${name}: a sentence, not a stack`);
    }
  }
  // Empty bodies: an error where the body is required, the default where it is optional.
  assert.equal((await data.POST(json("/api/data/tasks", ""), params({ table: "tasks" }))).status, 400);
  assert.equal((await action.POST(json("/api/tasks/1/action", ""), params({ id: "1" }))).status, 400);
  assert.equal((await shell.POST(json("/api/shell", ""))).status, 400, "an empty shell action is still unknown");
  assert.equal((await onboarding.POST(json("/api/onboarding", ""))).status, 400, "no action: unknown action, not a crash");
});

test("code_correctness-19: wrong field types and ids are 400s or 404s, and ?days=abc reads as 30", async () => {
  const habits = await import("../src/app/api/habits/route");
  const focus = await import("../src/app/api/focus/route");
  const action = await import("../src/app/api/tasks/[id]/action/route");
  const pending = await import("../src/app/api/pending/[id]/route");
  const profile = await import("../src/app/api/profile/route");
  const dataId = await import("../src/app/api/data/[table]/[id]/route");
  const analytics = await import("../src/app/api/analytics/route");

  assert.equal((await habits.POST(json("/api/habits", '{"habit_id":"1","done":true}'))).status, 400);
  assert.equal((await habits.POST(json("/api/habits", '{"habit_id":1,"done":"yes"}'))).status, 400);
  assert.equal((await habits.POST(json("/api/habits", '{"habit_id":1,"done":true,"date":"tomorrow"}'))).status, 400);
  assert.equal((await focus.POST(json("/api/focus", '{"action":"start","minutes":"25"}'))).status, 400);
  assert.equal((await action.POST(json("/api/tasks/1/action", '{"action":"defer","days":"3"}'), params({ id: "1" }))).status, 400);
  assert.equal((await action.POST(json("/api/tasks/abc/action", '{"action":"start"}'), params({ id: "abc" }))).status, 404);
  // "false" is truthy: it must never approve a queued delete.
  assert.equal((await pending.POST(json("/api/pending/1", '{"approve":"false"}'), params({ id: "1" }))).status, 400);
  assert.equal((await pending.POST(json("/api/pending/abc", '{"approve":true}'), params({ id: "abc" }))).status, 404);
  assert.equal((await profile.PUT(json("/api/profile", '{"profile":"nope"}', "PUT"))).status, 400);
  assert.equal((await dataId.DELETE(req("/api/data/tasks/abc", { method: "DELETE" }), params({ table: "tasks", id: "abc" }))).status, 404);

  for (const days of ["abc", "", "12.7", "9999", "-5"]) {
    const res = await inRequest(() => analytics.GET(req(`/api/analytics?days=${days}`)));
    assert.equal(res.status, 200, `days=${days}`);
  }
});

test("assistant-8: /api/chat answers a malformed message with 400 before any AI call", async () => {
  const chat = await import("../src/app/api/chat/route");
  for (const body of ["not json", '{"message":123}', '{"message":["a"]}', '{"message":"hi","mode":5}', "{}"]) {
    const res = await chat.POST(json("/api/chat", body));
    assert.equal(res.status, 400, body);
  }
  assert.equal((await chat.POST(json("/api/chat", '{"message":"   "}'))).status, 400, "blank stays a 400");
});

test("readJson and toId: the helpers behind the 400s", async () => {
  const ok = await readJson(new Request(APP, { method: "POST", body: '{"a":1}' }));
  assert.deepEqual(ok, { a: 1 });
  assert.deepEqual(await readJson(new Request(APP, { method: "POST", body: "" }), { optional: true }), {});
  assert.ok((await readJson(new Request(APP, { method: "POST", body: "" }))) instanceof Response);
  assert.equal(toId("12"), 12);
  for (const bad of ["0", "-1", "1.5", "abc", "", null, undefined, "99999999999999999999"]) assert.equal(toId(bad), null, String(bad));
});

// ---------- security-3: the feed fetcher can't be pointed inside ----------

test("security-3: private, loopback, link-local and reserved addresses are recognised, mapped forms included", () => {
  for (const a of ["127.0.0.1", "127.8.9.10", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "2002:c0a8:101::1", "ff02::1", "fe80::1%lo0", "not an ip"])
    assert.equal(isPrivateAddress(a), true, a);
  for (const a of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "192.169.0.1", "2606:4700:4700::1111", "64:ff9b::808:808", "::ffff:8.8.8.8", "2002:808:808::1"])
    assert.equal(isPrivateAddress(a), false, a);
});

test("security-3: a loopback feed is refused without a request, by IP, by name and on any port", async () => {
  const server = await serve((_q, s) => s.end("BEGIN:VCALENDAR\r\nX-WR-CALNAME:Internal\r\nEND:VCALENDAR"));
  try {
    await assert.rejects(fetchPublicText(`${server.base}/feed.ics`), { message: BLOCKED_ADDRESS });
    await assert.rejects(fetchPublicText(`http://localhost:${server.port}/feed.ics`), { message: BLOCKED_ADDRESS });
    await assert.rejects(fetchPublicText(`http://[::1]:${server.port}/`), { message: BLOCKED_ADDRESS });
    await assert.rejects(fetchPublicText(`http://2130706433:${server.port}/`), { message: BLOCKED_ADDRESS }, "decimal 127.0.0.1");
    await assert.rejects(fetchPublicText("http://169.254.169.254/latest/meta-data/"), { message: BLOCKED_ADDRESS });
    await assert.rejects(fetchPublicText("file:///etc/passwd"), { message: UNSUPPORTED_ADDRESS });
    await assert.rejects(fetchPublicText("ftp://example.com/feed.ics"), { message: UNSUPPORTED_ADDRESS });
    assert.equal(server.hits(), 0, "nothing reached the internal server");

    // No port oracle and no leak: an open port and a closed one read the same, and no feed name comes back.
    const open = await checkFeed(`${server.base}/feed.ics`);
    const closed = await checkFeed("http://127.0.0.1:1/feed.ics");
    const webcal = await checkFeed(`webcal://127.0.0.1:${server.port}/feed.ics`);
    assert.equal(open.error, "That address is on your own network, which Personal OS doesn't read. Use the calendar's public iCal (ICS) link.");
    assert.deepEqual(closed, open);
    assert.deepEqual(webcal, open);
    assert.equal(open.name, null);
    assert.equal(server.hits(), 0);
  } finally {
    await server.close();
  }
  assert.equal(syncErrorSentence(UNSUPPORTED_ADDRESS), "Use an https:// or webcal:// address.");
  assert.equal(syncErrorSentence(TOO_LARGE), "That calendar feed is over 5 MB. Use the link to a smaller calendar.");
});

test("security-3: redirects are followed by hand and re-checked; bodies are capped, compressed or not; one deadline", async () => {
  const big = "X".repeat(6 * 1024 * 1024);
  const bomb = zlib.gzipSync(Buffer.alloc(20 * 1024 * 1024));
  const server = await serve((q, s) => {
    if (q.url === "/hop") return s.writeHead(302, { Location: "/feed.ics" }).end();
    if (q.url === "/to-file") return s.writeHead(302, { Location: "file:///etc/passwd" }).end();
    if (q.url === "/loop") return s.writeHead(302, { Location: "/loop" }).end();
    if (q.url === "/big") return s.writeHead(200, { "Content-Length": String(big.length) }).end(big);
    if (q.url === "/big-chunked") {
      s.writeHead(200);
      for (let i = 0; i < 7; i++) s.write("X".repeat(1024 * 1024));
      return s.end();
    }
    if (q.url === "/bomb") return s.writeHead(200, { "Content-Encoding": "gzip" }).end(bomb);
    if (q.url === "/gzip") return s.writeHead(200, { "Content-Encoding": "gzip" }).end(zlib.gzipSync("BEGIN:VCALENDAR\r\nEND:VCALENDAR"));
    if (q.url === "/missing") return s.writeHead(404).end();
    if (q.url === "/slow") return; // never answers
    s.end("BEGIN:VCALENDAR\r\nX-WR-CALNAME:Lectures\r\nEND:VCALENDAR");
  });
  try {
    await withPrivateFeeds(async () => {
      assert.match(await fetchPublicText(`${server.base}/hop`), /Lectures/);
      assert.match(await fetchPublicText(`${server.base}/gzip`), /BEGIN:VCALENDAR/);
      await assert.rejects(fetchPublicText(`${server.base}/to-file`), { message: UNSUPPORTED_ADDRESS }, "every hop is checked");
      await assert.rejects(fetchPublicText(`${server.base}/loop`), { message: "fetch failed: too many redirects" });
      await assert.rejects(fetchPublicText(`${server.base}/big`), { message: TOO_LARGE });
      await assert.rejects(fetchPublicText(`${server.base}/big-chunked`), { message: TOO_LARGE });
      await assert.rejects(fetchPublicText(`${server.base}/bomb`), { message: TOO_LARGE }, "the cap counts decompressed bytes");
      await assert.rejects(fetchPublicText(`${server.base}/missing`), { message: "HTTP 404" });
      await assert.rejects(fetchPublicText(`${server.base}/slow`, { timeoutMs: 300 }), { message: "fetch failed: timed out" });
      // With private feeds allowed (PERSONAL_OS_ALLOW_PRIVATE_FEEDS=1), a feed on the network reads normally.
      const feed = await checkFeed(`${server.base}/feed.ics`);
      assert.deepEqual(feed, { events: 0, name: "Lectures" });
    });
  } finally {
    await server.close();
  }
});
