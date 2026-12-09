<div align="center">

# FreeLLM

![License](https://img.shields.io/badge/license-MIT-green?style=flat-square)
![Version](https://img.shields.io/badge/version-v2.2.0-blue?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue?style=flat-square&logo=typescript&logoColor=white)
![Docker](https://img.shields.io/badge/docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)
![Providers](https://img.shields.io/badge/Providers-10-blueviolet?style=flat-square)
![Models](https://img.shields.io/badge/Models-30+-orange?style=flat-square)
![Tests](https://img.shields.io/badge/tests-501%20passing-success?style=flat-square)

### You shouldn't need a credit card to call an LLM.

One endpoint. 10 providers. 30+ models. Zero dollars.

FreeLLM is an OpenAI-compatible gateway that routes across Groq, Gemini, NVIDIA NIM, Cloudflare Workers AI, Amazon Nova, OpenRouter, Z.ai, Requesty, Kilo Gateway, and Ollama. When one rate-limits, the next one answers. You stop seeing 429s.

Every provider's free quota adds up into one pool: **1,000 requests a day per model on Groq alone**, plus Cloudflare's daily allowance, Gemini, and NVIDIA on top. Including GPT-OSS 120B, Llama 3.3 70B, Gemini 4 Hydrogen, and Kimi K3.1 Pro.

Drop-in for any OpenAI SDK. Swap the base URL. Keep your code.

**[Website](https://freellms.vercel.app)** · **[Docs](https://freellms.vercel.app/introduction/)** · [Quickstart](#quickstart) · [Providers](#supported-providers) · [How it works](#how-it-works) · [Multi-tenant](#multi-tenant-virtual-sub-keys-and-per-user-limits) · [Browser tokens](#browser-safe-short-lived-tokens) · [API](#api-reference) · [Dashboard](#dashboard)

**If you've ever burned $20 testing prompts, [star the repo](https://github.com/Devansh-365/freellm). It helps other builders find it.**

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/_0jAQr?referralCode=3z4ZBN&utm_medium=integration&utm_source=template&utm_campaign=generic) &nbsp; [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Devansh-365/freellm)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard.png">
  <img alt="FreeLLM dashboard with sample data: request totals, provider health with logos, and the live request log" src="docs/screenshots/dashboard-light.png">
</picture>

</div>

## Why this exists

Plenty of providers still have a free tier. Groq, Gemini, NVIDIA, Cloudflare.

But using them is painful.

Each one ships its own SDK. Each one has its own rate limits. Each one goes down at the worst possible time. So you end up writing provider-switching logic, handling 429s, and babysitting API keys across a stack of provider dashboards.

I built FreeLLM because I was tired of paying OpenAI $20 to test a prompt I'd run 30 times in an afternoon.

One line replaces all of that:

```bash
curl http://localhost:3000/v1/chat/completions \
  -d '{"model": "free-fast", "messages": [{"role": "user", "content": "Hello!"}]}'
```

The request goes to the fastest available provider. If that one is rate-limited or down, FreeLLM tries the next. You get a response. Every time.

## What you get

- **Drop-in OpenAI SDK.** Swap your base URL. Keep your code.
- **Automatic failover.** Groq rate-limited? Routes to Cloudflare, then Gemini, then NVIDIA NIM.
- **Three meta-models.** `free-fast` for speed, `free-smart` for reasoning, `free` for max availability.
- **Multi-key rotation.** Rotate keys per provider, each with its own cooldown.
- **Response caching.** Identical prompts return in ~23ms with zero quota burn.
- **Token tracking.** Rolling 24h budget per provider, surfaced in the dashboard.
- **Circuit breakers.** Failing providers get sidelined and tested for recovery.
- **Real-time dashboard.** Provider health, request log, latency, cache hit rate.
- **Transparent routing.** Every response tells you which provider answered, and why.
- **Strict mode.** Opt in and refuse silent provider substitution.
- **Privacy routing.** Skip providers that train on free-tier prompts.
- **Virtual sub-keys.** Issue scoped keys with per-key request and token caps.
- **Per-user rate limits.** Safely expose the gateway to your app's end users.
- **Browser-safe tokens.** Short-lived HMAC-signed tokens for static sites, no auth backend needed.
- **Vision/multimodal routing.** Send image URLs with any meta-model and FreeLLM automatically routes to a vision-capable provider. Direct requests to non-vision models fail fast with a clear error.
- **Streaming tool calls that work.** Gemini and Ollama streaming tool_call bugs normalized at the gateway.
- **JSON mode across all providers.** `json_schema` works on NIM (translated to `guided_json` automatically), and truncated JSON responses carry a warning header so you don't discover the break at parse time.
- **Gemini reasoning handled for you.** Gemini models think before they answer, and at high effort that burns most of your output budget. FreeLLM sets the right `reasoning_effort` per model so your `max_tokens` actually buys you output.
- **Zero cost.** Every provider runs on its free tier.

## Supported providers

| Provider | Models | Free tier | Enable with |
|----------|--------|---------------------|-------------|
| **Groq** | GPT-OSS 120B, GPT-OSS 20B, Qwen3.8 27B (preview) | 30 req/min, 1,000 req/day per model | `GROQ_API_KEY` |
| **Gemini** | Gemini 4 Hydrogen, Gemini 3.8 Flash, Gemini 3.6 Flash, Gemini 3.5 Flash-Lite, Gemini 3.1 Flash-Lite, Gemma 4 26B, Gemma 4 31B | Varies by model; about 15 req/min, 500 req/day on Flash-Lite. Free-tier prompts may be used for training and human review | `GEMINI_API_KEY` |
| **NVIDIA NIM** | Nemotron 3.5 Lightning, Nemotron 3 Ultra, Kimi K3.1 Pro, GLM-5.3 Flash, MiniMax M3.1 Flash, Mistral Large 4, Nemotron 3.5 Super VL | Trial, evaluation only, not for production. Limits not published | `NVIDIA_NIM_API_KEY` |
| **Cloudflare Workers AI** | Gemma 4 26B, GLM-4.7 Flash, GPT-OSS 120B, GPT-OSS 20B, Mistral Small 3.1, Llama 3.3 70B fp8-fast, Qwen3.8 27B | 10,000 Neurons/day shared by all models (about 440 short requests/day on the default Gemma 4 26B) | `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_KEY` |
| **Amazon Nova** | Nova 2 Pro, Nova 2 Lite | 20 req/min, 500 req/day per model. For experimentation, not production | `NOVA_API_KEY` (opt-in, your own key) |
| **OpenRouter** | `:free` models, read from OpenRouter's model list at startup (such as Nemotron 3 Ultra, ERNIE 5.5 Flash, Gemma 4 31B) | 20 req/min, 50 req/day (1,000 req/day after a one-time $10 credit purchase) | `OPENROUTER_API_KEY` |
| **Z.ai** | GLM-4.7 Flash, GLM-4.6V Flash | Limits not published. FreeLLM sends one request at a time | `ZAI_API_KEY` and `ZAI_ENABLED=true` (off by default) |
| **Requesty** | Nemotron 3.5 Lightning, Nemotron 3 Ultra, Nemotron 3 Nano Omni, Gemma 4 31B | 20 req/min, 200 req/day per organization. Requesty calls them "free for now" | `REQUESTY_API_KEY` |
| **Kilo Gateway** | Free models, read from Kilo's model list at startup (such as `kilo-auto/free`, Nemotron 3 Ultra) | 200 req/hour per IP. No key or account | `KILO_ENABLED=true` (opt-in) |
| **Ollama** | Any local model (meta-models prefer `gemma4:e4b`) | Unlimited | `OLLAMA_BASE_URL` and `OLLAMA_MODELS` |

Limits apply per account (a Groq organization, a Google Cloud project), not per key; Kilo Gateway's applies per IP address. **All $0.** The Kilo and OpenRouter free lists change often, so FreeLLM reads them at startup and refreshes them every 6 hours. That is why the hosted model count is given as 30+. Mistral, Cerebras and GitHub Models were removed in December 2026 because their free API tiers ended.

NVIDIA's [API trial terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf) allow use "for internal testing and evaluation purposes, not in production." On Gemini's free tier, Google may use your prompts and responses to improve its products and human reviewers may read them, and the free tier is not for serving users in the EEA, UK or Switzerland ([Gemini API terms](https://ai.google.dev/gemini-api/terms)). Gemini 3.1 Flash-Lite shuts down on 2027-05-07.

Amazon Nova, OpenRouter, Z.ai, Requesty and Kilo Gateway may all keep or train on your prompts. Amazon Nova is for experimentation, not production: Amazon keeps your Nova prompts and may use them, including through human review, to improve its models, and keys may not be shared. Whether Nova keys work outside the US is unverified. OpenRouter says it does not train, but about half of the upstreams behind its free models may. OpenRouter and Requesty forbid multiple accounts to get around limits, and reselling access. Z.ai's [privacy policy](https://docs.z.ai/legal-agreement/privacy-policy) lists model training as a purpose, and its parent company Zhipu has been on the US Entity List since 2025-01-16, so Z.ai is off by default. Whether Requesty's signup needs a card is unverified. Kilo Gateway flags every free model as possibly training on prompts, and everyone behind one IP address shares its 200 req/hour limit.

> Get free keys: [Groq](https://console.groq.com), [Gemini](https://aistudio.google.com), [NVIDIA NIM](https://build.nvidia.com), [Cloudflare Workers AI](https://dash.cloudflare.com), [Amazon Nova](https://nova.amazon.com/dev), [OpenRouter](https://openrouter.ai), [Z.ai](https://z.ai), [Requesty](https://www.requesty.ai). Kilo Gateway needs no key.

## Quickstart

**One-click deploy** (no terminal needed):

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/_0jAQr?referralCode=3z4ZBN&utm_medium=integration&utm_source=template&utm_campaign=generic) &nbsp; [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Devansh-365/freellm)

> FreeLLM is self-hosted software for personal or team use with your own API keys. Deploying it puts it on infrastructure you control, but the provider terms still apply to you. Each provider's free tier has its own rules, including limits on multiple accounts, resale, and use in production. Some free tiers (Google Gemini, NVIDIA NIM trial) are for evaluation or may use your prompts for training, and Gemini's free tier is not for serving users in the EEA, UK or Switzerland. Do not share your deployment URL or expose it to other people's traffic without checking each provider's terms. Read the terms of any provider you enable.

**Or run locally with Docker:**

```bash
docker run -d -p 3000:3000 \
  -e GROQ_API_KEY=gsk_... \
  -e GEMINI_API_KEY=AI... \
  ghcr.io/devansh-365/freellm:latest
```

**Or clone for local dev:**

```bash
git clone https://github.com/Devansh-365/freellm.git
cd freellm
cp .env.example .env   # add your keys
pnpm install && pnpm dev
```

API runs on `http://localhost:3000`. Dashboard on `http://localhost:5173`.

### Use it from anywhere

```python
from openai import OpenAI

client = OpenAI(base_url="http://localhost:3000/v1", api_key="unused")
response = client.chat.completions.create(
    model="free-smart",
    messages=[{"role": "user", "content": "Explain quantum computing in one paragraph."}]
)
print(response.choices[0].message.content)
```

```typescript
import OpenAI from "openai";

const client = new OpenAI({ baseURL: "http://localhost:3000/v1", apiKey: "unused" });
const response = await client.chat.completions.create({
  model: "free-fast",
  messages: [{ role: "user", content: "Hello!" }],
});
```

## How it works

### Meta-models

Don't pick a provider. Pick a strategy.

| Model | What it does | Use when |
|-------|--------------|----------|
| `free` | Rotates across all available providers | You want max uptime |
| `free-fast` | Lowest-latency provider first (Groq, Cloudflare, Gemini, NIM, then Amazon Nova, OpenRouter, Z.ai, Requesty, Kilo, Ollama) | You're building a chatbot or real-time UI |
| `free-smart` | Most capable provider first (Gemini, NIM, Groq, Cloudflare, then Amazon Nova, OpenRouter, Z.ai, Requesty, Kilo, Ollama) | You need stronger reasoning or longer context |

Providers you have not enabled are skipped. Local Ollama is always the last fallback.

Need a specific model? Target it directly: `groq/openai/gpt-oss-120b`, `gemini/gemini-3.5-flash-lite`, `nim/moonshotai/kimi-k3.1-pro`, `nova/nova-2-pro-v1`, `zai/glm-4.7-flash`.

### Multi-key rotation

Every provider env var accepts a comma-separated list. FreeLLM rotates round-robin, and each key gets its own rate-limit budget and cooldown.

```env
GROQ_API_KEY=gsk_your_key   # one key from your own Groq organization
```

> Groq applies rate limits per organization, and its [Acceptable Use Policy](https://console.groq.com/docs/legal/ai-policy) prohibits using multiple accounts or organizations to exceed those limits. Extra keys from the same organization share one quota. Use keys from your own organization only. Multi-key rotation is meant for keys you are entitled to use, not for stacking free quota across accounts.

When you list more than one key and one hits its window, FreeLLM silently uses the next. A 429 on one key only sidelines that key, not the whole provider. Per-key state is exposed via `GET /v1/status`.

Other providers also count free limits per account, not per key (a Google Cloud project for Gemini, an account for Cloudflare), so check each provider's terms before adding keys.

### Response caching

Identical prompts return in **~23ms with zero quota burn**. The cache keys on `(model, messages, temperature, max_tokens, top_p, stop)` via SHA-256, uses LRU eviction, and respects per-entry TTL (default 1 hour).

```
Call A (cold)             cached=false  latency=200ms  → Groq
Call B (same prompt)      cached=true   latency=23ms   ← cache
```

That's a 9× speedup on duplicate requests. During development you typically hammer the same prompt 10-20 times while iterating. That's now 10-20 free hits.

Configure in `.env`:

```env
CACHE_ENABLED=true
CACHE_TTL_MS=3600000     # 1 hour
CACHE_MAX_ENTRIES=1000
```

Streaming, error, and vision/image responses are never cached. Cached responses are marked with `x_freellm_cached: true`.

### Transparent routing and strict mode

Every response carries headers that tell you exactly how FreeLLM handled the request:

```
X-FreeLLM-Provider: groq
X-FreeLLM-Model: groq/openai/gpt-oss-120b
X-FreeLLM-Requested-Model: free-fast
X-FreeLLM-Cached: false
X-FreeLLM-Route-Reason: meta
X-Request-Id: 4d6c9e1a-...
```

`Route-Reason` is one of `direct`, `meta`, `cache`, or `failover`. Every response, successful or not, carries a unique `X-Request-Id` that also appears in the server logs and the error body, so a single grep correlates everything.

If you want to refuse silent substitution, opt into strict mode:

```
X-FreeLLM-Strict: true
```

In strict mode meta-models are rejected (400), and concrete models are tried against exactly one provider. If that provider fails, the upstream error surfaces verbatim instead of failing over to a different one.

### Actionable 429s

When all providers are exhausted, the response body now tells you how to recover:

```json
{
  "error": {
    "type": "rate_limit_error",
    "code": "all_providers_exhausted",
    "retry_after_ms": 12000,
    "providers": [
      { "id": "groq",   "retry_after_ms": 12000, "keys_available": 0, "circuit_state": "closed" },
      { "id": "gemini", "retry_after_ms": 5000,  "keys_available": 0, "circuit_state": "closed" }
    ],
    "suggestions": [{ "model": "free-fast", "available_in_ms": 5000 }]
  }
}
```

The response also carries an HTTP `Retry-After` header in seconds so any standard client retries at the right time.

### Privacy and training-policy routing

Not every free tier treats your prompts the same way. Send `X-FreeLLM-Privacy: no-training` and the router will only consider providers that contractually exclude free-tier data from training:

| Provider              | Policy             |
|-----------------------|--------------------|
| Groq                  | no-training        |
| Cloudflare Workers AI | no-training        |
| Ollama                | local              |
| Gemini                | free-tier trains   |
| NVIDIA NIM            | free-tier trains   |
| Amazon Nova           | free-tier trains   |
| OpenRouter            | free-tier trains   |
| Z.ai                  | free-tier trains   |
| Requesty              | free-tier trains   |
| Kilo Gateway          | free-tier trains   |

Every provider added in v2.2.0 is free-tier trains, so a `no-training` request still goes only to Groq, Cloudflare or Ollama.

If no configured provider can satisfy the posture for the model you asked for, you get a clean 400 `model_not_supported` up front. Catalog entries carry source URLs and `last_verified` dates; the server warns at boot for any entry older than 90 days.

### Multi-tenant: virtual sub-keys and per-user limits

Building a side project and want to safely expose the gateway to your visitors without giving everyone your master key? FreeLLM ships two independent mechanisms that compose:

**Virtual sub-keys.** Declare them in a JSON file:

```json
{
  "keys": [
    {
      "id": "sk-freellm-portfolio-abc123",
      "label": "My portfolio site",
      "dailyRequestCap": 500,
      "dailyTokenCap": 200000,
      "allowedModels": ["free-fast", "free"],
      "expiresAt": "2026-07-01T00:00:00Z"
    }
  ]
}
```

Point `FREELLM_VIRTUAL_KEYS_PATH` at the file, restart, and authenticate with `Authorization: Bearer sk-freellm-portfolio-abc123`. The gateway enforces the allowlist and caps before touching any upstream provider, and records usage only after a successful response so failed routes never burn quota. Caps are in-memory rolling 24h windows (soft cap, not a billing system; documented and logged at boot).

**Per-identifier rate limits.** Tag each request with `X-FreeLLM-Identifier: user-42` (anything matching `^[A-Za-z0-9_.:-]{1,128}$`) and each identifier gets its own sliding-window bucket, independent from the per-IP and per-provider limiters. One noisy user hitting their cap does not affect anyone else. Configure via `FREELLM_IDENTIFIER_LIMIT=<max>/<windowMs>` (default `60/60000`). Responses carry `X-FreeLLM-Identifier-Remaining` and `-Reset` so clients can self-throttle.

Missing identifier falls back to the client IP. Literal `"undefined"` and `"null"` strings are treated as missing. Tainted values are rejected with a clear 400 instead of landing in logs.

### Browser-safe short-lived tokens

Want to drop an AI chatbot into a static site without giving every visitor your master key? Mint a short-lived HMAC-signed token from a one-file serverless function and pass it straight to the browser. The token is bound to an origin, expires in 15 minutes, and counts against a per-identifier bucket so one noisy user cannot burn your quota.

```bash
# Backend: mint a token using your master key
curl https://your-gateway/v1/tokens/issue \
  -H "Authorization: Bearer $FREELLM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "origin": "https://yoursite.com",
    "identifier": "session-abc",
    "ttlSeconds": 900
  }'
# => { "token": "flt.eyJ2Ijox...", "expiresAt": "...", "origin": "...", "identifier": "..." }
```

```html
<!-- Browser: use the token directly with the official OpenAI SDK -->
<script type="module">
  import OpenAI from "https://esm.sh/openai@^4";
  const { token } = await fetch("/api/freellm-token").then((r) => r.json());
  const client = new OpenAI({
    baseURL: "https://your-gateway/v1",
    apiKey: token,
    dangerouslyAllowBrowser: true,
  });
  const stream = await client.chat.completions.create({
    model: "free-fast",
    messages: [{ role: "user", content: "Hi" }],
    stream: true,
  });
  for await (const chunk of stream) console.log(chunk.choices[0].delta.content ?? "");
</script>
```

Security model: max 15 minute TTL, origin-bound (browser Origin header verified on every request), per-identifier rate limiting ties into the existing bucket system, and `FREELLM_TOKEN_SECRET` must be at least 32 bytes or the gateway refuses to boot. Full walkthrough on the [Browser integration docs page](https://freellms.vercel.app/browser-integration/) and a runnable example in [`examples/browser-chatbot/`](examples/browser-chatbot/).

### Streaming tool calls that actually work

Gemini and Ollama both ship known bugs in their streaming tool_call output (Gemini drops the `index` field, Ollama flattens arguments outside the `function` wrapper). Every agent framework currently maintains its own workaround for these. FreeLLM fixes both at the gateway so the same stream works unchanged in the OpenAI SDK, Cline, Cursor, Aider, or anything else that expects OpenAI-spec SSE. Verified with real calls against live Gemini and reassembled by the real `openai` npm SDK.

### Gemini reasoning models

Every current Gemini model thinks before it answers. Left on high effort, it spends most of your `max_tokens` on internal reasoning before writing a single visible word.

FreeLLM sets a default per model. Gemini 3.5 Flash-Lite already thinks minimally, so FreeLLM leaves it alone. Gemini 4 Hydrogen defaults to high effort, so FreeLLM sets `reasoning_effort: "low"`: it thinks briefly and gives you the rest. FreeLLM never sends `"none"`, which Gemini 3 and later reject.

If you want the full reasoning power back, override it per request:

```bash
curl https://your-gateway/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gemini/gemini-4-hydrogen",
    "messages": [{"role": "user", "content": "Prove P != NP"}],
    "max_tokens": 4000,
    "reasoning_effort": "high"
  }'
```

With `"high"` and a larger budget (4000+), the model gets room for both thinking and output. The point is: you choose the trade-off, not Google's default.

### Vision and multimodal routing

Send image URLs with any meta-model and FreeLLM automatically routes to a vision-capable provider. You don't need to know which provider supports images — the router handles it.

```python
from openai import OpenAI

client = OpenAI(base_url="http://localhost:3000/v1", api_key="unused")
response = client.chat.completions.create(
    model="free",  # or free-fast, free-smart — any meta-model
    messages=[{
        "role": "user",
        "content": [
            {"type": "text", "text": "What is in this image?"},
            {"type": "image_url", "image_url": {"url": "https://example.com/photo.jpg"}},
        ],
    }],
)
print(response.choices[0].message.content)
```

Vision-capable models across providers:

| Provider | Vision models |
|----------|--------------|
| **Groq** | Qwen3.8 27B (preview) |
| **Gemini** | Gemini 4 Hydrogen, Gemini 3.8 Flash, Gemini 3.6 Flash, Gemini 3.5 Flash-Lite, Gemini 3.1 Flash-Lite, Gemma 4 26B, Gemma 4 31B |
| **NVIDIA NIM** | MiniMax M3.1 Flash, Nemotron 3.5 Super VL |
| **Cloudflare** | Gemma 4 26B, Mistral Small 3.1, Qwen3.8 27B |
| **Amazon Nova** | Nova 2 Pro, Nova 2 Lite |
| **Z.ai** | GLM-4.6V Flash |
| **OpenRouter**, **Kilo Gateway** | Read from each model list at startup (for example Nemotron 3.5 Super VL) |
| **Ollama** | Auto-detected from model name (gemma4, qwen3, llava, moondream, bakllava, etc.) |

If you request a specific model that doesn't support vision (e.g. `groq/openai/gpt-oss-120b`) but include an image, FreeLLM returns a clear 400 error up front — no provider call, no wasted quota.

Vision responses are never cached (image payloads are large, near-zero repeat rate, and the cache would grow unbounded).

### JSON mode across providers

FreeLLM accepts `response_format: { type: "json_object" }` and `{ type: "json_schema", json_schema: { schema: {...} } }` and forwards them to the upstream provider. Most providers support this natively. For NVIDIA NIM, which uses a proprietary `guided_json` parameter instead, FreeLLM translates the standard format automatically so you don't have to special-case your code per provider.

When a JSON-mode response hits `max_tokens` and the output is almost certainly broken (missing closing brackets, truncated strings), the response carries a `X-FreeLLM-Warning: json-possibly-truncated` header. When a `json_schema` response fails schema validation, the response carries `X-FreeLLM-Warning: schema-validation-failed`. You'll know before you try to parse it.

### Provider configuration

Each key variable accepts one key or a comma-separated list of keys from your own account. Set at least one provider.

| Variable | What it does |
|----------|--------------|
| `GROQ_API_KEY` | Enables Groq. |
| `GEMINI_API_KEY` | Enables Gemini. |
| `NVIDIA_NIM_API_KEY` | Enables NVIDIA NIM. |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_KEY` | Enable Cloudflare Workers AI. Both are required. |
| `NOVA_API_KEY` | Enables Amazon Nova. Opt-in, for experimentation only. |
| `OPENROUTER_API_KEY` | Enables OpenRouter's `:free` models. |
| `REQUESTY_API_KEY` | Enables Requesty's free models. |
| `ZAI_API_KEY` | Your Z.ai key. Does not enable Z.ai on its own. |
| `ZAI_ENABLED` | Set to `true`, together with `ZAI_API_KEY`, to enable Z.ai. Off by default. |
| `KILO_ENABLED` | Set to `true` to enable Kilo Gateway. No key needed. Off by default. |
| `OLLAMA_BASE_URL`, `OLLAMA_MODELS` | Your Ollama host and the models you have pulled. |

### Securing your gateway

All optional. Leave empty for local dev.

| Variable | What it does |
|----------|--------------|
| `FREELLM_API_KEY` | Master key. Requires `Authorization: Bearer <key>` on every request. |
| `FREELLM_ADMIN_KEY` | Separate key for admin endpoints (circuit breaker reset, routing switch). |
| `FREELLM_VIRTUAL_KEYS_PATH` | Path to a JSON file declaring virtual sub-keys with per-key caps. |
| `FREELLM_IDENTIFIER_LIMIT` | Per-identifier rate limit, format `<max>/<windowMs>` (default `60/60000`). |
| `FREELLM_IDENTIFIER_MAX_BUCKETS` | Hard ceiling on distinct identifiers tracked (default `10000`). |
| `FREELLM_TOKEN_SECRET` | HMAC secret for browser tokens, minimum 32 bytes. Short = fatal boot failure. Unset = browser tokens disabled, rest of the gateway runs normally. |
| `STREAM_IDLE_TIMEOUT_MS` | Heartbeat cadence for SSE keep-alive comments (default `30000`). |
| `ALLOWED_ORIGINS` | Comma-separated CORS allowlist. Required for browser-token-backed frontends. |

Dependency posture and trust details live on the dedicated website pages:

- **[Security and dependencies](https://freellms.vercel.app/security/)** — direct dep list, what is deliberately not in the codebase, image verification
- **[Privacy and training](https://freellms.vercel.app/privacy/)** — the full provider catalog with source links
- **[Benchmarks](https://freellms.vercel.app/benchmarks/)** — cold start and overhead numbers with methodology

## API reference

Fully OpenAI-compatible. Available at `/v1/...`.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/v1/chat/completions` | Chat completion (streaming and non-streaming) |
| `GET` | `/v1/models` | List all available models + meta-models |
| `GET` | `/v1/status` | Provider states, per-key state, token usage, cache stats |
| `POST` | `/v1/status/providers/{id}/reset` | Force-reset a provider's circuit breaker |
| `PATCH` | `/v1/status/routing` | Switch between `round_robin` and `random` |

Every response includes observability headers so you know exactly how the request was handled:

- `X-FreeLLM-Provider`, `X-FreeLLM-Model`, `X-FreeLLM-Requested-Model`, `X-FreeLLM-Cached`, `X-FreeLLM-Route-Reason`
- `X-FreeLLM-Identifier`, `-Remaining`, `-Reset` when identifier rate limiting is in play
- `X-Request-Id` on every response, matching the id in logs and error bodies

Request-side headers you can opt into:

- `X-FreeLLM-Strict: true` refuses silent provider substitution
- `X-FreeLLM-Privacy: no-training` filters out providers that train on free-tier data
- `X-FreeLLM-Identifier: <id>` tags the request with a per-user bucket

## Dashboard

A built-in web UI for monitoring your gateway in real time. Provider health, cache hit rate, per-provider token usage, multi-key status, live request log, routing controls, and circuit breaker management. It follows your system's light or dark setting, and the toggle in the header pins either one.

The dashboard page itself always loads, even when the gateway requires a key. If `FREELLM_API_KEY`, `FREELLM_ADMIN_KEY`, or virtual keys are configured, the dashboard shows a sign-in screen. Enter your `FREELLM_ADMIN_KEY`, or `FREELLM_API_KEY` if you haven't set an admin key. The key is kept for the browser tab unless you tick "Remember on this device", and "Sign out" in the header clears it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/models.png">
  <img alt="FreeLLM dashboard Models page listing every model by provider" src="docs/screenshots/models-light.png">
</picture>

## Contributing

PRs welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
