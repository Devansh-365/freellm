import type { ModelObject } from "../types.js";
import { BaseProvider, parseApiKeys } from "./base.js";
import {
  type CatalogEntry,
  type DiscoveryProviderOptions,
  type ModelCapabilities,
  ModelDiscovery,
  hasZeroPrice,
  isRetired,
  producesText,
} from "./model-discovery.js";

const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";

/** `:free` IDs that cannot serve plain chat. */
const NON_CHAT_PREFIXES = [
  // Constrained decoder that only ever emits a tool call.
  "scaledown/toolcall",
  // Music generation.
  "google/lyria-",
];

/**
 * OpenRouter's free marker is the `:free` ID suffix. Zero price alone
 * over-counts (stealth, router and music models are also $0), so it is
 * only a guard: a `:free` ID with a nonzero price is skipped.
 *
 * Excluded even when free:
 * - `~` alias IDs such as `~recursive/flint-latest:free`, which duplicate
 *   the canonical ID they point at;
 * - `stealth/*` models, which are unannounced and can vanish;
 * - `openrouter/*` routers such as `openrouter/free`, which pick a random
 *   model rather than being one;
 * - non-chat models (Lyria, `scaledown/toolcall:free`);
 * - models whose retirement or expiration date has passed.
 */
export function isOpenRouterFreeChatModel(entry: CatalogEntry, now: number): boolean {
  const { id } = entry;
  if (!id.endsWith(":free")) return false;
  if (id.startsWith("~")) return false;
  if (id.startsWith("stealth/")) return false;
  if (id.startsWith("openrouter/")) return false;
  if (NON_CHAT_PREFIXES.some((prefix) => id.startsWith(prefix))) return false;
  if (!producesText(entry)) return false;
  if (!hasZeroPrice(entry)) return false;
  if (isRetired(entry, now)) return false;
  return true;
}

/**
 * Served until discovery succeeds, best first. The default model leads;
 * Nemotron 3.5 Super VL is the first vision model, so vision requests on
 * meta-models land there. These are the `:free` IDs from
 * openrouter.ai/api/v1/models on 2026-12-05, minus the
 * `~recursive/flint-latest:free` alias and `scaledown/toolcall:free`.
 */
export const OPENROUTER_SEED_MODELS: readonly CatalogEntry[] = [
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
    id: "google/gemma-4-31b-it:free",
    context_length: 262_144,
    architecture: { input_modalities: ["image", "text", "video"], output_modalities: ["text"] },
    supported_parameters: ["tools", "response_format", "reasoning"],
  },
  {
    id: "google/gemma-4-26b-a4b-it:free",
    context_length: 262_144,
    architecture: { input_modalities: ["image", "text", "video"], output_modalities: ["text"] },
    supported_parameters: ["tools", "response_format", "reasoning"],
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
 * OpenRouter `:free` models, used as a late fallback.
 *
 * Free keys get 20 RPM and 50 requests per day (1,000 per day after a
 * one-time $10 credit purchase). Errors need nothing special here:
 * complete() returns the upstream Response untouched, so a 402 (no
 * credits, or a negative balance, which can hit free models too) reaches
 * the router's status-based failover. Mid-stream rate limits arrive as an
 * SSE chunk with `finish_reason: "error"` on HTTP 200 and pass through
 * the streaming pipeline.
 */
export class OpenRouterProvider extends BaseProvider {
  readonly id = "openrouter";
  readonly name = "OpenRouter";
  override readonly supportsStreamUsage = true;

  private readonly discovery: ModelDiscovery;

  constructor(options: DiscoveryProviderOptions = {}) {
    super();
    this.discovery = new ModelDiscovery({
      providerId: this.id,
      url: () => `${this.baseUrl}/models`,
      seed: OPENROUTER_SEED_MODELS,
      filter: isOpenRouterFreeChatModel,
      isEnabled: () => this.isEnabled(),
      fetchFn: options.fetchFn,
      now: options.now,
    });
    this.startDiscovery();
  }

  get baseUrl(): string {
    return process.env.OPENROUTER_BASE_URL ?? DEFAULT_BASE_URL;
  }

  get models(): ModelObject[] {
    return this.discovery.models;
  }

  /** Resolves when the in-flight discovery settles (at once if none). Never rejects. */
  discoverySettled(): Promise<void> {
    return this.discovery.pending ?? Promise.resolve();
  }

  /** Catalog capabilities for a prefixed model ID such as "openrouter/x:free". */
  modelCapabilities(modelId: string): ModelCapabilities | undefined {
    return this.discovery.capabilities(modelId);
  }

  protected getApiKeys(): string[] {
    return parseApiKeys(process.env.OPENROUTER_API_KEY);
  }

  /** OpenRouter asks free-tier callers to identify the app with these headers. */
  protected override extraHeaders(): Record<string, string> {
    return {
      "HTTP-Referer": "https://github.com/Devansh-365/freellm",
      "X-Title": "FreeLLM",
    };
  }

  /**
   * Kick off the first discovery. The catalog is public, but a provider
   * without a key is disabled and makes no network call.
   */
  private startDiscovery(): void {
    if (!this.isEnabled()) return;
    void this.discovery.refresh();
  }
}
