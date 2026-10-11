import { AsyncLocalStorage } from "node:async_hooks";
import Anthropic from "@anthropic-ai/sdk";

/**
 * The model every assistant call uses. Sonnet 5.5 is the default for cost; set PERSONAL_OS_MODEL
 * (for example claude-opus-5-5) to trade cost for depth.
 */
export const MODEL = process.env.PERSONAL_OS_MODEL ?? "claude-sonnet-5-5";

/** The Stop of the assistant turn a tool is running for (underStop). */
const turnStop = new AsyncLocalStorage<AbortSignal>();

/**
 * Runs `fn` under a turn's Stop: a Claude request it makes on its own, such as plan_prep's one per
 * course, ends when the person stops the turn, and every later one ends before it is sent. With no
 * signal (a scheduler turn), `fn` runs under none, never an outer turn's.
 */
export function underStop<T>(signal: AbortSignal | undefined, fn: () => T): T {
  return signal ? turnStop.run(signal, fn) : turnStop.exit(fn);
}

class Client extends Anthropic {
  // The SDK's hook for each request's options. Its own signal makes an abort a user abort: no retry.
  protected override async prepareOptions(options: Parameters<Anthropic["prepareOptions"]>[0]): Promise<void> {
    await super.prepareOptions(options);
    options.signal ??= turnStop.getStore();
  }
}

let client: Anthropic | null = null;

/** One SDK client for the process; credentials come from the environment. */
export function anthropic(): Anthropic {
  return (client ??= new Client());
}

export function hasApiKey() {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
