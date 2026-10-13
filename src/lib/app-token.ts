import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DB_PATH } from "./db";

/*
 * The native Mac app's key to Personal OS on this computer (lib/guard, step 3). In LAN mode every
 * request needs the unlock cookie, which an app beside the server has no passcode to get, so the
 * server keeps a second secret in a file only this computer's user can read: `app-token` next to
 * the database (or PERSONAL_OS_APP_TOKEN_FILE), made at server start (src/instrumentation.ts). The
 * app reads the file and sends the token as `Authorization: Bearer <token>`, or as the pos_app
 * cookie from a web view. It is 256 random bits, compared in constant time. Deleting the file
 * retires it at once: the next start (or the next request that brings a token) makes a new one.
 */

export const APP_TOKEN_COOKIE = "pos_app";

/** 32 random bytes as base64url: 43 characters. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Where the token lives: PERSONAL_OS_APP_TOKEN_FILE, else `app-token` beside the database file. */
export function appTokenFile(): string {
  return process.env.PERSONAL_OS_APP_TOKEN_FILE?.trim() || path.join(path.dirname(DB_PATH), "app-token");
}

/** The file's identity and last change, so a token read once is read again only when the file changes. */
function stamp(file: string): string | null {
  try {
    const s = fs.statSync(file);
    return `${s.ino}:${s.mtimeMs}:${s.size}`;
  } catch {
    return null;
  }
}

function read(file: string): string | null {
  const text = fs.readFileSync(file, "utf8").trim();
  return TOKEN.test(text) ? text : null;
}

/** A new token in a new file, readable by this user only; when another start made one first, that one. */
function create(file: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const token = randomBytes(32).toString("base64url");
  try {
    fs.writeFileSync(file, token, { mode: 0o600, flag: "wx" });
    return token;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  const existing = read(file);
  if (!existing) throw new Error(`The app token file ${file} holds no token. Delete it and restart Personal OS.`);
  return existing;
}

let cached: { file: string; stamp: string | null; token: string } | null = null;

/**
 * The token, made the first time it's asked for. Read from the file once and again whenever the
 * file changes; a file that holds no token (emptied, or edited by hand) is replaced by a new one.
 */
export function appToken(): string {
  const file = appTokenFile();
  const seen = stamp(file);
  if (cached && cached.file === file && seen !== null && cached.stamp === seen) return cached.token;
  let token = seen === null ? null : read(file);
  if (!token) {
    if (seen !== null) fs.rmSync(file, { force: true });
    token = create(file);
  }
  cached = { file, stamp: stamp(file), token };
  return token;
}

function cookieValue(headers: Headers, name: string): string | null {
  for (const part of (headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/**
 * Does the request carry the app token, as `Authorization: Bearer <token>` or the pos_app cookie?
 * Compared in constant time. A request without either never reads the file; any error reading or
 * making it counts as no token.
 */
export function hasAppToken(headers: Headers): boolean {
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(headers.get("authorization") ?? "")?.[1] ?? null;
  const given = [bearer, cookieValue(headers, APP_TOKEN_COOKIE)].filter((v): v is string => !!v);
  if (!given.length) return false;
  try {
    const expected = Buffer.from(appToken());
    return given.some((value) => {
      const buf = Buffer.from(value);
      return buf.length === expected.length && timingSafeEqual(buf, expected);
    });
  } catch {
    return false;
  }
}
