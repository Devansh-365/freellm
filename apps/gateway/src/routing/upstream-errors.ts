import { PROVIDER_SCOPED_STATUSES } from "../config.js";
import { redactSecrets } from "../errors/index.js";

/**
 * Classify an upstream 4xx (other than 429) as provider-scoped or
 * request-scoped.
 *
 * Provider-scoped errors mean "this provider cannot serve this request,
 * but another one might": a revoked or missing key (401), no credits or a
 * negative balance on this account (402, for example OpenRouter), no
 * access to the model on this account (403), the model is gone from this
 * provider (404), or a 400 whose body says the model is missing,
 * decommissioned, or not accessible. Groq, for instance, answers a
 * shut-down model with `404 model_not_found` while still listing it on its
 * public models page, and answers some decommissioned models with a 400.
 *
 * Request-scoped errors (any other 400, 413, 422, ...) mean the request
 * itself is malformed. Every provider would reject it, so failing over
 * only burns quota on the remaining providers.
 */

/** Upstream error codes / types that mean the model is unavailable on this provider. */
const MODEL_UNAVAILABLE_CODES = new Set([
  "model_not_found",
  "model_decommissioned",
  "model_not_available",
  "model_deprecated",
  "invalid_model",
  // Cloudflare Workers AI internal codes, sent as numbers inside an
  // `errors: [{ code, message }]` envelope. 5028 is a deprecated model
  // (documented as HTTP 410) and 5035 a model that needs the Workers Paid
  // plan (documented as HTTP 403). Both of those statuses already fail
  // over on their own; the codes also catch these errors under a 400.
  // 5007 is "No such model or task", documented as HTTP 400, whose wording
  // matches none of the model-unavailable phrases below.
  "5007",
  "5028",
  "5035",
  // Z.ai "Unknown Model" (HTTP 400, sent as a string code). The message
  // already matches the phrase check; the code makes it wording-independent.
  "1211",
]);

/**
 * Message phrases that mean the model is unavailable. Only consulted when
 * the message also mentions a model, so a 400 like "field `foo` does not
 * exist" stays request-scoped.
 */
const MODEL_UNAVAILABLE_PHRASES =
  /does not exist|decommissioned|(?:do not|does not|don't) have access|no longer (?:available|supported)|not found|invalid model|unknown model/i;

const MENTIONS_MODEL = /\bmodels?\b/i;

/** Cap on how much of an upstream error body we read for classification. */
const MAX_BODY_CHARS = 16_384;

/** Cap on the error summary written to logs. */
const MAX_SUMMARY_CHARS = 300;

/**
 * True when a non-strict route should fail over past this response.
 * Reads the body from a clone, so the original Response stays unread and
 * can still be surfaced to the caller verbatim.
 */
export async function isProviderScopedClientError(response: Response): Promise<boolean> {
  if (PROVIDER_SCOPED_STATUSES.has(response.status)) return true;
  if (response.status !== 400) return false;
  return bodyIndicatesModelUnavailable(await readBodySafely(response));
}

/** Exported for tests. Inspects a raw upstream error body. */
export function bodyIndicatesModelUnavailable(raw: string): boolean {
  if (!raw) return false;
  const { codes, messages } = extractErrorFields(raw);
  if (codes.some((c) => MODEL_UNAVAILABLE_CODES.has(c.toLowerCase()))) return true;
  return messages.some((m) => MENTIONS_MODEL.test(m) && MODEL_UNAVAILABLE_PHRASES.test(m));
}

/**
 * A short, log-safe summary of an upstream error body: its extracted
 * messages, whitespace-collapsed, secret-redacted and truncated. Reads a
 * clone, so the original Response stays unread. Returns undefined for an
 * empty or unreadable body.
 */
export async function summarizeUpstreamError(response: Response): Promise<string | undefined> {
  return summarizeErrorBody(await readBodySafely(response));
}

/** Exported for tests. Summarizes a raw upstream error body for logs. */
export function summarizeErrorBody(raw: string): string | undefined {
  if (!raw) return undefined;
  const summary = extractErrorFields(raw).messages.join(" | ").replace(/\s+/g, " ").trim();
  return summary ? redactSecrets(summary).slice(0, MAX_SUMMARY_CHARS) : undefined;
}

async function readBodySafely(response: Response): Promise<string> {
  try {
    const text = await response.clone().text();
    return text.slice(0, MAX_BODY_CHARS);
  } catch {
    return "";
  }
}

/**
 * Pull code-like and message-like strings out of the common upstream error
 * shapes: OpenAI-style `{ error: { code, type, message } }`, a top-level
 * `{ type, message }`, Gemini's array-wrapped
 * `[{ error: { status, message } }]`, and Cloudflare's
 * `{ errors: [{ code, message }] }`. Numeric codes are kept as strings.
 * HTML bodies (Amazon Nova's error pages) yield the text of their title,
 * h1 and p elements. Any other non-JSON body is treated as a single message.
 */
function extractErrorFields(raw: string): { codes: string[]; messages: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { codes: [], messages: looksLikeHtml(raw) ? extractHtmlMessages(raw) : [raw] };
  }

  const root = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!root || typeof root !== "object") return { codes: [], messages: [raw] };

  const codes: string[] = [];
  const messages: string[] = [];
  const layers = [root as Record<string, unknown>];
  const nested = (root as { error?: unknown }).error;
  if (nested && typeof nested === "object") layers.push(nested as Record<string, unknown>);
  else if (typeof nested === "string") messages.push(nested);
  const errorList = (root as { errors?: unknown }).errors;
  if (Array.isArray(errorList)) {
    for (const item of errorList) {
      if (item && typeof item === "object") layers.push(item as Record<string, unknown>);
    }
  }

  for (const layer of layers) {
    for (const key of ["code", "type", "status"]) {
      const v = layer[key];
      if (typeof v === "string") codes.push(v);
      else if (typeof v === "number") codes.push(String(v));
    }
    for (const key of ["message", "detail"]) {
      const v = layer[key];
      if (typeof v === "string") messages.push(v);
    }
  }
  return { codes, messages };
}

function looksLikeHtml(raw: string): boolean {
  return raw.trimStart().startsWith("<");
}

const HTML_TEXT_ELEMENTS = /<(title|h1|p)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;

/**
 * Text of the title, h1 and p elements, in document order. Falls back to
 * the whole document with style and script blocks and all tags removed.
 */
function extractHtmlMessages(raw: string): string[] {
  const messages: string[] = [];
  for (const match of raw.matchAll(HTML_TEXT_ELEMENTS)) {
    const text = htmlToText(match[2] ?? "");
    if (text) messages.push(text);
  }
  if (messages.length > 0) return messages;
  const text = htmlToText(raw.replace(/<(style|script)\b[\s\S]*?<\/\1\s*>/gi, " "));
  return text ? [text] : [];
}

function htmlToText(fragment: string): string {
  return fragment
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}
