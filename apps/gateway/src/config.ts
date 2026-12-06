/** Provider IDs ordered by speed (lowest latency first). */
export const FAST_PRIORITY = [
  "groq",
  "cloudflare",
  "gemini",
  "nim",
  "nova",
  "openrouter",
  "zai",
  "requesty",
  "kilo",
  "ollama",
] as const;

/** Provider IDs ordered by intelligence (most capable first). */
export const SMART_PRIORITY = [
  "gemini",
  "nim",
  "groq",
  "cloudflare",
  "nova",
  "openrouter",
  "zai",
  "requesty",
  "kilo",
  "ollama",
] as const;

/** The set of meta-model names that trigger multi-provider routing. */
export const META_MODELS = new Set(["free", "free-fast", "free-smart"]);

/** Default concrete model to use per provider when a meta-model is requested. */
export const DEFAULT_MODELS: Record<string, string> = {
  groq: "openai/gpt-oss-120b",
  gemini: "gemini-3.5-flash-lite",
  nim: "nvidia/nemotron-3.5-lightning-30b-a3b",
  cloudflare: "@cf/google/gemma-4-26b-a4b-it",
  nova: "nova-2-pro-v1",
  openrouter: "nvidia/nemotron-3-ultra-550b-a55b:free",
  zai: "glm-4.7-flash",
  requesty: "nvidia/nemotron-3.5-lightning-30b-a3b",
  kilo: "kilo-auto/free",
  ollama: "gemma4:e4b",
};

/**
 * Upstream 4xx codes that are surfaced to the caller instead of failing
 * over, unless routing/upstream-errors.ts classifies the response as
 * provider-scoped (bad key, no access, model missing on that provider).
 * Strict mode always surfaces them.
 */
export const NON_RETRIABLE_STATUSES = new Set([400, 401, 402, 403, 404]);

/**
 * The subset of NON_RETRIABLE_STATUSES that is always provider-scoped:
 * another provider can still serve the request, so non-strict routes fail
 * over. A 400 is provider-scoped only when its body says the model is
 * missing or inaccessible.
 */
export const PROVIDER_SCOPED_STATUSES = new Set([401, 402, 403, 404]);

/** Meta-model entries returned by GET /v1/models. */
export const META_MODEL_ENTRIES = [
  {
    id: "free",
    object: "model" as const,
    created: 1700000000,
    owned_by: "freellm",
    provider: "freellm",
  },
  {
    id: "free-fast",
    object: "model" as const,
    created: 1700000000,
    owned_by: "freellm",
    provider: "freellm",
  },
  {
    id: "free-smart",
    object: "model" as const,
    created: 1700000000,
    owned_by: "freellm",
    provider: "freellm",
  },
];
