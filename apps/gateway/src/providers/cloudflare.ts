import type { ModelObject } from "../types.js";
import { BaseProvider, parseApiKeys } from "./base.js";

/**
 * Cloudflare Workers AI (OpenAI-compatible) adapter.
 *
 * Cloudflare exposes an OpenAI-compatible Chat Completions endpoint under
 * each account at
 * `https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1`, so
 * there are two env-var dependencies rather than the usual one:
 *
 *   - `CLOUDFLARE_ACCOUNT_ID` is embedded in the base URL path.
 *   - `CLOUDFLARE_API_KEY` is the bearer token (comma-separated for
 *     rotation, same shape as every other provider).
 *
 * Two design choices worth flagging:
 *
 * 1. `baseUrl` is a getter, not a static string. It reads
 *    `CLOUDFLARE_ACCOUNT_ID` every time so test env overrides and
 *    runtime config changes take effect without re-instantiating the
 *    provider. This matches the Ollama pattern where the base URL is
 *    env-driven.
 *
 * 2. `getApiKeys()` returns `[]` when EITHER env var is unset, regardless
 *    of the other. If we only checked `CLOUDFLARE_API_KEY`, a configured
 *    key plus a missing account id would produce a request against a URL
 *    with an empty account segment ("/accounts//ai/v1/chat/completions"),
 *    which is both wasteful and leaks the key to an unrelated path.
 *    Requiring both variables together keeps `isEnabled()` honest.
 *
 * Model ids are carried through verbatim. The base `mapRequest` strips
 * the `cloudflare/` prefix, leaving `@cf/google/gemma-4-26b-a4b-it` as the
 * model id Cloudflare expects. No override is needed.
 */
export class CloudflareProvider extends BaseProvider {
  readonly id = "cloudflare";
  readonly name = "Cloudflare Workers AI";

  get baseUrl(): string {
    if (process.env.CLOUDFLARE_BASE_URL) return process.env.CLOUDFLARE_BASE_URL;
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
    return `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`;
  }

  // Ordered roughly cheapest capable model first, by Workers AI neurons
  // per million input/output tokens (free tier: 10,000 neurons/day). The
  // router resolves meta-models to DEFAULT_MODELS.cloudflare (Gemma 4) and
  // vision requests to the first entry with supportsVision.
  //
  // None of the five models added in December 2026 is on Cloudflare's
  // JSON-mode supported list (developers.cloudflare.com/workers-ai/
  // features/json-mode/, checked 2026-12-06), and neither is Mistral Small
  // 3.1. Only Llama 3.3 70B is, so do not advertise JSON mode for the rest.
  //
  // Removed in December 2026: llama-3.2-3b-instruct and
  // deepseek-r1-distill-qwen-32b (deprecated 2026-11-20, now 410),
  // llama-3.1-8b-instruct-fast (dropped from the catalog in September),
  // and Qwen2.5 Coder 32B (no function calling, 32K context).
  readonly models: ModelObject[] = [
    {
      // 9,091 / 27,273 neurons per M tokens, 256K context, tools, vision.
      id: "cloudflare/@cf/google/gemma-4-26b-a4b-it",
      object: "model",
      created: 1700000000,
      owned_by: "google",
      provider: "cloudflare",
      supportsVision: true,
    },
    {
      // 5,500 / 36,400 neurons per M tokens, 131K context, tools.
      id: "cloudflare/@cf/zai-org/glm-4.7-flash",
      object: "model",
      created: 1700000000,
      owned_by: "zai-org",
      provider: "cloudflare",
    },
    {
      // 18,182 / 27,273 neurons per M tokens, 128K context, tools.
      id: "cloudflare/@cf/openai/gpt-oss-20b",
      object: "model",
      created: 1700000000,
      owned_by: "openai",
      provider: "cloudflare",
    },
    {
      // 31,818 / 68,182 neurons per M tokens, 128K context, tools.
      id: "cloudflare/@cf/openai/gpt-oss-120b",
      object: "model",
      created: 1700000000,
      owned_by: "openai",
      provider: "cloudflare",
    },
    {
      // 31,876 / 50,488 neurons per M tokens, 128K context, tools, vision.
      // Cloudflare's namespace for this model is "mistralai", not "mistral".
      id: "cloudflare/@cf/mistralai/mistral-small-3.1-24b-instruct",
      object: "model",
      created: 1700000000,
      owned_by: "mistral",
      provider: "cloudflare",
      supportsVision: true,
    },
    {
      // 26,668 / 204,805 neurons per M tokens, 24K context, tools. Was the
      // default until December 2026; output is expensive in neurons.
      id: "cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      object: "model",
      created: 1700000000,
      owned_by: "meta",
      provider: "cloudflare",
    },
    {
      // 40,909 / 290,909 neurons per M tokens, 262K context, tools, vision.
      // Last resort: the free daily neurons cover only ~34K output tokens.
      id: "cloudflare/@cf/qwen/qwen3.8-27b",
      object: "model",
      created: 1700000000,
      owned_by: "qwen",
      provider: "cloudflare",
      supportsVision: true,
    },
  ];

  /**
   * Returns configured keys only when BOTH `CLOUDFLARE_ACCOUNT_ID` and
   * `CLOUDFLARE_API_KEY` are present. See the class-level comment for
   * why both are required together.
   */
  protected getApiKeys(): string[] {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    if (!accountId) return [];
    return parseApiKeys(process.env.CLOUDFLARE_API_KEY);
  }
}
