import { connection } from "next/server";
import { assistantErrorSentence } from "@/lib/ai/errors";
import { hasApiKey, runTurn, type ChatEvent } from "@/lib/ai/orchestrator";
import { badRequest, optional, readJson } from "@/lib/http";
import { chatHistory, clearChat } from "@/lib/repo";

export async function GET() {
  await connection();
  return Response.json(chatHistory(100));
}

export async function DELETE() {
  clearChat();
  return Response.json({ ok: true });
}

/** Streams newline-delimited JSON ChatEvents while the agent works. */
export async function POST(req: Request) {
  const body = await readJson(req);
  if (body instanceof Response) return body;
  const { message } = body;
  const mode = typeof body.mode === "string" ? body.mode : undefined;
  if (typeof message !== "string" || !optional(body.mode, "string")) return badRequest("Send the message as text.");
  if (!message.trim()) return badRequest("Type a message first.");
  // The client shows this as written; Settings › Assistant has the setup steps (§5.14).
  if (!hasApiKey()) return Response.json({ error: "The assistant isn't connected. Add your API key in Settings." }, { status: 503 });

  // Stop (DESIGN §4.19) aborts the fetch, which closes this request (req.signal) and cancels the
  // stream. Either ends the turn on the server too: no further model call or tool runs, and
  // runTurn stores what finished. A closed tab ends it the same way.
  const stop = new AbortController();
  const signal = AbortSignal.any([req.signal, stop.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const emit = (e: ChatEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          open = false;
        }
      };
      try {
        await runTurn(message.trim(), mode ?? "chat", emit, { signal });
      } catch (e) {
        console.error("[chat]", e);
        emit({ type: "error", error: assistantErrorSentence(e) });
      } finally {
        if (open) {
          try {
            controller.close();
          } catch {
            // Already closed by the client.
          }
        }
      }
    },
    cancel() {
      stop.abort();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}
