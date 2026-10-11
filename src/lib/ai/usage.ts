import type Anthropic from "@anthropic-ai/sdk";
import { db } from "../db";
import { MODEL } from "./model";

/*
 * What the assistant costs (Settings › Assistant). Every Claude request in the app stores its
 * response.usage here: the chat and scheduler turns (one row per step of the tool loop), prep plans
 * and syllabus reads. Spend is estimated from these counts and the list prices below; the
 * Anthropic console has the bill.
 */

/** Where a request came from. */
export type UsageSource = "chat" | "scheduler" | "prep" | "syllabus";

/** USD per million tokens. Cache writes cost 1.25x input for 5 minutes, 2x for an hour. */
type Price = { input: number; output: number; cacheRead: number };

/** List prices (claude-api skill, Oct 2026). */
const PRICES: Record<string, Price> = {
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-mythos-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
};

/** A model's prices: its own, else its family's newest, else the default model's. */
export function priceOf(model: string): Price {
  const id = model.toLowerCase().replace(/^.*?(claude-)/, "$1");
  if (PRICES[id]) return PRICES[id];
  const known = Object.keys(PRICES).find((k) => id.startsWith(`${k}-`));
  if (known) return PRICES[known];
  const family = ["opus-5-5", "sonnet-5-5", "haiku-5-5", "fable-5-1", "mythos-5-1"].find((f) => id.includes(f.split("-")[0]));
  return PRICES[family ? `claude-${family}` : "claude-sonnet-5-5"];
}

type Counts = { input: number; output: number; cacheWrite: number; cacheWrite1h: number; cacheRead: number };

/** Estimated USD for some tokens of one model. */
export function costOf(model: string, c: Counts): number {
  const p = priceOf(model);
  const write5m = Math.max(0, c.cacheWrite - c.cacheWrite1h);
  return (c.input * p.input + c.output * p.output + c.cacheRead * p.cacheRead + write5m * p.input * 1.25 + c.cacheWrite1h * p.input * 2) / 1e6;
}

/** The part of a response this needs; a mocked or partial response may leave usage out. */
type Answered = { model?: string | null; usage?: Partial<Anthropic.Beta.BetaUsage> | null } | null | undefined;

/**
 * Stores one request's token counts. `step` is the request's place in its turn's tool loop (1 for
 * the first). Never throws: a failed write is logged and the turn goes on.
 */
export function recordUsage(source: UsageSource, response: Answered, opts: { mode?: string | null; step?: number } = {}): void {
  const u = response?.usage;
  if (!u) return;
  const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
  try {
    db()
      .prepare(
        `INSERT INTO ai_usage (source, mode, model, step, input_tokens, output_tokens, cache_creation_tokens, cache_creation_1h_tokens, cache_read_tokens)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        source,
        opts.mode ?? null,
        response?.model || MODEL,
        opts.step ?? null,
        n(u.input_tokens),
        n(u.output_tokens),
        n(u.cache_creation_input_tokens),
        n(u.cache_creation?.ephemeral_1h_input_tokens),
        n(u.cache_read_input_tokens),
      );
  } catch (e) {
    console.error("[usage]", e);
  }
}

/** SQLite's UTC timestamp for a local time (created_at is datetime('now'), UTC). */
const sqliteUtc = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

/** How far back cacheTtl looks, and the spaced requests it wants before it trusts the pattern. */
const TTL_DAYS = 14;
const TTL_MIN_STARTS = 5;
const FIVE_MIN = 5 * 60_000;
const HOUR = 60 * 60_000;

/**
 * The cache lifetime for a prompt prefix (the tools and system prompt), from how far apart the
 * requests that sent it have been: the claude-api skill's TTL walk over the last TTL_DAYS. A request
 * within 5 minutes of the last reads the cache on either lifetime. One 5 to 60 minutes later reads
 * it only on the hour's, saving a write (1.25x input) for a read; one more than an hour later, or
 * the first, writes it on either, at 2x instead of 1.25x on the hour's. "1h" when that comes out
 * cheaper over at least TTL_MIN_STARTS spaced requests, else "5m". `samePrefix` says which chat modes
 * send the same prefix.
 */
export function cacheTtl(samePrefix: (mode: string) => boolean, now = new Date()): "5m" | "1h" {
  let rows: { mode: string | null; created_at: string }[];
  try {
    rows = db()
      .prepare(`SELECT mode, created_at FROM ai_usage WHERE source IN ('chat', 'scheduler') AND created_at >= ? ORDER BY id`)
      .all(sqliteUtc(new Date(now.getTime() - TTL_DAYS * 86_400_000))) as typeof rows;
  } catch (e) {
    console.error("[usage]", e);
    return "5m";
  }
  const p = priceOf(MODEL);
  const read = p.cacheRead / p.input;
  let starts = 0;
  let saved = 0;
  let last = -Infinity;
  for (const r of rows) {
    if (r.mode == null || !samePrefix(r.mode)) continue;
    const at = Date.parse(`${r.created_at.replace(" ", "T")}Z`);
    const gap = at - last;
    last = at;
    if (gap <= FIVE_MIN) continue;
    starts++;
    saved += gap <= HOUR ? 1.25 - read : 1.25 - 2;
  }
  return starts >= TTL_MIN_STARTS && saved > 0 ? "1h" : "5m";
}

export type SpendPeriod = {
  requests: number;
  /** Estimated USD. */
  cost: number;
  /** Input tokens in all: uncached, written to the cache and read from it. */
  input: number;
  output: number;
  /** The share of input read from the cache, 0 to 1; null with no input. */
  cacheShare: number | null;
};

export type SpendSummary = { today: SpendPeriod; month: SpendPeriod };

function period(since: Date): SpendPeriod {
  const rows = db()
    .prepare(
      `SELECT model, COUNT(*) AS requests, SUM(input_tokens) AS input, SUM(output_tokens) AS output,
              SUM(cache_creation_tokens) AS cacheWrite, SUM(cache_creation_1h_tokens) AS cacheWrite1h, SUM(cache_read_tokens) AS cacheRead
       FROM ai_usage WHERE created_at >= ? GROUP BY model`,
    )
    .all(sqliteUtc(since)) as (Counts & { model: string; requests: number })[];
  const sum = (k: keyof Counts | "requests") => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
  const input = sum("input") + sum("cacheWrite") + sum("cacheRead");
  return {
    requests: sum("requests"),
    cost: rows.reduce((s, r) => s + costOf(r.model, r), 0),
    input,
    output: sum("output"),
    cacheShare: input ? sum("cacheRead") / input : null,
  };
}

/** Spend since local midnight and since the first of this month. */
export function spendSummary(now = new Date()): SpendSummary {
  return {
    today: period(new Date(now.getFullYear(), now.getMonth(), now.getDate())),
    month: period(new Date(now.getFullYear(), now.getMonth(), 1)),
  };
}

