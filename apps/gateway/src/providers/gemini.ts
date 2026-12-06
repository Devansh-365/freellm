import type { ChatCompletionRequest, ModelObject } from "../types.js";
import { BaseProvider, parseApiKeys } from "./base.js";

/**
 * Gemini OpenAI-compatibility adapter.
 *
 * Three non-obvious translations live here because Google's OpenAI-compat
 * endpoint does not quite match the OpenAI Chat Completions contract:
 *
 * 1. **Reasoning models eat the output budget.** Every current Gemini
 *    model thinks before answering, and a high default effort spends
 *    most of `max_tokens` on internal reasoning. We inject a per-model
 *    `reasoning_effort` default so thinking does not starve the visible
 *    response. Callers that explicitly send a value keep it.
 *
 *    Per-model defaults (Gemini docs, December 2026):
 *      - *flash-lite*          -> omitted. Flash-Lite already defaults
 *                                 to minimal thinking. Gemini 3+ models
 *                                 reject "none" with a 400 ("Reasoning
 *                                 cannot be turned off").
 *      - everything else       -> "low". Hydrogen defaults to "high".
 *
 *    The OpenAI-compat layer maps `minimal` to `low` on Gemini 4 and to
 *    `minimal` on 3.1 Flash-Lite. We send nothing for Flash-Lite (it
 *    already defaults to minimal thinking) and `low` for everything
 *    else, which is accepted by all current models.
 *
 * 2. **Exactly one of `max_tokens` / `max_completion_tokens`.** Gemini's
 *    OpenAI-compat endpoint returns a 400 "max_tokens and
 *    max_completion_tokens cannot both be set" when both are present.
 *    The documented field for reasoning models is
 *    `max_completion_tokens`, so we normalize: if the caller sent
 *    `max_tokens`, rename it to `max_completion_tokens` and drop the
 *    original. If the caller sent both, prefer the explicit
 *    `max_completion_tokens` and drop the other.
 *
 * 3. **Deprecated models removed from the catalog.** Google retired
 *    the 2.0 family, then deprecated gemini-2.5-flash and gemini-2.5-pro
 *    on 2026-12-01 (requests now silently route to gemini-3.5-flash-lite
 *    and gemini-3.8-flash). The catalog exposes the free-tier models
 *    Google recommends as their replacements.
 *
 * Everything else flows through the base mapRequest untouched.
 */
export class GeminiProvider extends BaseProvider {
  readonly id = "gemini";
  readonly name = "Gemini";
  override readonly supportsStreamUsage = true;

  get baseUrl(): string {
    return process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/openai";
  }

  readonly models: ModelObject[] = [
    {
      id: "gemini/gemini-3.5-flash-lite",
      object: "model",
      created: 1700000000,
      owned_by: "google",
      provider: "gemini",
      supportsVision: true,
    },
    {
      id: "gemini/gemini-4-hydrogen",
      object: "model",
      created: 1700000000,
      owned_by: "google",
      provider: "gemini",
      supportsVision: true,
    },
    {
      // "Previous-generation" per Google's model docs; free tier.
      id: "gemini/gemini-3.8-flash",
      object: "model",
      created: 1700000000,
      owned_by: "google",
      provider: "gemini",
      supportsVision: true,
    },
    {
      // "Previous-generation" per Google's model docs; free tier.
      id: "gemini/gemini-3.6-flash",
      object: "model",
      created: 1700000000,
      owned_by: "google",
      provider: "gemini",
      supportsVision: true,
    },
    {
      // Scheduled shutdown 2027-05-07, replacement gemini-3.5-flash-lite
      // (ai.google.dev/gemini-api/docs/deprecations). Remove it by then.
      id: "gemini/gemini-3.1-flash-lite",
      object: "model",
      created: 1700000000,
      owned_by: "google",
      provider: "gemini",
      supportsVision: true,
    },
    {
      // Gemma 4 on the Gemini API: free tier only (no paid tier), and
      // Google uses free-tier prompts to improve its products. Tools and
      // vision are unverified: Google publishes no per-model doc page.
      id: "gemini/gemma-4-26b-a4b-it",
      object: "model",
      created: 1700000000,
      owned_by: "google",
      provider: "gemini",
      supportsVision: true,
    },
    {
      // Same caveats as gemma-4-26b-a4b-it above.
      id: "gemini/gemma-4-31b-it",
      object: "model",
      created: 1700000000,
      owned_by: "google",
      provider: "gemini",
      supportsVision: true,
    },
  ];

  protected getApiKeys(): string[] {
    return parseApiKeys(process.env.GEMINI_API_KEY);
  }

  /**
   * Sampling params (`temperature`, `top_p`, `top_k`) pass through
   * unchanged. Gemini 4 and Gemini 3.6+ models ignore them (they are not
   * rejected) and return deprecation warning headers, per
   * ai.google.dev/gemini-api/docs/text-generation. No stripping is needed.
   */
  protected override mapRequest(request: ChatCompletionRequest): ChatCompletionRequest {
    const mapped = super.mapRequest(request);

    // Per-model reasoning_effort default. The base mapRequest already
    // stripped the "gemini/" prefix so `mapped.model` is the raw model
    // id Gemini expects ("gemini-3.5-flash-lite", "gemini-4-hydrogen").
    if (mapped.reasoning_effort === undefined) {
      const effort = defaultReasoningEffortFor(mapped.model);
      if (effort !== undefined) mapped.reasoning_effort = effort;
    }

    // Normalize the output budget to max_completion_tokens only.
    // Gemini OpenAI-compat returns 400 when both max_tokens and
    // max_completion_tokens are present, so we must carry exactly one.
    // Strategy: prefer max_completion_tokens when set; otherwise lift
    // max_tokens into it. Delete max_tokens on the outgoing request
    // in either case so Gemini never sees both.
    if (mapped.max_completion_tokens == null && mapped.max_tokens != null) {
      mapped.max_completion_tokens = mapped.max_tokens;
    }
    if (mapped.max_tokens != null) {
      (mapped as { max_tokens?: number | null }).max_tokens = undefined;
    }

    return mapped;
  }
}

/**
 * Exported for tests. Returns the default reasoning effort Gemini
 * should receive when the caller did not set one, or `undefined` to
 * leave the field off the request. Never returns "none": Gemini 3 and
 * later reject it with a 400.
 */
export function defaultReasoningEffortFor(modelId: string): "low" | undefined {
  // Flash-Lite already defaults to minimal thinking, which is what we
  // want, so sending nothing keeps that level.
  if (modelId.includes("flash-lite")) return undefined;
  // Everything else (Hydrogen, Flash, Gemma 4): "low" keeps thinking
  // short and is accepted by every current Gemini model.
  return "low";
}
