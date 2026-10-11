import Anthropic from "@anthropic-ai/sdk";

/**
 * What a tool's own Claude request says when the person stopped the turn it ran in (model.ts
 * underStop raises Anthropic.APIUserAbortError): nothing went wrong, so no "try again".
 */
export const STOPPED_SENTENCE = "Stopped before it finished.";

/**
 * Why an assistant request failed, as plain sentences for the thread, the Inbox and toasts
 * (docs/DESIGN.md §6.7): what happened and what to do, never a status code or the API's raw JSON.
 * A connection error is checked before APIError, which it extends with no status.
 */
export function assistantErrorSentence(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
    return "The API key was rejected. Check it in Settings under Assistant.";
  if (e instanceof Anthropic.RateLimitError) return "The assistant is busy right now. Try again in a minute.";
  if (e instanceof Anthropic.APIConnectionTimeoutError) return "The assistant took too long to answer. Try again in a few minutes.";
  if (e instanceof Anthropic.APIConnectionError) return "The server couldn't connect to the assistant. Check the internet connection and try again.";
  if (e instanceof Anthropic.APIError) {
    if (e.status === 529 || /overloaded/i.test(e.message)) return "The assistant is busy right now. Try again in a few minutes.";
    if (typeof e.status === "number" && e.status >= 500) return "The assistant had a problem on its side. Try again in a few minutes.";
  }
  return "The assistant request didn't go through. Try again.";
}
