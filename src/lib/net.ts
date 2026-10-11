import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

/*
 * Fetching an address someone typed (calendar feeds), without letting it point the server at
 * itself or the local network. Only http(s), only public addresses: a loopback, private,
 * link-local, unique-local or otherwise reserved address is refused when the connection is made,
 * on every redirect hop, so neither a typed URL, a redirect nor a DNS answer that changes between
 * a check and the connect can reach 127.0.0.1, the router or 169.254.169.254. The body is capped
 * and the whole fetch has one deadline. PERSONAL_OS_ALLOW_PRIVATE_FEEDS=1 lifts the address rule
 * for someone whose calendar server really is on their own network.
 *
 * Failures throw with the raw reasons lib/calendar's syncErrorSentence turns into sentences:
 * "Blocked private address", "Unsupported address", "Response too large", "HTTP 404", and
 * "fetch failed: …" for anything at the network level (refused, DNS, TLS, timeout, redirects).
 */

export const BLOCKED_ADDRESS = "Blocked private address";
export const UNSUPPORTED_ADDRESS = "Unsupported address";
export const TOO_LARGE = "Response too large";

const allowPrivate = () => process.env.PERSONAL_OS_ALLOW_PRIVATE_FEEDS === "1";

// ---------- Which addresses are public ----------

function parseV4(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  return octets.every((n) => n <= 255) ? octets : null;
}

/** An IPv6 address as 16 bytes ("::ffff:1.2.3.4" and zone ids included), or null. */
function parseV6(s: string): number[] | null {
  let str = s.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const groups: number[] = [];
  const quad = /(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(str);
  let tail: number[] = [];
  if (quad) {
    const v4 = parseV4(quad[1]);
    if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    str = str.slice(0, str.length - quad[1].length);
    if (str.endsWith(":") && !str.endsWith("::")) str = str.slice(0, -1);
  }
  const halves = str.split("::");
  if (halves.length > 2) return null;
  const read = (part: string) => (part ? part.split(":") : []);
  const head = read(halves[0]);
  const rest = halves.length === 2 ? read(halves[1]) : [];
  if (![...head, ...rest].every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  const known = head.length + rest.length + tail.length;
  if (halves.length === 1 ? known !== 8 : known > 7) return null;
  groups.push(...head.map((g) => parseInt(g, 16)));
  for (let i = known; i < 8; i++) groups.push(0);
  groups.push(...rest.map((g) => parseInt(g, 16)), ...tail);
  return groups.flatMap((g) => [g >> 8, g & 0xff]);
}

/** Does `bytes` start with the first `bits` bits of `prefix`? */
function inPrefix(bytes: number[], prefix: number[], bits: number): boolean {
  for (let i = 0; i < bits; i += 8) {
    const take = Math.min(8, bits - i);
    const mask = (0xff << (8 - take)) & 0xff;
    if ((bytes[i / 8] & mask) !== ((prefix[i / 8] ?? 0) & mask)) return false;
  }
  return true;
}

// Special-purpose IPv4 ranges (RFC 6890 and successors): none of them is a public calendar server.
const V4_BLOCKED: [number[], number][] = [
  [[0, 0, 0, 0], 8], // "this network"
  [[10, 0, 0, 0], 8], // private
  [[100, 64, 0, 0], 10], // carrier-grade NAT (Tailscale lives here)
  [[127, 0, 0, 0], 8], // loopback
  [[169, 254, 0, 0], 16], // link-local, cloud metadata
  [[172, 16, 0, 0], 12], // private
  [[192, 0, 0, 0], 24], // protocol assignments
  [[192, 0, 2, 0], 24], // documentation
  [[192, 88, 99, 0], 24], // 6to4 relay
  [[192, 168, 0, 0], 16], // private
  [[198, 18, 0, 0], 15], // benchmarking
  [[198, 51, 100, 0], 24], // documentation
  [[203, 0, 113, 0], 24], // documentation
  [[224, 0, 0, 0], 4], // multicast
  [[240, 0, 0, 0], 4], // reserved, broadcast
];

const V6_BLOCKED: [number[], number][] = [
  [[], 96], // ::/96: unspecified, loopback, IPv4-compatible
  [[0x01, 0x00], 64], // discard
  [[0x00, 0x64, 0xff, 0x9b, 0x00, 0x01], 48], // local-use NAT64
  [[0x20, 0x01, 0x00, 0x00], 32], // Teredo
  [[0x20, 0x01, 0x0d, 0xb8], 32], // documentation
  [[0xfc], 7], // unique local
  [[0xfe, 0x80], 10], // link-local
  [[0xfe, 0xc0], 10], // site-local (deprecated)
  [[0xff], 8], // multicast
];

/** True for an IP address no feed should be fetched from: anything but the public internet. */
export function isPrivateAddress(address: string): boolean {
  const v4 = parseV4(address);
  if (v4) return V4_BLOCKED.some(([prefix, bits]) => inPrefix(v4, prefix, bits));
  const v6 = parseV6(address);
  if (!v6) return true; // Not an address we can read: refuse rather than guess.
  // IPv4 inside IPv6: mapped (::ffff:a.b.c.d), NAT64 (64:ff9b::a.b.c.d) and 6to4 (2002:aabb:ccdd::).
  if (inPrefix(v6, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff], 96) || inPrefix(v6, [0x00, 0x64, 0xff, 0x9b], 96))
    return isPrivateAddress(v6.slice(12).join("."));
  if (inPrefix(v6, [0x20, 0x02], 16)) return isPrivateAddress(v6.slice(2, 6).join("."));
  return V6_BLOCKED.some(([prefix, bits]) => inPrefix(v6, prefix, bits));
}

/**
 * dns.lookup that refuses private answers. net.connect calls it for every connection to a host
 * name, so the address checked is the address connected to. A name with any private answer is
 * refused outright: picking its public answers would still let a split DNS name probe inside.
 */
const guardedLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    if (!allowPrivate() && addresses.some((a) => isPrivateAddress(a.address))) return callback(new Error(BLOCKED_ADDRESS), "", 0);
    if (options.all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

// ---------- One request, then the redirect loop ----------

type Hop = { status: number; location: string | null; body: Buffer | null };

function decoded(res: http.IncomingMessage): NodeJS.ReadableStream {
  const encoding = String(res.headers["content-encoding"] ?? "").trim().toLowerCase();
  if (encoding === "gzip" || encoding === "x-gzip") return res.pipe(zlib.createGunzip());
  if (encoding === "deflate") return res.pipe(zlib.createInflate());
  if (encoding === "br") return res.pipe(zlib.createBrotliDecompress());
  return res;
}

function requestOnce(url: URL, accept: string, maxBytes: number, signal: AbortSignal): Promise<Hop> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(
      url,
      {
        method: "GET",
        headers: { Accept: accept, "Accept-Encoding": "gzip, deflate, br", "User-Agent": "PersonalOS (calendar sync)" },
        lookup: guardedLookup,
        agent: false, // No pooled sockets: every connection goes through guardedLookup.
        signal,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ status, location: res.headers.location, body: null });
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return resolve({ status, location: null, body: null });
        }
        if (Number(res.headers["content-length"]) > maxBytes) {
          req.destroy();
          return reject(new Error(TOO_LARGE));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const body = decoded(res);
        // A pipe doesn't carry the source's errors, so a connection that drops mid-body fails here.
        res.on("error", reject);
        res.on("close", () => {
          if (!res.complete) reject(new Error("connection closed"));
        });
        body.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            req.destroy();
            return reject(new Error(TOO_LARGE));
          }
          chunks.push(chunk);
        });
        body.on("end", () => resolve({ status, location: null, body: Buffer.concat(chunks) }));
        body.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** Where a URL may point: http(s) only, and a literal IP must be public (names are checked at connect). */
function checkTarget(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(UNSUPPORTED_ADDRESS);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && !allowPrivate() && isPrivateAddress(host)) throw new Error(BLOCKED_ADDRESS);
}

export type PublicFetchOptions = { accept?: string; maxBytes?: number; timeoutMs?: number; maxRedirects?: number };

/**
 * GETs a public http(s) address and returns its body as UTF-8 text. Redirects are followed by
 * hand (at most `maxRedirects`), each hop checked like the first. Throws with the raw reasons
 * listed at the top of this file.
 */
export async function fetchPublicText(address: string, opts: PublicFetchOptions = {}): Promise<string> {
  const { accept = "*/*", maxBytes = 5 * 1024 * 1024, timeoutMs = 20_000, maxRedirects = 5 } = opts;
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    throw new Error("fetch failed: invalid URL");
  }
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; ; hop++) {
    checkTarget(url);
    let res: Hop;
    try {
      res = await requestOnce(url, accept, maxBytes, signal);
    } catch (e) {
      const message = (e as Error).message;
      if (message === BLOCKED_ADDRESS || message === TOO_LARGE) throw e;
      throw new Error(`fetch failed: ${signal.aborted ? "timed out" : message}`);
    }
    if (res.location) {
      if (hop >= maxRedirects) throw new Error("fetch failed: too many redirects");
      try {
        url = new URL(res.location, url);
      } catch {
        throw new Error("fetch failed: bad redirect");
      }
      continue;
    }
    if (!res.body) throw new Error(`HTTP ${res.status}`);
    return res.body.toString("utf8");
  }
}
