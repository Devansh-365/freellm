/**
 * Kilo Gateway provider: free-model discovery, opt-in gating, keyless
 * requests and the response quirks captured in the evidence fixtures.
 *
 * Every test is hermetic. Discovery gets an injected fetchFn that serves
 * fixtures from tests/fixtures/, and chat requests go through a stubbed
 * global fetch. One test spies on global fetch to prove a disabled
 * provider never touches the network.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { annotateResponse } from "../src/features/json-mode.js";
import { logger } from "../src/logger.js";
import { KILO_SEED_MODELS, KiloProvider, isKiloFreeChatModel } from "../src/providers/kilo.js";
import {
  type CatalogEntry,
  DISCOVERY_TTL_MS,
  type FetchFn,
  ModelDiscovery,
} from "../src/providers/model-discovery.js";
import { ResponseCache } from "../src/routing/cache.js";
import { StreamingPipeline } from "../src/streaming/pipeline.js";
import { SSEParser } from "../src/streaming/sse.js";
import type { ChatCompletionResponse } from "../src/types.js";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const kiloCatalog = JSON.parse(fixture("kilo_models.trimmed.json")) as {
  data: CatalogEntry[];
};
const kiloNonStream = JSON.parse(fixture("kilo_chat_nonstream.json")) as ChatCompletionResponse;
const kiloStream = fixture("kilo_chat_stream.sse.txt");

const SEED_IDS = KILO_SEED_MODELS.map((m) => `kilo/${m.id}`);
const NOW = Date.parse("2026-12-06T00:00:00Z");

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** A fake fetchFn that serves one catalog body per call (the last one repeats). */
function catalogFetch(...bodies: unknown[]) {
  const queue = bodies.length > 0 ? bodies : [kiloCatalog];
  let call = 0;
  return vi.fn<FetchFn>(async () => {
    const body = queue[Math.min(call, queue.length - 1)];
    call++;
    return jsonResponse(body);
  });
}

/** A fetchFn whose response the test releases by hand. */
function deferredFetch() {
  let release: (response: Response) => void = () => {};
  const fetchFn = vi.fn<FetchFn>(
    () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
  );
  return { fetchFn, release: (body: unknown = kiloCatalog) => release(jsonResponse(body)) };
}

/** A free model that is not in the seed, built from a real fixture entry. */
function freshFreeModel(id = "newvendor/fresh-model:free"): CatalogEntry {
  const flint = kiloCatalog.data.find((m) => m.id === "recursive/flint-v1.1:free");
  if (!flint) throw new Error("fixture is missing recursive/flint-v1.1:free");
  return {
    ...flint,
    id,
    architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
  };
}

function ids(provider: KiloProvider): string[] {
  return provider.models.map((m) => m.id);
}

const ENV_KEYS = ["KILO_ENABLED", "KILO_STEALTH_MODELS", "KILO_BASE_URL"] as const;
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

describe("isKiloFreeChatModel", () => {
  it("keeps isFree models from the catalog and drops paid ones", () => {
    const kept = kiloCatalog.data.filter((m) => isKiloFreeChatModel(m, NOW)).map((m) => m.id);
    expect(kept).toEqual(["kilo-auto/free", "recursive/flint-v1.1:free"]);
  });

  it("uses isFree, not the :free suffix or a zero price", () => {
    const zeroPriceNotFree: CatalogEntry = {
      id: "recursive/flint-v1.1",
      isFree: false,
      pricing: { prompt: "0", completion: "0" },
    };
    const suffixNotFree: CatalogEntry = { id: "vendor/model:free", isFree: false };
    const freeWithoutSuffix: CatalogEntry = { id: "kilo-auto/free", isFree: true };
    expect(isKiloFreeChatModel(zeroPriceNotFree, NOW)).toBe(false);
    expect(isKiloFreeChatModel(suffixNotFree, NOW)).toBe(false);
    expect(isKiloFreeChatModel(freeWithoutSuffix, NOW)).toBe(true);
  });

  it("excludes stealth/ models unless KILO_STEALTH_MODELS=true", () => {
    const stealth = kiloCatalog.data.find((m) => m.id === "stealth/tinsel-alpha");
    expect(stealth?.isFree).toBe(true);
    if (!stealth) return;
    expect(isKiloFreeChatModel(stealth, NOW)).toBe(false);
    process.env.KILO_STEALTH_MODELS = "true";
    expect(isKiloFreeChatModel(stealth, NOW)).toBe(true);
  });

  it("excludes non-chat and retired free models", () => {
    const toolcall: CatalogEntry = { id: "scaledown/toolcall:free", isFree: true };
    const music: CatalogEntry = {
      id: "vendor/song-maker",
      isFree: true,
      architecture: { input_modalities: ["text"], output_modalities: ["audio"] },
    };
    const retired: CatalogEntry = { id: "promo/beam", isFree: true, retires_on: "2026-12-01" };
    const retiringLater: CatalogEntry = {
      id: "promo/beam",
      isFree: true,
      retires_on: "2026-12-11",
    };
    expect(isKiloFreeChatModel(toolcall, NOW)).toBe(false);
    expect(isKiloFreeChatModel(music, NOW)).toBe(false);
    expect(isKiloFreeChatModel(retired, NOW)).toBe(false);
    expect(isKiloFreeChatModel(retiringLater, NOW)).toBe(true);
  });
});

describe("KiloProvider enablement", () => {
  it("is disabled when KILO_ENABLED is unset and makes zero fetch calls", async () => {
    const fetchFn = catalogFetch();
    const provider = new KiloProvider({ fetchFn });
    expect(provider.isEnabled()).toBe(false);
    expect(provider.isAvailable()).toBe(false);
    expect(provider.getKeysStatus()).toEqual([]);
    // Reading models on a disabled provider must not start discovery either.
    expect(ids(provider)).toEqual(SEED_IDS);
    await provider.discoverySettled();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("only treats the exact string 'true' as enabled", () => {
    for (const value of ["false", "1", "TRUE", "yes", ""]) {
      process.env.KILO_ENABLED = value;
      const fetchFn = catalogFetch();
      const provider = new KiloProvider({ fetchFn });
      expect(provider.isEnabled()).toBe(false);
      expect(fetchFn).not.toHaveBeenCalled();
    }
  });

  it("is enabled with KILO_ENABLED=true and discovers from the Kilo catalog", async () => {
    process.env.KILO_ENABLED = "true";
    const fetchFn = catalogFetch();
    const provider = new KiloProvider({ fetchFn });
    expect(provider.isEnabled()).toBe(true);
    expect(provider.isAvailable()).toBe(true);
    await provider.discoverySettled();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe("https://api.kilo.ai/api/gateway/models");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
  });

  it("never calls global fetch when constructed disabled without a fetchFn", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network access is not allowed in this test"));
    const provider = new KiloProvider();
    void provider.models;
    provider.isAvailable();
    await provider.discoverySettled();
    await new Promise((resolve) => setImmediate(resolve));
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("KiloProvider discovery", () => {
  beforeEach(() => {
    process.env.KILO_ENABLED = "true";
  });

  it("serves the seed list before discovery resolves", () => {
    const { fetchFn } = deferredFetch();
    const provider = new KiloProvider({ fetchFn });
    expect(ids(provider)).toEqual(SEED_IDS);
    expect(provider.models[0]?.id).toBe("kilo/kilo-auto/free");
    const vision = provider.models.filter((m) => m.supportsVision).map((m) => m.id);
    expect(vision).toContain("kilo/nvidia/nemotron-3.5-super-vl:free");
    expect(vision).not.toContain("kilo/kilo-auto/free");
    expect(ids(provider).some((id) => id.includes("stealth/"))).toBe(false);
    expect(ids(provider)).not.toContain("kilo/scaledown/toolcall:free");
  });

  it("serves the discovered list once discovery resolves", async () => {
    const catalog = { data: [...kiloCatalog.data, freshFreeModel()] };
    const provider = new KiloProvider({ fetchFn: catalogFetch(catalog), now: () => NOW });
    await provider.discoverySettled();

    const list = ids(provider);
    // Seed order is kept and the new free model is appended.
    expect(list.slice(0, SEED_IDS.length)).toEqual(SEED_IDS);
    expect(list.at(-1)).toBe("kilo/newvendor/fresh-model:free");
    expect(list).not.toContain("kilo/stealth/tinsel-alpha");
    expect(list).not.toContain("kilo/deepseek/deepseek-v4.1-flash-1017");
    expect(new Set(list).size).toBe(list.length);

    const fresh = provider.models.find((m) => m.id === "kilo/newvendor/fresh-model:free");
    expect(fresh).toMatchObject({ provider: "kilo", owned_by: "newvendor", supportsVision: true });
    expect(provider.modelCapabilities("kilo/newvendor/fresh-model:free")).toEqual({
      supportsVision: true,
      supportsTools: true,
      supportsJsonMode: true,
      contextLength: 262_144,
    });
    expect(provider.modelCapabilities("kilo/kilo-auto/free")).toEqual({
      supportsVision: false,
      supportsTools: true,
      supportsJsonMode: false,
      contextLength: 256_000,
    });
  });

  it("includes stealth models when KILO_STEALTH_MODELS=true", async () => {
    process.env.KILO_STEALTH_MODELS = "true";
    const provider = new KiloProvider({ fetchFn: catalogFetch(), now: () => NOW });
    await provider.discoverySettled();
    const stealth = provider.models.find((m) => m.id === "kilo/stealth/tinsel-alpha");
    expect(stealth?.supportsVision).toBe(true);
  });

  it("keeps the seed list and warns when the fetch fails", async () => {
    const warn = vi.spyOn(logger, "warn");
    const fetchFn = vi.fn<FetchFn>(async () => {
      throw new Error("ECONNRESET");
    });
    const provider = new KiloProvider({ fetchFn });
    await provider.discoverySettled();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(ids(provider)).toEqual(SEED_IDS);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "kilo", err: "ECONNRESET" }),
      expect.stringContaining("keeping the current list"),
    );
  });

  it("keeps the seed list on an HTTP error or a malformed body", async () => {
    const bad = [
      jsonResponse({ error: { message: "boom", code: 500 } }, 500),
      jsonResponse({ models: [] }),
      new Response("<html>oops</html>", { status: 200, headers: { "content-type": "text/html" } }),
    ];
    for (const response of bad) {
      const provider = new KiloProvider({ fetchFn: async () => response });
      await provider.discoverySettled();
      expect(ids(provider)).toEqual(SEED_IDS);
    }
  });

  it("keeps the seed list and warns when no free models come back", async () => {
    const warn = vi.spyOn(logger, "warn");
    const onlyPaidAndStealth = {
      data: kiloCatalog.data.filter((m) => m.isFree !== true || m.id.startsWith("stealth/")),
    };
    const provider = new KiloProvider({ fetchFn: catalogFetch(onlyPaidAndStealth) });
    await provider.discoverySettled();
    expect(ids(provider)).toEqual(SEED_IDS);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "kilo" }),
      expect.stringContaining("no usable free models"),
    );
  });

  it("keeps the last discovered list, not the seed, when a refresh comes back empty", async () => {
    let now = NOW;
    const withFresh = { data: [...kiloCatalog.data, freshFreeModel()] };
    const provider = new KiloProvider({
      fetchFn: catalogFetch(withFresh, { data: [] }),
      now: () => now,
    });
    await provider.discoverySettled();
    expect(ids(provider)).toContain("kilo/newvendor/fresh-model:free");

    now += DISCOVERY_TTL_MS;
    void provider.models; // triggers the refresh
    await provider.discoverySettled();
    expect(ids(provider)).toContain("kilo/newvendor/fresh-model:free");
  });

  it("refreshes once after the 6h TTL and serves the stale list meanwhile", async () => {
    let now = NOW;
    const first = { data: [...kiloCatalog.data, freshFreeModel("first/model:free")] };
    const second = { data: [...kiloCatalog.data, freshFreeModel("second/model:free")] };
    const fetchFn = catalogFetch(first, second);
    const provider = new KiloProvider({ fetchFn, now: () => now });
    await provider.discoverySettled();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const firstList = provider.models;
    expect(ids(provider)).toContain("kilo/first/model:free");

    // Still fresh one millisecond before the TTL.
    now += DISCOVERY_TTL_MS - 1;
    void provider.models;
    await provider.discoverySettled();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Expired: the next read starts one refresh and returns the stale list.
    now += 1;
    expect(provider.models).toBe(firstList);
    expect(provider.models).toBe(firstList);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    await provider.discoverySettled();
    expect(ids(provider)).toContain("kilo/second/model:free");
    expect(ids(provider)).not.toContain("kilo/first/model:free");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("waits a full TTL before retrying after a failure", async () => {
    let now = NOW;
    let calls = 0;
    const fetchFn = vi.fn<FetchFn>(async () => {
      calls++;
      if (calls === 1) throw new Error("down");
      return jsonResponse({ data: [...kiloCatalog.data, freshFreeModel()] });
    });
    const provider = new KiloProvider({ fetchFn, now: () => now });
    await provider.discoverySettled();
    expect(ids(provider)).toEqual(SEED_IDS);

    now += 60_000;
    void provider.models;
    expect(fetchFn).toHaveBeenCalledTimes(1);

    now += DISCOVERY_TTL_MS;
    void provider.models;
    await provider.discoverySettled();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(ids(provider)).toContain("kilo/newvendor/fresh-model:free");
  });

  it("allows only one refresh in flight", async () => {
    let now = NOW;
    const { fetchFn, release } = deferredFetch();
    const provider = new KiloProvider({ fetchFn, now: () => now });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Reads, explicit waits and an expired clock must not start a second fetch.
    now += DISCOVERY_TTL_MS * 2;
    for (let i = 0; i < 5; i++) void provider.models;
    const a = provider.discoverySettled();
    const b = provider.discoverySettled();
    expect(a).toBe(b);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    release({ data: [...kiloCatalog.data, freshFreeModel()] });
    await a;
    expect(ids(provider)).toContain("kilo/newvendor/fresh-model:free");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe("ModelDiscovery timeout", () => {
  it("aborts a hung catalog request and keeps the seed list", async () => {
    const fetchFn = vi.fn<FetchFn>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const discovery = new ModelDiscovery({
      providerId: "kilo",
      url: () => "https://example.invalid/models",
      seed: KILO_SEED_MODELS,
      filter: isKiloFreeChatModel,
      isEnabled: () => true,
      fetchFn,
      timeoutMs: 20,
    });
    await discovery.refresh();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(discovery.models.map((m) => m.id)).toEqual(SEED_IDS);
  });

  it("defaults to a 5 second timeout", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const provider = new KiloProvider({ fetchFn: catalogFetch() });
    await provider.discoverySettled();
    // Disabled, so nothing was fetched and no timer was created.
    expect(timeout).not.toHaveBeenCalled();

    process.env.KILO_ENABLED = "true";
    const enabled = new KiloProvider({ fetchFn: catalogFetch() });
    await enabled.discoverySettled();
    expect(timeout).toHaveBeenCalledWith(5_000);
  });
});

describe("KiloProvider requests", () => {
  it("sends no Authorization header and strips the kilo/ prefix", async () => {
    process.env.KILO_ENABLED = "true";
    const chat = vi.fn<FetchFn>(async () =>
      jsonResponse(kiloNonStream, 200, {
        "x-kilo-resolved-model": "nvidia/nemotron-3-ultra-550b-a55b:free",
      }),
    );
    vi.stubGlobal("fetch", chat);
    const provider = new KiloProvider({ fetchFn: catalogFetch() });
    await provider.discoverySettled();

    const response = await provider.complete({
      model: "kilo/kilo-auto/free",
      messages: [{ role: "user", content: "hi" }],
    });

    expect(response.status).toBe(200);
    expect(chat).toHaveBeenCalledTimes(1);
    const [url, init] = chat.mock.calls[0] ?? [];
    expect(url).toBe("https://api.kilo.ai/api/gateway/chat/completions");
    const headers = new Headers(init?.headers);
    expect(headers.has("authorization")).toBe(false);
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init?.body)).model).toBe("kilo-auto/free");
    expect(JSON.stringify(init)).not.toContain("kilo-anon");
  });

  it("refuses to send a request while disabled", async () => {
    const chat = vi.fn<FetchFn>();
    vi.stubGlobal("fetch", chat);
    const provider = new KiloProvider({ fetchFn: catalogFetch() });
    await expect(
      provider.complete({
        model: "kilo/kilo-auto/free",
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toThrow(/not enabled/);
    expect(chat).not.toHaveBeenCalled();
  });
});

describe("Kilo response quirks", () => {
  it("parses the ': KILO PROCESSING' comment line as an SSE comment", () => {
    const parser = new SSEParser();
    const events = [...parser.push(kiloStream), ...parser.flush()];
    expect(events[0]).toEqual({ type: "comment", text: "KILO PROCESSING" });
    expect(events.at(-1)).toEqual({ type: "done" });

    const chunks = events.flatMap((e) => (e.type === "data" ? [JSON.parse(e.data)] : []));
    expect(chunks).toHaveLength(4);
    expect(chunks[0].choices[0].delta.reasoning).toBe("The");
    expect(chunks.at(-1).usage).toMatchObject({ prompt_tokens: 18, completion_tokens: 5 });
  });

  it("passes the comment and reasoning chunks through the streaming pipeline", () => {
    const pipeline = new StreamingPipeline("kilo");
    // Feed it in small pieces to exercise buffering across chunk boundaries.
    let out = "";
    for (let i = 0; i < kiloStream.length; i += 37) {
      out += pipeline.push(kiloStream.slice(i, i + 37));
    }
    const flushed = pipeline.flush();
    out += flushed.output;

    expect(out.startsWith(": KILO PROCESSING\n\n")).toBe(true);
    expect(out).toContain('"reasoning":"The"');
    expect(out).toContain('"reasoning":" user wants me to"');
    expect(out.endsWith("data: [DONE]\n\n")).toBe(true);
    expect(flushed.usage).toMatchObject({ prompt_tokens: 18, completion_tokens: 5 });
  });

  it("treats content:null with text in reasoning as a valid response", () => {
    const message = kiloNonStream.choices[0]?.message as unknown as Record<string, unknown>;
    expect(message.content).toBeNull();
    expect(message.reasoning).toBe("The user wants me to");

    const request = {
      model: "kilo/kilo-auto/free",
      messages: [{ role: "user" as const, content: "hi" }],
    };
    expect(annotateResponse(kiloNonStream, request)).toEqual([]);
    // json_object only adds the truncation hint, driven by finish_reason=length.
    expect(
      annotateResponse(kiloNonStream, { ...request, response_format: { type: "json_object" } }),
    ).toEqual(["json-possibly-truncated"]);

    // A null content with a normal finish is cacheable like any other reply.
    const stopped = structuredClone(kiloNonStream);
    const choice = stopped.choices[0];
    if (choice) choice.finish_reason = "stop";
    expect(ResponseCache.isCacheable(stopped)).toBe(true);
  });
});
