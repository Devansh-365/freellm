# ADR-0002: Add five free-tier-trains providers, with model discovery for aggregators

## Status

Accepted (2026-12-06)

## Context

After ADR-0001, FreeLLM had 5 providers and 12 hosted models. A December 2026 research report (`reports/New free LLM providers and models.md`, not committed) checked roughly 90 providers against the project's bar: a key without a card, a renewing free tier, and an OpenAI-compatible endpoint. It found two kinds of gain:

- **More capacity inside the existing providers.** Cloudflare's default model, Llama 3.3 70B, used about 129 Neurons per short request, so the 10,000 Neuron daily allowance covered about 77 requests. Gemma 4 26B covers about 440. Gemini, NVIDIA NIM and Cloudflare also had new free models.
- **Five new providers that pass the bar.** Every independent US and EU inference cloud had gone card-first or shut down. The five that remain all keep or may train on free traffic:
  - **Kilo Gateway**: no key or account, 200 requests per hour per IP. Every free model carries `mayTrainOnYourPrompts: true`.
  - **Amazon Nova API**: 20 RPM and 500 requests a day per Nova 2 model. Amazon describes it as an environment for experimentation, not production, keeps prompts and may review them. Keys may not be shared. Availability outside the US is unverified.
  - **OpenRouter `:free`**: 20 RPM and 50 requests a day, or 1,000 a day after a one-time $10 credit purchase. OpenRouter does not train, but about half of its free upstreams may.
  - **Z.ai GLM Flash**: free models with unpublished limits; third parties report one concurrent request. The privacy policy lists training as a purpose, and the parent company, Zhipu, has been on the US Entity List since 2025-01-16.
  - **Requesty**: 20 RPM and 200 requests a day across 4 free models that Requesty calls "free for now". Its terms let it use free-plan requests to some models to improve its service. Whether signup needs a card is unverified.

The report also found that the README's example of stacking Groq keys from separate organizations is what Groq's Acceptable Use Policy prohibits, and that aggregator free pools churn monthly. OpenRouter listed 12 `:free` models in December, down from about 18 in September, and 7 of the 12 had appeared after 15 October.

Constraints from ADR-0001 still apply: free providers only, no database, everything in process memory, an OpenAI-compatible surface, `X-FreeLLM-Privacy: no-training` keeps working, and unknown models get 400 `model_not_supported` before routing.

## Decision

1. **Ship the work as two releases.** v2.1.0 (released 2026-12-06) covered the existing providers only: the Cloudflare default moved to Gemma 4 26B, 13 models were added to Cloudflare, Gemini and NIM, Ollama's default moved to `gemma4:e4b`, more upstream error shapes now fail over, and the README and website stopped suggesting key stacking across accounts. The Gemini meta-model default stayed `gemini-3.5-flash-lite`; the new Gemini models are direct targets, each with its own quota. v2.2.0 adds the five new providers and model discovery, and is the subject of the rest of this ADR.
2. **Add five providers, each labeled `free-tier-trains`**, so the `no-training` pool stays Groq, Cloudflare and Ollama:
   - **Kilo Gateway (`kilo`)**: keyless, but off unless `KILO_ENABLED=true`. Its rate-limit window is one hour, not one minute.
   - **Amazon Nova (`nova`)**: enabled by the operator's own `NOVA_API_KEY`. Static list of `nova-2-pro-v1` and `nova-2-lite-v1`. A named `tool_choice` is sent as `required`, with `tools` narrowed to that function, because Nova accepts only `auto`, `required` and `none`. HTML 500 responses for a missing or bad key put the key on a 600-second cooldown instead of tripping the circuit breaker.
   - **OpenRouter (`openrouter`)**: enabled by `OPENROUTER_API_KEY`. Only `:free` models, found by discovery. A 402 fails over, as in v2.1.0.
   - **Z.ai (`zai`)**: off unless both `ZAI_API_KEY` and `ZAI_ENABLED=true` are set. Static list of `glm-4.7-flash` and `glm-4.6v-flash`. One request in flight at a time, with up to 3 more queued. A request that finds the queue full fails over to the next provider at once, and a queued request gives up when its deadline passes.
   - **Requesty (`requesty`)**: enabled by `REQUESTY_API_KEY`. Static list of the 4 models its public catalog prices at $0.
3. **Put the new providers after the original four in both meta-model orders**, with local Ollama last. A provider that is not enabled is skipped.
   - `free-fast`: Groq, Cloudflare, Gemini, NVIDIA NIM, Amazon Nova, OpenRouter, Z.ai, Requesty, Kilo, Ollama.
   - `free-smart`: Gemini, NVIDIA NIM, Groq, Cloudflare, Amazon Nova, OpenRouter, Z.ai, Requesty, Kilo, Ollama.
4. **Discover models for Kilo and OpenRouter, with a static seed.** Both publish their full catalog keylessly. The provider serves a built-in seed list from construction, starts one catalog fetch (5-second timeout) only when it is enabled, and swaps in the filtered result on success. On failure or an empty result it keeps the current list and logs a warning. Results live for 6 hours; after that, the next read starts one background refresh and keeps serving the stale list until it settles. The free marker is `isFree === true` on Kilo (stealth models excluded unless `KILO_STEALTH_MODELS=true`) and the `:free` suffix on OpenRouter (alias IDs, stealth models, the `openrouter/free` router and non-chat models excluded). Tests inject a `fetchFn`, so no test reaches the network. All other providers keep static lists: Nova and Z.ai need a key even to list models, and Requesty's 4 free models are stable enough to hardcode.
5. **Write one `BaseProvider` subclass per provider**, not a configuration-driven factory.

## Consequences

### Positive

- The catalog grows to 10 providers and 30+ hosted models, plus any local Ollama model. The exact count depends on which providers are enabled and on the Kilo and OpenRouter free lists at startup.
- Documented free capacity adds up to 4,800 requests a day per IP from Kilo, about 1,000 a day from Nova if its limits are per model, 200 from Requesty and 50 (or 1,000) from OpenRouter. Z.ai's capacity is unknown.
- New vision models: GLM-4.6V Flash, both Nova 2 models, and vision-capable free models on OpenRouter and Kilo such as Nemotron 3.5 Super VL.
- The Kilo and OpenRouter free lists stay current without a release.
- The privacy line is unchanged: `X-FreeLLM-Privacy: no-training` still routes only to Groq, Cloudflare and Ollama.

### Negative

- None of the new capacity is private. Every new provider keeps or may train on prompts.
- The new providers are less independent than their number suggests. Kilo's free pool mostly mirrors OpenRouter's, and the same Nemotron weights are free on NIM, OpenRouter, Kilo and Requesty. One decision by NVIDIA or OpenRouter could remove several of them at once.
- Discovery adds an async dependency on two external catalogs and a second code path next to the static lists. A model that only discovery knows about returns 400 `model_not_supported` until the first fetch completes.
- Kilo's limit is per IP, so a shared deployment splits one 200 requests per hour budget across all its users.
- Ten providers means ten entries to keep current in `privacy.ts`, `rate-limiter.ts`, `config.ts` and the docs.
- Several facts are unverified without live keys: Nova outside the US, Z.ai's exact model IDs and concurrency limit, whether Requesty's signup needs a card, and Kilo's 429 response shape.

### Neutral

- Z.ai is off by default because of the Entity List listing and because its terms contain broad clauses on third-party software and traffic redirection whose application to a self-hosted gateway is unclear. Operators who enable it do so on purpose.
- Nova is enabled only by the operator's own key, and the docs state it is for experimentation, not production.
- OpenRouter is now both a comparison target on the website and an optional upstream. The website says so, and no longer claims that prompts stay on the operator's server when a hosted provider answers.

## Alternatives Considered

**Static catalogs for every provider.**
Rejected for Kilo and OpenRouter: their free pools change monthly, so a hardcoded list would go stale between releases. Kept for every other provider.

**Dynamic discovery for every provider.**
Rejected: Nova and Z.ai need a key even to list models, most `/models` endpoints expose no tool or vision metadata, and the fail-fast model check needs a list that exists before the first request. Discovery for NIM stays a follow-up.

**A configuration-driven provider factory.**
Rejected: 4 of the 5 new providers have quirks of their own (keyless auth with discovery, HTML error bodies, a concurrency-1 queue, `:free` filtering). A factory would need escape hatches as complex as the subclasses.

**One release for everything.**
Rejected: the catalog swaps on existing providers were low risk and high reward, so v2.1.0 shipped them first while the new providers were built and reviewed.

**Enable Kilo automatically because it needs no key.**
Rejected: the keyless sentinel would turn Kilo on for every install and send prompts to a provider that may train on them without the operator choosing it.

**Leave Z.ai out.**
Rejected: `glm-4.6v-flash` is a free vision model, and Z.ai has offered a free Flash model continuously since at least 2025. Off by default addresses the Entity List and terms concerns while keeping it available.

**Wait for a keyed check of Requesty's signup before adding it.**
Rejected: Requesty only turns on when an operator sets a key, so an operator who cannot sign up without a card is unaffected. The docs mark the card question as unverified.

## Follow-ups

- Keyed checks: a Nova key from inside and outside the US, Z.ai's model IDs and concurrency, and Requesty's signup flow.
- Discovery for NIM, whose catalog churns every 3 to 6 months.
- Capability metadata from provider catalogs, including Ollama's capabilities API, to replace name-based vision detection.
- Read the Cloudflare Workers AI and Amazon Nova terms from primary sources.
- Remove `gemini-3.1-flash-lite` before it shuts down on 2027-05-07.
- Re-check Groq's rumored 14 December cut to 10 RPM and 100 requests a day, and move Groq later in `free-fast` if it lands.

## References

- ADR-0001: `docs/adr/0001-free-tier-only-provider-catalog.md`
- Kilo rate limits: https://kilo.ai/docs/getting-started/rate-limits-and-costs
- Kilo model catalog: https://api.kilo.ai/api/gateway/models
- Kilo terms: https://kilo.ai/terms
- Amazon Nova developer page and terms: https://nova.amazon.com/dev
- OpenRouter free-model limits: https://openrouter.ai/docs/api/reference/limits
- OpenRouter terms: https://openrouter.ai/terms
- Z.ai pricing: https://docs.z.ai/guides/overview/pricing
- Z.ai privacy policy: https://docs.z.ai/legal-agreement/privacy-policy
- Z.ai terms of use: https://docs.z.ai/legal-agreement/terms-of-use
- Entity List addition, Federal Register, 2025-01-16: https://www.govinfo.gov/content/pkg/FR-2025-01-16/html/2025-00704.htm
- Requesty free models: https://docs.requesty.ai/features/free-models.md
- Requesty terms: https://www.requesty.ai/terms
- Groq Acceptable Use Policy: https://console.groq.com/docs/legal/ai-policy
