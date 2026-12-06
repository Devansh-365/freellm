import { logger } from "../logger.js";
import type { ChatCompletionRequest, ModelObject } from "../types.js";
import { BaseProvider } from "./base.js";
import {
  type CatalogEntry,
  type DiscoveryProviderOptions,
  type ModelCapabilities,
  ModelDiscovery,
  isRetired,
  producesText,
} from "./model-discovery.js";

const DEFAULT_BASE_URL = "https://api.kilo.ai/api/gateway";

/**
 * Kilo serves free models without a key. A single sentinel "key" lets the
 * base-provider flow (rotation, tracking ID, rate limiter) work the same
 * as everywhere else. It is never sent upstream.
 */
const KEYLESS_SENTINEL = "kilo-anon";

/** Free in Kilo's catalog but unable to serve plain chat. */
const NON_CHAT_PREFIXES = [
  // Constrained decoder that only ever emits a tool call.
  "scaledown/toolcall",
  // Music generation.
  "google/lyria-",
];

/**
 * Kilo's free marker is the boolean `isFree`. The `:free` suffix is not
 * reliable here: 5 of the 14 free models lack it (`kilo-auto/free`,
 * `openrouter/free`, the stealth models), and zero price with
 * `isFree: false` is not free.
 *
 * Stealth models (`stealth/` prefix) are unannounced and can vanish
 * without notice, so they stay out unless KILO_STEALTH_MODELS=true.
 */
export function isKiloFreeChatModel(entry: CatalogEntry, now: number): boolean {
  if (entry.isFree !== true) return false;
  if (entry.id.startsWith("stealth/") && process.env.KILO_STEALTH_MODELS !== "true") return false;
  if (NON_CHAT_PREFIXES.some((prefix) => entry.id.startsWith(prefix))) return false;
  if (!producesText(entry)) return false;
  if (isRetired(entry, now)) return false;
  return true;
}

/**
 * Served until discovery succeeds, best first. `kilo-auto/free` comes
 * first because it is the default model and rotates across the free pool.
 * The rest are the non-stealth `isFree` models from api.kilo.ai on
 * 2026-12-06, minus `scaledown/toolcall:free` (tool calls only). Fields
 * mirror the catalog so the seed goes through the same capability parsing.
 */
export const KILO_SEED_MODELS: readonly CatalogEntry[] = [
  {
    id: "kilo-auto/free",
    context_length: 256_000,
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    supported_parameters: ["max_tokens", "temperature", "tools", "reasoning", "include_reasoning"],
  },
  {
    id: "nvidia/nemotron-3-ultra-550b-a55b:free",
    context_length: 1_000_000,
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    supported_parameters: ["tools", "tool_choice", "reasoning", "reasoning_effort"],
  },
  {
    id: "baidu/ernie-5.5-flash-preview:free",
    context_length: 1_024_000,
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    supported_parameters: ["tools", "structured_outputs", "response_format", "reasoning"],
  },
  {
    id: "nvidia/nemotron-3.5-super-vl:free",
    context_length: 1_000_000,
    architecture: { input_modalities: ["text", "image", "video"], output_modalities: ["text"] },
    supported_parameters: ["tools", "structured_outputs", "response_format", "reasoning"],
  },
  {
    id: "particle-ai/particle-1:free",
    context_length: 1_048_576,
    architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
    supported_parameters: [
      "tools",
      "structured_outputs",
      "response_format",
      "reasoning",
      "logprobs",
    ],
  },
  {
    id: "nvidia/nemotron-3.5-lightning:free",
    context_length: 1_000_000,
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    supported_parameters: ["tools", "reasoning"],
  },
  {
    id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    context_length: 256_000,
    architecture: {
      input_modalities: ["text", "audio", "image", "video"],
      output_modalities: ["text"],
    },
    supported_parameters: ["tools", "reasoning"],
  },
  {
    id: "recursive/flint-v1.1:free",
    context_length: 262_144,
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    supported_parameters: [
      "include_reasoning",
      "logprobs",
      "max_tokens",
      "reasoning",
      "response_format",
      "seed",
      "stop",
      "temperature",
      "tools",
      "top_logprobs",
      "top_p",
    ],
  },
  {
    id: "liquid/lfm-3-1.7b:free",
    context_length: 262_144,
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    supported_parameters: ["tools", "structured_outputs", "response_format", "reasoning"],
  },
];

/**
 * Kilo Gateway, keyless free tier.
 *
 * Opt-in: every free model carries `mayTrainOnYourPrompts: true`, so the
 * provider stays off until KILO_ENABLED=true, even though it needs no key.
 *
 * Rate limits: Kilo documents 200 requests per hour per IP for anonymous
 * use. That window is one hour (3_600_000 ms), not the one-minute window
 * the other providers use, so its rate-limiter entry differs in windowMs
 * as well as maxRequests.
 *
 * Response quirks, none of which need special handling:
 * - Reasoning models can return `content: null` with the text in
 *   `message.reasoning` when max_tokens is small. That is valid OpenAI
 *   shape and the router does not read `content`.
 * - Streams open with an SSE comment (`: KILO PROCESSING`), which the
 *   SSE parser and the streaming pipeline pass through.
 * - The model behind `kilo-auto/free` is reported in the
 *   `x-kilo-resolved-model` header. It is logged, never used for routing.
 */
export class KiloProvider extends BaseProvider {
  readonly id = "kilo";
  readonly name = "Kilo Gateway";
  // Kilo streams always end with a usage chunk.
  override readonly supportsStreamUsage = true;

  private readonly discovery: ModelDiscovery;

  constructor(options: DiscoveryProviderOptions = {}) {
    super();
    this.discovery = new ModelDiscovery({
      providerId: this.id,
      url: () => `${this.baseUrl}/models`,
      seed: KILO_SEED_MODELS,
      filter: isKiloFreeChatModel,
      isEnabled: () => this.isEnabled(),
      fetchFn: options.fetchFn,
      now: options.now,
    });
    this.startDiscovery();
  }

  get baseUrl(): string {
    return process.env.KILO_BASE_URL ?? DEFAULT_BASE_URL;
  }

  get models(): ModelObject[] {
    return this.discovery.models;
  }

  /** Resolves when the in-flight discovery settles (at once if none). Never rejects. */
  discoverySettled(): Promise<void> {
    return this.discovery.pending ?? Promise.resolve();
  }

  /** Catalog capabilities for a prefixed model ID such as "kilo/kilo-auto/free". */
  modelCapabilities(modelId: string): ModelCapabilities | undefined {
    return this.discovery.capabilities(modelId);
  }

  /** Off unless KILO_ENABLED=true. The sentinel key alone must not enable it. */
  override isEnabled(): boolean {
    return process.env.KILO_ENABLED === "true";
  }

  protected getApiKeys(): string[] {
    return this.isEnabled() ? [KEYLESS_SENTINEL] : [];
  }

  /** Kick off the first discovery. A disabled provider makes no network call. */
  private startDiscovery(): void {
    if (!this.isEnabled()) return;
    void this.discovery.refresh();
  }

  /** Same flow as BaseProvider.complete(), minus the Authorization header. */
  override async complete(request: ChatCompletionRequest): Promise<Response> {
    const picked = this.pickKey();
    if (!picked) {
      throw new Error(`Provider ${this.name} is not enabled or is rate-limited`);
    }

    this.stats.totalRequests++;
    this.stats.lastUsedAt = new Date().toISOString();
    this.rateLimiter.recordRequest(picked.trackingId);

    const mapped = this.mapRequest(request);

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...this.extraHeaders() },
      body: JSON.stringify(mapped),
    });

    const resolvedModel = response.headers.get("x-kilo-resolved-model");
    if (resolvedModel) {
      logger.debug(
        { provider: this.id, requestedModel: mapped.model, resolvedModel },
        "kilo resolved model",
      );
    }

    this.attachResponseToKey(response, picked.trackingId);
    return response;
  }
}
