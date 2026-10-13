import "./setup";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { APP_TOKEN_COOKIE, appToken, appTokenFile, hasAppToken } from "../src/lib/app-token";
import { DB_PATH } from "../src/lib/db";
import { guard, resetUnlockAttempts, UNLOCK_COOKIE } from "../src/lib/guard";

// The Mac app's token (lib/app-token): a secret in a file beside the database that lets an app on
// this computer through LAN mode's passcode step (lib/guard, step 4), and only on loopback names.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "personal-os-app-token-"));
process.env.PERSONAL_OS_APP_TOKEN_FILE = path.join(dir, "nested", "app-token");
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));

const headers = (h: Record<string, string>) => new Headers(h);

async function withPasscode<T>(fn: () => Promise<T>): Promise<T> {
  process.env.PERSONAL_OS_PASSCODE = "correct horse battery";
  resetUnlockAttempts();
  try {
    return await fn();
  } finally {
    delete process.env.PERSONAL_OS_PASSCODE;
    resetUnlockAttempts();
  }
}

function req(host: string, pathname: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new Request(`http://${host}${pathname}`, { method: init.method ?? "GET", headers: { host, ...init.headers }, body: init.body });
}

test("app token: made once as 43 base64url characters in a file only this user can read", () => {
  const file = appTokenFile();
  assert.equal(file, process.env.PERSONAL_OS_APP_TOKEN_FILE);
  assert.ok(!fs.existsSync(file));
  const token = appToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(fs.readFileSync(file, "utf8"), token, "the file holds the token and nothing else");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(appToken(), token, "the same token on every call");

  // Without the setting it sits next to the database.
  const saved = process.env.PERSONAL_OS_APP_TOKEN_FILE;
  delete process.env.PERSONAL_OS_APP_TOKEN_FILE;
  try {
    assert.equal(appTokenFile(), path.join(path.dirname(DB_PATH), "app-token"));
  } finally {
    process.env.PERSONAL_OS_APP_TOKEN_FILE = saved;
  }
});

test("app token: a bearer header or the pos_app cookie, never a wrong, missing or malformed one", () => {
  const token = appToken();
  assert.equal(APP_TOKEN_COOKIE, "pos_app");
  assert.equal(hasAppToken(headers({ authorization: `Bearer ${token}` })), true);
  assert.equal(hasAppToken(headers({ authorization: `bearer  ${token} ` })), true, "the scheme is case-insensitive");
  assert.equal(hasAppToken(headers({ cookie: `theme=dark; ${APP_TOKEN_COOKIE}=${token}; other=1` })), true);
  // Either one is enough, whichever the other carries.
  assert.equal(hasAppToken(headers({ authorization: "Bearer nope", cookie: `${APP_TOKEN_COOKIE}=${token}` })), true);

  const wrong = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
  for (const h of [
    {},
    { authorization: `Bearer ${wrong}` },
    { authorization: `Bearer ${token.slice(0, 20)}` },
    { authorization: `Bearer ${token}${token}` },
    { authorization: token },
    { authorization: `Basic ${token}` },
    { authorization: "Bearer" },
    { authorization: `Bearer ${"!".repeat(43)}` },
    { cookie: `${APP_TOKEN_COOKIE}=` },
    { cookie: `${APP_TOKEN_COOKIE}=${wrong}` },
    { cookie: `${UNLOCK_COOKIE}=${token}` },
    { cookie: `x${APP_TOKEN_COOKIE}=${token}` },
  ] as Record<string, string>[])
    assert.equal(hasAppToken(headers(h)), false, JSON.stringify(h));
});

test("app token: a replaced file is read again, and a damaged one is replaced", () => {
  const old = appToken();
  const file = appTokenFile();
  const fresh = "A".repeat(43);
  fs.rmSync(file);
  fs.writeFileSync(file, fresh, { mode: 0o600 });
  assert.equal(hasAppToken(headers({ authorization: `Bearer ${fresh}` })), true);
  assert.equal(hasAppToken(headers({ authorization: `Bearer ${old}` })), false, "the old token stops working at once");

  fs.writeFileSync(file, "not a token");
  const made = appToken();
  assert.match(made, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(made, fresh);
  assert.equal(fs.readFileSync(file, "utf8"), made);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  fs.rmSync(file);
  assert.equal(hasAppToken(headers({ authorization: `Bearer ${made}` })), false, "a deleted file retires its token");
  assert.ok(fs.existsSync(file), "and a new one is made");
});

test("guard: in LAN mode the app token passes on loopback names only", async () => {
  await withPasscode(async () => {
    const token = appToken();
    const bearer = { authorization: `Bearer ${token}` };

    for (const host of ["127.0.0.1:3100", "localhost:3100", "[::1]:3100"]) {
      assert.equal(await guard(req(host, "/api/glance", { headers: bearer })), null, host);
      assert.equal(await guard(req(host, "/tasks", { headers: { cookie: `${APP_TOKEN_COOKIE}=${token}` } })), null, `${host} page with the cookie`);
      // A write from the app: JSON, no Origin, as a native client sends it.
      const write = req(host, "/api/capture", { method: "POST", headers: { ...bearer, "content-type": "application/json" }, body: "{}" });
      assert.equal(await guard(write), null, `${host} write`);
    }

    // The same token from a network name is refused: it is for this computer only.
    const lan = await guard(req("10.0.0.71:3100", "/api/glance", { headers: bearer }));
    assert.equal(lan?.status, 401);
    assert.match((await lan!.json()).error, /locked/);
    assert.equal((await guard(req("10.0.0.71:3100", "/tasks", { headers: bearer })))?.status, 303, "a page goes to /unlock");

    // No token, or a wrong one, on loopback: locked as before.
    assert.equal((await guard(req("127.0.0.1:3100", "/api/glance")))?.status, 401);
    assert.equal((await guard(req("127.0.0.1:3100", "/api/glance", { headers: { authorization: "Bearer nope" } })))?.status, 401);
    // Still not a way around the cross-site check.
    const csrf = req("127.0.0.1:3100", "/api/data/tasks", { method: "POST", headers: { ...bearer, origin: "https://evil.example" }, body: "{}" });
    assert.equal((await guard(csrf))?.status, 403);
  });
});

test("guard: GET /unlock with the app token on loopback goes straight on to next", async () => {
  await withPasscode(async () => {
    const bearer = { authorization: `Bearer ${appToken()}` };
    const ok = await guard(req("127.0.0.1:3100", "/unlock?next=%2Ftasks%3Fview%3Dtoday", { headers: bearer }));
    assert.equal(ok?.status, 303);
    const to = new URL(ok!.headers.get("location")!);
    assert.equal(to.pathname + to.search, "/tasks?view=today");
    // Elsewhere, or without it, the unlock page.
    assert.equal((await guard(req("10.0.0.71:3100", "/unlock?next=%2Ftasks", { headers: bearer })))?.status, 200);
    assert.equal((await guard(req("127.0.0.1:3100", "/unlock?next=%2Ftasks")))?.status, 200);
  });
});
