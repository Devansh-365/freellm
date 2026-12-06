/**
 * Unit tests for the Requesty provider.
 *
 * Hermetic: global fetch is mocked. Covers enablement, the static list of
 * free models (checked against the `requesty_models.trimmed.json`
 * fixture), the auth header and URL, stream-usage support, and failover
 * on Requesty's 401 body, which has no `code` field.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequestyProvider } from "../src/providers/requesty.js";
import type { ProviderAdapter } from "../src/providers/types.js";
import type { ProviderRegistry } from "../src/routing/registry.js";
import { GatewayRouter } from "../src/routing/router.js";
import { isProviderScopedClientError } from "../src/routing/upstream-errors.js";
import type { ChatCompletionRequest, ProviderStats } from "../src/types.js";

interface CatalogEntry {
  id: string;
  input_price: number;
  output_price: number;
}

const CATALOG = JSON.parse(
  readFileSync(new URL("./fixtures/requesty_models.trimmed.json", import.meta.url), "utf8"),
) as { _note: string; data: CatalogEntry[] };

const ERRORS = JSON.parse(
  readFileSync(new URL("./fixtures/errors.json", import.meta.url), "utf8"),
) as Record<string, { status: number; body: unknown }>;

const EXPECTED_FREE_IDS = [
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "nvidia/nemotron-3-ultra-550b-a55b",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  "google/gemma-4-31b-it",
];

const isFree = (m: CatalogEntry) => m.input_price === 0 && m.output_price === 0;

const ok = () =>
  new Response(
    JSON.stringify({
      id: "chatcmpl-requesty",
      object: "chat.completion",
      created: 0,
      model: "m",
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

function mockFetch(make: () => Response) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => make());
}

const req = (overrides: Partial<ChatCompletionRequest> = {}): ChatCompletionRequest => ({
  model: "requesty/google/gemma-4-31b-it",
  messages: [{ role: "user", content: "hi" }],
  ...overrides,
});

let savedKey: string | undefined;

beforeEach(() => {
  savedKey = process.env.REQUESTY_API_KEY;
  process.env.REQUESTY_API_KEY = "rq-test";
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedKey === undefined) delete process.env.REQUESTY_API_KEY;
  else process.env.REQUESTY_API_KEY = savedKey;
});

describe("RequestyProvider identity and models", () => {
  it("has the expected id, name, base URL and stream-usage support", () => {
    const p = new RequestyProvider();
    expect(p.id).toBe("requesty");
    expect(p.name).toBe("Requesty");
    expect(p.baseUrl).toBe("https://router.requesty.ai/v1");
    expect(p.supportsStreamUsage).toBe(true);
  });

  it("lists exactly the four free models", () => {
    const p = new RequestyProvider();
    expect(p.models.map((m) => m.id)).toEqual(EXPECTED_FREE_IDS.map((id) => `requesty/${id}`));
    expect(p.models.every((m) => m.provider === "requesty" && !m.supportsVision)).toBe(true);
  });

  it("matches the catalog fixture: every zero-price entry is listed, paid ones are not", () => {
    const listed = new Set(
      new RequestyProvider().models.map((m) => m.id.slice("requesty/".length)),
    );
    const free = CATALOG.data.filter(isFree);
    const paid = CATALOG.data.filter((m) => !isFree(m));

    expect(free.length).toBeGreaterThan(0);
    for (const m of free) expect(listed.has(m.id)).toBe(true);
    expect(paid.length).toBeGreaterThan(0);
    for (const m of paid) expect(listed.has(m.id)).toBe(false);
    // The fixture is trimmed; its note records the full catalog's free count.
    expect(CATALOG._note).toContain("input_price==0&&output_price==0: 4");
    expect(listed.size).toBe(4);
  });
});

describe("RequestyProvider enablement", () => {
  it("is disabled without REQUESTY_API_KEY", () => {
    delete process.env.REQUESTY_API_KEY;
    expect(new RequestyProvider().isEnabled()).toBe(false);
  });

  it("is enabled with a key", () => {
    expect(new RequestyProvider().isEnabled()).toBe(true);
  });
});

describe("RequestyProvider request shape", () => {
  it("posts to /v1/chat/completions with a Bearer key and no provider prefix", async () => {
    const fetchSpy = mockFetch(ok);
    await new RequestyProvider().complete(req());

    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe("https://router.requesty.ai/v1/chat/completions");
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer rq-test");
    expect(JSON.parse(String(init?.body)).model).toBe("google/gemma-4-31b-it");
  });
});

/** A provider that always answers 200, used as the failover target. */
function fallbackProvider(): ProviderAdapter & { calls: number } {
  const stats: ProviderStats = {
    totalRequests: 0,
    successRequests: 0,
    failedRequests: 0,
    rateLimitedRequests: 0,
  };
  return {
    id: "fallback",
    name: "fallback",
    models: [
      { id: "fallback/m", object: "model", created: 0, owned_by: "test", provider: "fallback" },
    ],
    supportsStreamUsage: false,
    supportsTools: true,
    calls: 0,
    isEnabled: () => true,
    isAvailable: () => true,
    getStats: () => ({ ...stats }),
    getCircuitBreakerState: () => "closed",
    getKeysStatus: () => [],
    async complete() {
      this.calls++;
      return ok();
    },
    onSuccess() {},
    onRateLimit() {},
    onError() {},
    resetCircuitBreaker() {},
  };
}

function stubRegistry(providers: ProviderAdapter[]): ProviderRegistry {
  return {
    getAll: () => providers,
    getEnabled: () => providers,
    getAvailable: () => providers.filter((p) => p.isAvailable()),
    getById: (id: string) => providers.find((p) => p.id === id),
    getAllModels: () => providers.flatMap((p) => p.models),
    getProviderForMetaModel: (_meta: string, excluded: Set<string>) =>
      providers.find((p) => !excluded.has(p.id) && p.isAvailable()),
    getStatusAll: () => [],
  } as unknown as ProviderRegistry;
}

describe("RequestyProvider behind GatewayRouter", () => {
  it("routes a direct model request to Requesty", async () => {
    mockFetch(ok);
    const router = new GatewayRouter(stubRegistry([new RequestyProvider()]));
    const result = await router.route(req());
    expect(result.provider.id).toBe("requesty");
    expect(result.resolvedModel).toBe("requesty/google/gemma-4-31b-it");
    expect(result.response.status).toBe(200);
  });

  it("a 401 with no `code` field is provider-scoped and fails over", async () => {
    const fixture = ERRORS.requesty_401;
    expect(fixture?.body).toEqual({ error: { origin: "router", message: "Unauthorized" } });
    const unauthorized = () =>
      new Response(JSON.stringify(fixture?.body), {
        status: fixture?.status ?? 401,
        headers: { "content-type": "application/json" },
      });
    expect(await isProviderScopedClientError(unauthorized())).toBe(true);

    mockFetch(unauthorized);
    const requesty = new RequestyProvider();
    const fallback = fallbackProvider();
    const router = new GatewayRouter(stubRegistry([requesty, fallback]));

    const result = await router.route({
      model: "free",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(result.provider.id).toBe("fallback");
    expect(result.attempted).toEqual(["requesty", "fallback"]);
    expect(fallback.calls).toBe(1);
    expect(requesty.getStats().failedRequests).toBe(1);
  });
});
