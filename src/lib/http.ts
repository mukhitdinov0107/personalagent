/*
 * Request helpers for route handlers. A body that isn't JSON, a field of the wrong type or an id
 * that isn't a number is the caller's mistake: a 400 with a sentence (lib/client shows sentences
 * as they are), never a SyntaxError or TypeError that Next turns into a 500.
 */

export type JsonObject = Record<string, unknown>;

/**
 * Syllabus uploads: at most this many files per request, and this many bytes in all (one 25 MB
 * file plus the form's own overhead). next.config's proxyClientMaxBodySize must stay above
 * MAX_UPLOAD_BYTES, or the proxy hands the route a truncated body.
 */
export const MAX_UPLOAD_FILES = 10;
export const MAX_UPLOAD_BYTES = 26 * 1024 * 1024;

/** A 400 whose `error` is a plain sentence. */
export function badRequest(error: string): Response {
  return Response.json({ error }, { status: 400 });
}

/**
 * The request's JSON object body, or a 400 Response when it is malformed, not an object, or
 * empty (unless `optional`, where an empty body reads as {}). Use as:
 * `const body = await readJson(req); if (body instanceof Response) return body;`
 */
export async function readJson(req: Request, { optional = false } = {}): Promise<JsonObject | Response> {
  let text: string;
  try {
    text = await req.text();
  } catch {
    return badRequest("The request body couldn't be read.");
  }
  if (!text.trim()) return optional ? {} : badRequest("The request needs a JSON body.");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return badRequest("The request body isn't valid JSON.");
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return badRequest("The request body must be a JSON object.");
  return value as JsonObject;
}

/** A body field that is a row id: a positive whole number. */
export const isId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** A row id from a route param or query value ("12"), else null. */
export function toId(value: string | null | undefined): number | null {
  const n = value != null && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  return isId(n) ? n : null;
}

/** True when `value` is absent or of the given type ("number" excludes NaN and infinities). */
export function optional(value: unknown, type: "string" | "number" | "boolean"): boolean {
  if (value === undefined || value === null) return true;
  return type === "number" ? typeof value === "number" && Number.isFinite(value) : typeof value === type;
}

// ---------- Serving an uploaded file ----------

/** The types an upload may open as in the browser, recognised by their first bytes. */
function viewableType(buf: Buffer): string | null {
  const head = buf.subarray(0, 1024).toString("latin1");
  if (head.includes("%PDF-")) return "application/pdf";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * Headers for sending back a file someone uploaded. The stored MIME type came from the uploader
 * and is never trusted: a PDF or a raster photo (by its bytes) opens inline with its real type,
 * and everything else (HTML, SVG, text, Word) downloads as application/octet-stream inside a
 * sandbox, so no upload can run script on this origin. nosniff keeps the browser to that type.
 */
export function uploadHeaders(buf: Buffer, filename: string): Record<string, string> {
  const type = viewableType(buf);
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, "_") || "file";
  const name = `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
  return {
    "Content-Type": type ?? "application/octet-stream",
    "Content-Disposition": `${type ? "inline" : "attachment"}; ${name}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    // A PDF needs the browser's viewer, which a sandbox would block; nothing else gets to run at all.
    ...(type === "application/pdf" ? {} : { "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" }),
  };
}

/** A plain object (not null, not an array). */
export const isObject = (value: unknown): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value);
