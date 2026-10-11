import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { guard, lockPage, resetUnlockAttempts, UNLOCK_COOKIE, unlockCookie } from "../src/lib/guard";

// Final re-verification, Oct 2026, area security. In LAN mode a phone that opened the app by a name
// that isn't allowed (its Tailscale MagicDNS name, say) got a bare text/plain 403 that named the
// PERSONAL_OS_LAN_HOSTS environment variable, and without LAN mode the refusal named the command
// `npm run start:lan`. docs/DESIGN.md §6 rule 8: env vars never reach the UI. Every refusal the
// guard gives is now a heading and a line in the unlock page's tokens (both sentences as the API's
// JSON error), and the setting is named where setup happens: the README and the start:lan output.

const SETTINGS_OR_COMMANDS = /PERSONAL_OS_\w+|ANTHROPIC_\w+|\.env\b|npm run|start:lan/;

async function withEnv<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prior = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const set = (vars: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  set(env);
  resetUnlockAttempts();
  try {
    return await fn();
  } finally {
    set(prior);
    resetUnlockAttempts();
  }
}

function request(host: string, pathname: string, init: { method?: string; headers?: Record<string, string>; body?: BodyInit } = {}) {
  return new Request(`http://${host}${pathname}`, { method: init.method ?? "GET", headers: { host, ...init.headers }, body: init.body });
}

const LAN = { PERSONAL_OS_PASSCODE: "verify-pass-123", PERSONAL_OS_LAN_HOSTS: undefined };
const LOCAL = { PERSONAL_OS_PASSCODE: undefined, PERSONAL_OS_LAN_HOSTS: undefined };
const MAGIC_DNS = "macbook.tail1234.ts.net:3407";

test("final security: a phone opening LAN mode by an unlisted name gets a page that points to the address, not a setting", async () => {
  await withEnv(LAN, async () => {
    const page = await guard(request(MAGIC_DNS, "/"));
    assert.equal(page?.status, 403);
    assert.equal(page!.headers.get("content-type"), "text/html; charset=utf-8", "a page a phone can read, not bare text/plain");
    assert.equal(page!.headers.get("cache-control"), "no-store");
    const html = await page!.text();
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/);
    assert.match(html, /<h1>Personal OS doesn&#39;t answer to this name<\/h1>/);
    assert.match(html, /<p>Open it by the address your computer showed when LAN mode started, which also says how to allow another name\.<\/p>/);
    assert.doesNotMatch(html, SETTINGS_OR_COMMANDS);
    assert.doesNotMatch(html, /<form|<script/, "nothing to submit, nothing of the app");

    const api = await guard(request(MAGIC_DNS, "/api/data/tasks"));
    assert.equal(api?.status, 403);
    assert.deepEqual(await api!.json(), {
      error: "Personal OS doesn't answer to this name. Open it by the address your computer showed when LAN mode started, which also says how to allow another name.",
    });
  });

  // Listed, the same name reaches the unlock page; the security of the host check is unchanged.
  await withEnv({ ...LAN, PERSONAL_OS_LAN_HOSTS: "macbook.tail1234.ts.net" }, async () => {
    const page = await guard(request(MAGIC_DNS, "/tasks"));
    assert.equal(page?.status, 303);
    assert.equal(new URL(page!.headers.get("location")!).pathname, "/unlock");
  });
  await withEnv(LAN, async () => {
    assert.equal((await guard(request("rebind.attacker.example:3407", "/unlock")))?.status, 403, "a website's own name still gets nothing");
  });
});

test("final security: without LAN mode a network name gets a page that says LAN mode, not the command", async () => {
  await withEnv(LOCAL, async () => {
    const page = await guard(request("192.168.1.20:3100", "/"));
    assert.equal(page?.status, 403);
    assert.equal(page!.headers.get("content-type"), "text/html; charset=utf-8");
    const html = await page!.text();
    assert.match(html, /<h1>Personal OS only answers on this computer<\/h1>/);
    assert.match(html, /<p>To open it from another device, start it in LAN mode\.<\/p>/);
    assert.doesNotMatch(html, SETTINGS_OR_COMMANDS);
    const api = await guard(request("attacker.example:3100", "/api/data/memories"));
    assert.equal(api?.status, 403);
    assert.equal((await api!.json()).error, "Personal OS only answers on this computer. To open it from another device, start it in LAN mode.");
  });
});

test("final security: no refusal the guard gives names a setting or a command, page or API", async () => {
  const lan = "192.168.1.20:3100";
  const form = { "content-type": "application/x-www-form-urlencoded" };
  const cases: { label: string; env: Record<string, string | undefined>; req: () => Request; status: number; api: boolean }[] = [
    { label: "unknown name, page", env: LAN, req: () => request(MAGIC_DNS, "/goals"), status: 403, api: false },
    { label: "unknown name, API", env: LAN, req: () => request(MAGIC_DNS, "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), status: 403, api: true },
    { label: "network name without LAN mode, page", env: LOCAL, req: () => request(lan, "/tasks"), status: 403, api: false },
    { label: "network name without LAN mode, API", env: LOCAL, req: () => request(lan, "/api/data/tasks"), status: 403, api: true },
    {
      label: "cross-site write, API",
      env: LOCAL,
      req: () => request("127.0.0.1:3100", "/api/data/tasks", { method: "POST", headers: { origin: "https://evil.example", "content-type": "text/plain" }, body: "{}" }),
      status: 403,
      api: true,
    },
    {
      label: "cross-site unlock form, page",
      env: LAN,
      req: () => request(lan, "/unlock", { method: "POST", headers: { origin: "https://evil.example", ...form }, body: "passcode=x" }),
      status: 403,
      api: false,
    },
    { label: "locked, API", env: LAN, req: () => request(lan, "/api/data/memories"), status: 401, api: true },
    {
      label: "locked write to a page",
      env: LAN,
      req: () => request(lan, "/tasks", { method: "POST", headers: { origin: `http://${lan}`, "content-type": "application/json" }, body: "{}" }),
      status: 401,
      api: false,
    },
  ];
  for (const c of cases) {
    await withEnv(c.env, async () => {
      const res = await guard(c.req());
      assert.equal(res?.status, c.status, c.label);
      assert.equal(res!.headers.get("cache-control"), "no-store", c.label);
      if (c.api) {
        const { error } = (await res!.json()) as { error: string };
        assert.match(error, /^[A-Z][^.]+\. [A-Z].+\.$/, `${c.label}: what happened, then what to do`);
        assert.doesNotMatch(error, SETTINGS_OR_COMMANDS, c.label);
      } else {
        assert.equal(res!.headers.get("content-type"), "text/html; charset=utf-8", c.label);
        const html = await res!.text();
        assert.match(html, /<h1>[^<]+<\/h1>\n<p>[^<]+\.<\/p>\n<\/main>/, `${c.label}: a heading and a line`);
        assert.doesNotMatch(html, SETTINGS_OR_COMMANDS, c.label);
      }
    });
  }
  // The JSON errors the app's pages already handle read as before.
  await withEnv(LAN, async () => {
    const locked = await guard(request(lan, "/api/data/memories"));
    assert.equal((await locked!.json()).error, "Personal OS is locked. Reload the page and enter the passcode.");
  });
});

test("final security: the unlock page still renders the same through the shared page shell", async () => {
  const page = lockPage({ next: "/tasks?x=<1>" });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<title>Unlock – Personal OS<\/title>/);
  assert.match(html, /<main>\n<svg aria-hidden="true"[^\n]*<\/svg>\n<h1>Enter the passcode<\/h1>/);
  assert.match(html, /name="next" value="\/tasks\?x=&#60;1&#62;"/, "next is still escaped");
  assert.match(html, /<p class="note">This device stays unlocked for 90 days\.<\/p>\n<button type="submit">Unlock this device<\/button>\n<\/form>\n<\/main>/);
  const wrong = lockPage({ next: "/", error: "That passcode didn't match. Try again.", status: 401 });
  assert.equal(wrong.status, 401);
  assert.match(await wrong.text(), /aria-invalid="true" aria-describedby="passcode-error">\n<p id="passcode-error" class="error" role="alert">That passcode didn&#39;t match\. Try again\.<\/p>/);

  // An unlocked device is still let through on the name it used.
  await withEnv(LAN, async () => {
    const jar = { cookie: unlockCookie("verify-pass-123", false).split(";")[0] };
    assert.ok(jar.cookie.startsWith(`${UNLOCK_COOKIE}=`));
    assert.equal(await guard(request("192.168.1.20:3100", "/tasks", { headers: jar })), null);
  });
});

test("final security: the setting a refused page alludes to is named where LAN mode starts", () => {
  const script = fs.readFileSync(path.join(__dirname, "..", "scripts", "start-lan.mjs"), "utf8");
  const printed = [...script.matchAll(/console\.log\(([^\n]+)\);/g)].map((m) => m[1]).join("\n");
  assert.match(printed, /On your phone, open/, "the address to open");
  assert.match(printed, /Other names are refused\. To allow one, such as a Tailscale name, add it to PERSONAL_OS_LAN_HOSTS in \.env\.local/);
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  assert.match(readme, /PERSONAL_OS_LAN_HOSTS/, "and in the README's LAN mode section");
  const design = fs.readFileSync(path.join(__dirname, "..", "docs", "DESIGN.md"), "utf8");
  assert.match(design, /Erratum, Oct 2026 final audit:\* that includes the pages the request guard serves/);
});
