/**
 * Provider privacy / training-policy catalog.
 *
 * Each entry states whether the provider trains its models on data sent
 * through its free tier, sourced from the provider's public terms of
 * service. The `last_verified` date is when a human last checked the
 * source and confirmed the policy still matched our mark.
 *
 * Clients can require a specific posture per-request via the header
 *
 *     X-FreeLLM-Privacy: no-training
 *
 * which makes the router filter candidate providers to only those marked
 * `no-training` before picking one. If no eligible provider exists for
 * the requested model, the router throws a typed error the caller can
 * surface to the user.
 *
 * This file is the single source of truth. If you update an entry, bump
 * its `last_verified` date and update the matching website page at
 * apps/web/src/content/docs/privacy.mdx.
 */

export type TrainingPolicy =
  /** Provider contractually does not train on free-tier requests. */
  | "no-training"
  /** Provider trains on free-tier requests (e.g. Gemini free). */
  | "free-tier-trains"
  /** Operator must opt out per the provider's own terms (e.g. a workspace setting). */
  | "configurable"
  /** Local / self-hosted model, no upstream data leaves the machine. */
  | "local";

export interface ProviderPrivacy {
  policy: TrainingPolicy;
  /** Public URL documenting the policy on the provider's own site. */
  source_url: string;
  /** ISO date (YYYY-MM-DD) when the policy was last human-verified. */
  last_verified: string;
  /** Optional human note. */
  note?: string;
}

/**
 * Catalog keyed by provider id. MUST cover every provider in
 * registry.ts. The exhaustiveness test in tests/privacy.test.ts will
 * fail if a new provider is added without an entry here.
 */
export const PROVIDER_PRIVACY: Record<string, ProviderPrivacy> = {
  groq: {
    policy: "no-training",
    source_url: "https://groq.com/terms-of-use/",
    last_verified: "2026-04-09",
    note: "Groq terms state inputs and outputs are not used to train Groq models.",
  },
  gemini: {
    policy: "free-tier-trains",
    source_url: "https://ai.google.dev/gemini-api/terms",
    last_verified: "2026-12-06",
    note: "Gemini free tier may use prompts to improve Google products; paid tier does not.",
  },
  nim: {
    policy: "free-tier-trains",
    source_url:
      "https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf",
    last_verified: "2026-12-06",
    note: "NVIDIA API Trial Terms (section 3.3) let NVIDIA use de-identified user and generated content to improve its products, including AI models. The old service-specific terms covered the paid service, not the free trial.",
  },
  cloudflare: {
    policy: "no-training",
    source_url: "https://developers.cloudflare.com/workers-ai/privacy/",
    last_verified: "2026-04-13",
    note: "Cloudflare Workers AI privacy docs state inputs and outputs are not used for training.",
  },
  nova: {
    policy: "free-tier-trains",
    source_url: "https://nova.amazon.com/dev",
    last_verified: "2026-12-06",
    note: "Amazon keeps prompts and outputs and may use them, with human review, to improve its models. For experimentation, not production. The developer terms page renders client-side and was not read in full.",
  },
  openrouter: {
    policy: "free-tier-trains",
    source_url: "https://openrouter.ai/terms",
    last_verified: "2026-12-06",
    note: "OpenRouter itself does not train, but about half of the upstreams serving :free models may log or train on prompts.",
  },
  zai: {
    policy: "free-tier-trains",
    source_url: "https://docs.z.ai/legal-agreement/privacy-policy",
    last_verified: "2026-12-06",
    note: "The privacy policy lists model training as a purpose. Operated by a Singapore entity; the parent company Zhipu has been on the US Entity List since 2025-01-16.",
  },
  requesty: {
    policy: "free-tier-trains",
    source_url: "https://www.requesty.ai/terms",
    last_verified: "2026-12-06",
    note: "Free plan data is licensed for training under section 4.6 of the terms.",
  },
  kilo: {
    policy: "free-tier-trains",
    source_url: "https://kilo.ai/terms",
    last_verified: "2026-12-06",
    note: "Kilo's model catalog flags every free model with mayTrainOnYourPrompts: true.",
  },
  ollama: {
    policy: "local",
    source_url: "https://github.com/ollama/ollama",
    last_verified: "2026-04-09",
    note: "Ollama runs locally; data never leaves the host.",
  },
};

/** Return the policies that satisfy a caller-requested posture. */
export function policiesAllowedBy(requested: PrivacyRequest): Set<TrainingPolicy> {
  if (requested === "no-training") {
    return new Set<TrainingPolicy>(["no-training", "local"]);
  }
  // Default: accept every policy. "any" is the non-strict fallback.
  return new Set<TrainingPolicy>(["no-training", "free-tier-trains", "configurable", "local"]);
}

/** Allowed values for the X-FreeLLM-Privacy header. */
export type PrivacyRequest = "any" | "no-training";

const ACCEPTED = new Set<PrivacyRequest>(["any", "no-training"]);

/**
 * Parse the inbound X-FreeLLM-Privacy header. Unknown/missing values
 * become `any` (no filtering) so existing callers see no change.
 */
export function parsePrivacyHeader(value: unknown): PrivacyRequest {
  if (typeof value !== "string") return "any";
  const normalized = value.trim().toLowerCase();
  return ACCEPTED.has(normalized as PrivacyRequest) ? (normalized as PrivacyRequest) : "any";
}

/** True if the provider's declared policy satisfies the request. */
export function providerSatisfiesPrivacy(providerId: string, requested: PrivacyRequest): boolean {
  if (requested === "any") return true;
  const entry = PROVIDER_PRIVACY[providerId];
  if (!entry) return false; // Unknown provider: fail closed.
  return policiesAllowedBy(requested).has(entry.policy);
}

/**
 * How many days since the catalog entry was last verified? Used by a
 * boot-time warning when any entry is older than 90 days.
 */
export function daysSinceVerified(entry: ProviderPrivacy, now: number = Date.now()): number {
  const verified = Date.parse(entry.last_verified);
  if (!Number.isFinite(verified)) return Number.POSITIVE_INFINITY;
  const diffMs = now - verified;
  return Math.floor(diffMs / (1000 * 60 * 60 * 24));
}
