# ADR-0001: Ship only providers and models with a working free tier

## Status

Accepted (2026-12-05)

## Context

FreeLLM promises "zero dollars": every provider it routes to should be usable on a free tier. A December 2026 audit (`reports/FreeLLM provider free tier audit.md`, not committed) found that this was no longer true:

- **GitHub Models** was retired by GitHub on 2026-07-30. Its endpoint now answers every request with `200 text/plain "OK"`, which the router counts as a success before failing to parse it, so it never failed over.
- **Mistral** no longer gives free accounts API access. Free keys get HTTP 402.
- **Cerebras** replaced its free tier with a one-time $5 credit that needs a payment card and expires after 30 days.
- **NVIDIA NIM** still has a free prototyping trial, but NVIDIA retired all 7 catalog models (410 Gone or 404).
- **Google Gemini** still has a free tier, but deprecated both catalog models on 2026-12-01 and silently routes them to Gemini 3.x models. Those reject the `reasoning_effort: "none"` the gateway injected, with a 400 that the router does not fail over on.
- **Cloudflare Workers AI** still gives 10,000 Neurons a day, but 3 of 6 catalog models are retired and 1 had the wrong namespace.

Constraints: no database, everything in process memory, OpenAI-compatible surface, and the project north star ("does this help someone get more value out of free LLM APIs?").

## Decision

1. **Remove a provider entirely when its free API tier is gone.** Delete the GitHub Models, Mistral and Cerebras adapters, their registry entries, priority-list slots, default models, rate-limit defaults, privacy catalog entries, env vars and docs. Log a boot warning when one of their API keys is still set, so operators upgrading notice.
2. **For a provider whose free tier survives, remove dead model IDs, and replace them only when the provider would otherwise have no working default.** NIM and Gemini get replacements taken from each provider's live catalog (NIM: `nvidia/nemotron-3.5-lightning-30b-a3b`, `nvidia/nemotron-3-ultra-550b-a55b`, `moonshotai/kimi-k3.1-pro`, `z-ai/glm-5.3-flash`; Gemini: `gemini-3.5-flash-lite`, `gemini-4-hydrogen`). Cloudflare keeps its two working models plus the corrected Mistral ID, with no additions.
3. **Change provider adapters only where the replacement models need it.** Gemini no longer sends `"none"` as a default reasoning effort. NIM sends JSON Schema as a top-level `guided_json`, because current Nemotron models reject `nvext.guided_json` with a 400 that would not fail over.
4. **Reject unknown models with 400 `model_not_supported` before routing.** Removing IDs makes requests for them common. Without this they return 429 `all_providers_exhausted` with a retry hint, so clients would retry requests that can never succeed.

## Consequences

### Positive

- Every provider and model the gateway lists is free to use as of December 2026, and the README's claims match the code.
- The four live failure modes found in the audit are gone: GitHub's fake 200, Gemini's 400 on `"none"`, NIM's 410s, and Mistral's 402s.
- Clients requesting removed or misspelled models get a clear, non-retryable error.

### Negative

- Operators with paid Mistral or Cerebras keys lose those providers. Their requests to `mistral/*` and `cerebras/*` now return 400.
- The catalog shrinks from 8 providers and 29 hosted models to 5 providers and 12 hosted models (plus any local Ollama model), so aggregate free capacity is lower.
- The replacement NIM and Gemini models were chosen from provider docs and keyless probes, not tested with real keys. Tool calling on the new NIM models and NIM's top-level `guided_json` need a live check.
- Hosted catalogs churn quickly (NIM models last about 3 to 6 months), so a hardcoded list will go stale again.

### Neutral

- `TrainingPolicy` keeps the `configurable` value even though no shipped provider uses it now.
- NVIDIA NIM's privacy label moves from `no-training` to `free-tier-trains`, because NVIDIA's API Trial Terms (section 3.3) allow training on de-identified content. `X-FreeLLM-Privacy: no-training` requests now route only to Groq, Cloudflare and Ollama.

## Alternatives Considered

**Keep Mistral and Cerebras as opt-in paid providers, excluded from the free meta-models.**
Rejected: it contradicts the project's free-only identity and keeps two adapters to maintain for a use case the gateway does not target. It is easy to bring back from git history if paid providers become a goal.

**Remove dead models without replacements.**
Rejected for NIM and Gemini: both providers would be left enabled with no working model, so meta-model routing would resolve to nothing on a provider that is still free.

**Load model lists dynamically from each provider's `/models` endpoint.**
Deferred: it fixes churn for good but needs a capability source (tools, vision) that most `/models` endpoints do not expose, plus caching and failure handling. Worth its own ADR.

## References

- GitHub Models retirement: https://github.blog/changelog/2026-07-30-github-models-is-now-retired/
- Mistral usage limits (Free mode has no API usage): https://docs.mistral.ai
- Cerebras rate limits and trial credit: https://inference-docs.cerebras.ai
- Gemini deprecations: https://aistudio.google.com/docs/deprecations
- NVIDIA NIM hosted models: https://integrate.api.nvidia.com/v1/models
- NIM structured output report: https://github.com/NVIDIA/auto-ontology/issues/440
- Cloudflare Workers AI models: https://developers.cloudflare.com/workers-ai/models/
