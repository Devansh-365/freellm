/**
 * OpenRouter `:free` provider: discovery filter and exclusions, dedupe,
 * seed fallback, opt-in by key, request headers and 402 passthrough.
 *
 * Every test is hermetic. Discovery gets an injected fetchFn that serves
 * tests/fixtures/openrouter_models.trimmed.json, and chat requests go
 * through a stubbed global fetch.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "../src/logger.js";
import type { CatalogEntry, FetchFn } from "../src/providers/model-discovery.js";
import {
  OPENROUTER_SEED_MODELS,
  OpenRouterProvider,
  isOpenRouterFreeChatModel,
} from "../src/providers/openrouter.js";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const orCatalog = JSON.parse(fixture("openrouter_models.trimmed.json")) as {
  data: CatalogEntry[];
};
const errors = JSON.parse(fixture("errors.json")) as Record<string, unknown>;

const SEED_IDS = OPENROUTER_SEED_MODELS.map((m) => `openrouter/${m.id}`);
const NOW = Date.parse("2026-12-06T00:00:00Z");

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function catalogFetch(body: unknown = orCatalog) {
  return vi.fn<FetchFn>(async () => jsonResponse(body));
}

function freeEntry(id: string, overrides: Partial<CatalogEntry> = {}): CatalogEntry {
  return {
    id,
    context_length: 131_072,
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    supported_parameters: ["tools", "response_format"],
    pricing: { prompt: "0", completion: "0" },
    ...overrides,
  };
}

function ids(provider: OpenRouterProvider): string[] {
  return provider.models.map((m) => m.id);
}

const ENV_KEYS = ["OPENROUTER_API_KEY", "OPENROUTER_BASE_URL"] as const;
let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("isOpenRouterFreeChatModel", () => {
  it("keeps only canonical :free chat models from the catalog", () => {
    const kept = orCatalog.data.filter((m) => isOpenRouterFreeChatModel(m, NOW)).map((m) => m.id);
    // Dropped: the ~ alias, scaledown/toolcall:free and the paid qwen model.
    expect(kept).toEqual(["recursive/flint-v1.1:free"]);
  });

  it("requires the :free suffix, not just a zero price", () => {
    expect(isOpenRouterFreeChatModel(freeEntry("vendor/model"), NOW)).toBe(false);
    expect(isOpenRouterFreeChatModel(freeEntry("vendor/model:free"), NOW)).toBe(true);
  });

  it("excludes aliases, stealth, routers, non-chat and toolcall models", () => {
    const excluded = [
      freeEntry("~recursive/flint-latest:free"),
      freeEntry("stealth/tinsel-alpha"),
      freeEntry("stealth/tinsel-alpha:free"),
      freeEntry("openrouter/free"),
      freeEntry("openrouter/free:free"),
      freeEntry("google/lyria-3-pro-preview"),
      freeEntry("google/lyria-3-pro-preview:free"),
      freeEntry("vendor/song:free", {
        architecture: { input_modalities: ["text"], output_modalities: ["audio"] },
      }),
      freeEntry("scaledown/toolcall:free"),
    ];
    for (const entry of excluded) {
      expect(isOpenRouterFreeChatModel(entry, NOW), entry.id).toBe(false);
    }
  });

  it("skips :free IDs with a nonzero or variable price, and expired ones", () => {
    const priced = freeEntry("vendor/a:free", { pricing: { prompt: "0.000001", completion: "0" } });
    const variable = freeEntry("vendor/b:free", { pricing: { prompt: "-1", completion: "-1" } });
    const expired = freeEntry("vendor/c:free", { expiration_date: "2026-11-30" });
    const expiresLater = freeEntry("vendor/d:free", { expiration_date: "2027-01-31" });
    const noPricing = freeEntry("vendor/e:free", { pricing: undefined });
    expect(isOpenRouterFreeChatModel(priced, NOW)).toBe(false);
    expect(isOpenRouterFreeChatModel(variable, NOW)).toBe(false);
    expect(isOpenRouterFreeChatModel(expired, NOW)).toBe(false);
    expect(isOpenRouterFreeChatModel(expiresLater, NOW)).toBe(true);
    expect(isOpenRouterFreeChatModel(noPricing, NOW)).toBe(true);
  });
});

describe("OpenRouterProvider enablement", () => {
  it("is disabled without OPENROUTER_API_KEY and makes zero fetch calls", async () => {
    const fetchFn = catalogFetch();
    const provider = new OpenRouterProvider({ fetchFn });
    expect(provider.isEnabled()).toBe(false);
    expect(ids(provider)).toEqual(SEED_IDS);
    await provider.discoverySettled();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("never calls global fetch when constructed disabled without a fetchFn", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network access is not allowed in this test"));
    const provider = new OpenRouterProvider();
    void provider.models;
    provider.isAvailable();
    await provider.discoverySettled();
    await new Promise((resolve) => setImmediate(resolve));
    expect(spy).not.toHaveBeenCalled();
  });

  it("discovers from /models when a key is set, without sending the key", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    const fetchFn = catalogFetch();
    const provider = new OpenRouterProvider({ fetchFn });
    expect(provider.isEnabled()).toBe(true);
    await provider.discoverySettled();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe("https://openrouter.ai/api/v1/models");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
  });
});

describe("OpenRouterProvider discovery", () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = "sk-or-test";
  });

  it("serves the seed list first, led by the plan's default model", () => {
    const provider = new OpenRouterProvider({ fetchFn: () => new Promise<Response>(() => {}) });
    expect(ids(provider)).toEqual(SEED_IDS);
    expect(provider.models[0]?.id).toBe("openrouter/nvidia/nemotron-3-ultra-550b-a55b:free");
    expect(provider.models.find((m) => m.supportsVision)?.id).toBe(
      "openrouter/nvidia/nemotron-3.5-super-vl:free",
    );
    expect(ids(provider)).not.toContain("openrouter/scaledown/toolcall:free");
    expect(ids(provider).some((id) => id.includes("~"))).toBe(false);
  });

  it("merges discovered models into the seed and dedupes", async () => {
    const duplicate = orCatalog.data.find((m) => m.id === "recursive/flint-v1.1:free");
    const catalog = {
      data: [
        ...orCatalog.data,
        ...(duplicate ? [duplicate] : []),
        freeEntry("newvendor/fresh:free", {
          architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
        }),
        freeEntry("newvendor/fresh:free"),
      ],
    };
    const provider = new OpenRouterProvider({ fetchFn: catalogFetch(catalog), now: () => NOW });
    await provider.discoverySettled();

    const list = ids(provider);
    expect(new Set(list).size).toBe(list.length);
    expect(list.slice(0, SEED_IDS.length)).toEqual(SEED_IDS);
    expect(list.filter((id) => id === "openrouter/recursive/flint-v1.1:free")).toHaveLength(1);
    expect(list.filter((id) => id === "openrouter/newvendor/fresh:free")).toHaveLength(1);
    expect(list.at(-1)).toBe("openrouter/newvendor/fresh:free");
    expect(list).not.toContain("openrouter/~recursive/flint-latest:free");
    expect(list).not.toContain("openrouter/qwen/qwen4-35b-a3b");

    // The first occurrence wins, so the vision flag from the first copy sticks.
    expect(provider.modelCapabilities("openrouter/newvendor/fresh:free")).toEqual({
      supportsVision: true,
      supportsTools: true,
      supportsJsonMode: true,
      contextLength: 131_072,
    });
  });

  it("keeps the seed list when the fetch fails", async () => {
    const warn = vi.spyOn(logger, "warn");
    const provider = new OpenRouterProvider({
      fetchFn: async () => {
        throw new Error("ETIMEDOUT");
      },
    });
    await provider.discoverySettled();
    expect(ids(provider)).toEqual(SEED_IDS);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "openrouter", err: "ETIMEDOUT" }),
      expect.any(String),
    );
  });

  it("keeps the seed list when no :free models survive the filter", async () => {
    const onlyExcluded = {
      data: orCatalog.data.filter((m) => m.id !== "recursive/flint-v1.1:free"),
    };
    const provider = new OpenRouterProvider({ fetchFn: catalogFetch(onlyExcluded) });
    await provider.discoverySettled();
    expect(ids(provider)).toEqual(SEED_IDS);
  });

  it("follows OPENROUTER_BASE_URL for discovery", async () => {
    process.env.OPENROUTER_BASE_URL = "http://127.0.0.1:9/api/v1";
    const fetchFn = catalogFetch();
    const provider = new OpenRouterProvider({ fetchFn });
    await provider.discoverySettled();
    expect(fetchFn.mock.calls[0]?.[0]).toBe("http://127.0.0.1:9/api/v1/models");
  });
});

describe("OpenRouterProvider requests", () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = "sk-or-test";
  });

  it("sends the Bearer key and the app identification headers", async () => {
    const chat = vi.fn<FetchFn>(async () =>
      jsonResponse({ id: "gen-1", object: "chat.completion", choices: [] }),
    );
    vi.stubGlobal("fetch", chat);
    const provider = new OpenRouterProvider({ fetchFn: catalogFetch() });
    await provider.discoverySettled();

    await provider.complete({
      model: "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free",
      messages: [{ role: "user", content: "hi" }],
    });

    expect(chat).toHaveBeenCalledTimes(1);
    const [url, init] = chat.mock.calls[0] ?? [];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer sk-or-test");
    expect(headers.get("http-referer")).toBe("https://github.com/Devansh-365/freellm");
    expect(headers.get("x-title")).toBe("FreeLLM");
    expect(JSON.parse(String(init?.body)).model).toBe("nvidia/nemotron-3-ultra-550b-a55b:free");
  });

  it("returns a 402 untouched so the router can fail over", async () => {
    const body = errors.openrouter_402_documented;
    vi.stubGlobal(
      "fetch",
      vi.fn<FetchFn>(async () => jsonResponse(body, 402)),
    );
    const provider = new OpenRouterProvider({ fetchFn: catalogFetch() });
    await provider.discoverySettled();

    const response = await provider.complete({
      model: "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free",
      messages: [{ role: "user", content: "hi" }],
    });

    expect(response.status).toBe(402);
    expect(response.bodyUsed).toBe(false);
    expect(await response.json()).toEqual(body);
    // The provider does not record a failure or trip anything on its own;
    // classification and failover belong to the router.
    expect(provider.getStats().failedRequests).toBe(0);
    expect(provider.getCircuitBreakerState()).toBe("closed");
    expect(provider.isAvailable()).toBe(true);
  });
});
