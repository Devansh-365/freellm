import type { ChatCompletionRequest, ModelObject } from "../types.js";
import { BaseProvider, parseApiKeys } from "./base.js";

// Name-based stopgap until the gateway reads Ollama's capabilities API.
// gemma4 and qwen3 cover the current multimodal families (gemma4:e4b is
// the default model and takes text and image input).
const VISION_NAME_PATTERNS = [
  "llava",
  "vision",
  "bakllava",
  "moondream",
  "cogvlm",
  "minicpm-v",
  "gemma4",
  "qwen3",
];

/** Placeholder key used when Ollama runs without auth (the local default). */
const KEYLESS_SENTINEL = "ollama";

function isVisionModel(modelName: string): boolean {
  const lower = modelName.toLowerCase();
  return VISION_NAME_PATTERNS.some((p) => lower.includes(p));
}

/** Keys from `OLLAMA_API_KEY` (comma-separated, like every other provider). */
function configuredApiKeys(): string[] {
  return parseApiKeys(process.env.OLLAMA_API_KEY);
}

export class OllamaProvider extends BaseProvider {
  readonly id = "ollama";
  readonly name = "Ollama";

  get baseUrl(): string {
    return (process.env.OLLAMA_BASE_URL ?? "http://localhost:11434") + "/v1";
  }

  get models(): ModelObject[] {
    const raw = process.env.OLLAMA_MODELS ?? "";
    if (!raw.trim()) return [];
    return raw
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean)
      .map((m) => ({
        id: `ollama/${m}`,
        object: "model" as const,
        created: 1700000000,
        owned_by: "ollama",
        provider: "ollama",
        ...(isVisionModel(m) ? { supportsVision: true } : {}),
      }));
  }

  /**
   * `OLLAMA_BASE_URL` is what enables Ollama. A local server needs no API
   * key, so by default we return a single sentinel "key" and the rest of
   * the base-provider flow (rotation, tracking ID, rate limiter) works
   * uniformly across all providers.
   *
   * `OLLAMA_API_KEY` is optional, for hosts that require auth such as
   * Ollama Cloud. When it is set, its keys replace the sentinel and
   * complete() sends them as a bearer token. It does not enable the
   * provider on its own.
   */
  protected getApiKeys(): string[] {
    if (!process.env.OLLAMA_BASE_URL) return [];
    const keys = configuredApiKeys();
    return keys.length > 0 ? keys : [KEYLESS_SENTINEL];
  }

  /**
   * Ollama overrides complete() so the keyless sentinel is never sent as
   * an Authorization header. The header is added only when
   * `OLLAMA_API_KEY` is set.
   */
  async complete(request: ChatCompletionRequest): Promise<Response> {
    const picked = this.pickKey();
    if (!picked) {
      throw new Error(`Provider ${this.name} is not configured`);
    }

    this.stats.totalRequests++;
    this.stats.lastUsedAt = new Date().toISOString();
    this.rateLimiter.recordRequest(picked.trackingId);

    const mapped = this.mapRequest(request);

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (configuredApiKeys().length > 0) {
      headers.Authorization = `Bearer ${picked.key}`;
    }

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(mapped),
    });

    // Attribute the response to the picked key for onSuccess/onRateLimit hooks.
    // Use the protected helper from BaseProvider.
    this.attachResponseToKey(response, picked.trackingId);
    return response;
  }
}
