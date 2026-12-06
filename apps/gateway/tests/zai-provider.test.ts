/**
 * Unit tests for the Z.ai GLM Flash provider.
 *
 * Hermetic: global fetch is replaced by a mock whose replies each test
 * settles by hand, so the concurrency queue can be driven step by step.
 * Covers opt-in enablement (key AND ZAI_ENABLED), the /api/paas/v4 base
 * path, the thinking toggle, the concurrency-1 queue (wait, overflow,
 * release on success / error / stream end, deadline and abort), and the
 * string error codes. A few tests run the real provider through
 * GatewayRouter with a stub registry to prove the failover behavior.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderAdapter } from "../src/providers/types.js";
import {
  ZAI_MAX_QUEUE_DEPTH,
  ZaiLocalRejectionError,
  ZaiProvider,
  readZaiErrorCode,
} from "../src/providers/zai.js";
import type { ProviderRegistry } from "../src/routing/registry.js";
import { GatewayRouter } from "../src/routing/router.js";
import {
  bodyIndicatesModelUnavailable,
  isProviderScopedClientError,
} from "../src/routing/upstream-errors.js";
import type { ChatCompletionRequest, ProviderStats } from "../src/types.js";

const ERRORS = JSON.parse(
  readFileSync(new URL("./fixtures/errors.json", import.meta.url), "utf8"),
) as Record<string, { status?: number; body?: unknown; error?: unknown }>;

const OK_BODY = {
  id: "chatcmpl-zai",
  object: "chat.completion",
  created: 0,
  model: "glm-4.7-flash",
  choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};

class ExposedZaiProvider extends ZaiProvider {
  public exposeMapRequest(request: ChatCompletionRequest) {
    return this.mapRequest(request);
  }
  public exposeGetApiKeys(): string[] {
    return this.getApiKeys();
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface FetchCall {
  url: string;
  init: RequestInit;
  reply: Deferred<Response>;
}

/**
 * Replace global fetch with a mock that records each call and leaves the
 * reply pending until the test settles it. Aborting the request's signal
 * rejects the pending reply, like real fetch.
 */
function mockFetch(): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const reply = deferred<Response>();
    const signal = init?.signal;
    signal?.addEventListener("abort", () => reply.reject(signal.reason), { once: true });
    calls.push({ url: String(input), init: init ?? {}, reply });
    return reply.promise;
  });
  return calls;
}

/** Replace global fetch with a mock that answers every call at once. */
function mockFetchAlways(make: () => Response | Promise<Response>): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => make());
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const ok = () => json(200, OK_BODY);
const zaiError = (status: number, code: string, message = `zai error ${code}`) =>
  json(status, { error: { code, message } });

/** Let pending promise continuations (slot hand-off, fetch dispatch) run. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function sentBody(call: FetchCall | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body)) as Record<string, unknown>;
}

function bodyOf(response: Response): ReadableStream<Uint8Array> {
  if (!response.body) throw new Error("expected a response body");
  return response.body;
}

async function rejection(promise: Promise<unknown>): Promise<ZaiLocalRejectionError> {
  const err = await promise.then(
    () => {
      throw new Error("expected the promise to reject");
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ZaiLocalRejectionError);
  return err as ZaiLocalRejectionError;
}

/** A readable stream the test can push into, close, error, and inspect. */
function controllableStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    stream,
    push: (text: string) => controller.enqueue(new TextEncoder().encode(text)),
    close: () => controller.close(),
    error: (err: unknown) => controller.error(err),
    wasCancelled: () => cancelled,
  };
}

const req = (overrides: Partial<ChatCompletionRequest> = {}): ChatCompletionRequest => ({
  model: "zai/glm-4.7-flash",
  messages: [{ role: "user", content: "hi" }],
  ...overrides,
});

const zai = () => new ExposedZaiProvider();

let savedKey: string | undefined;
let savedEnabled: string | undefined;

beforeEach(() => {
  savedKey = process.env.ZAI_API_KEY;
  savedEnabled = process.env.ZAI_ENABLED;
  process.env.ZAI_API_KEY = "zk-test";
  process.env.ZAI_ENABLED = "true";
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedKey === undefined) delete process.env.ZAI_API_KEY;
  else process.env.ZAI_API_KEY = savedKey;
  if (savedEnabled === undefined) delete process.env.ZAI_ENABLED;
  else process.env.ZAI_ENABLED = savedEnabled;
});

describe("ZaiProvider identity and models", () => {
  it("uses the /api/paas/v4 base path with no /v1 segment", () => {
    const p = zai();
    expect(p.id).toBe("zai");
    expect(p.name).toBe("Z.ai (Zhipu)");
    expect(p.baseUrl).toBe("https://api.z.ai/api/paas/v4");
    expect(p.baseUrl).not.toContain("/v1");
  });

  it("lists exactly the two free GLM Flash models, with vision only on 4.6V", () => {
    const p = zai();
    expect(p.models.map((m) => m.id)).toEqual(["zai/glm-4.7-flash", "zai/glm-4.6v-flash"]);
    expect(p.models.every((m) => m.provider === "zai" && m.object === "model")).toBe(true);
    expect(p.models.find((m) => m.id === "zai/glm-4.7-flash")?.supportsVision).toBeUndefined();
    expect(p.models.find((m) => m.id === "zai/glm-4.6v-flash")?.supportsVision).toBe(true);
  });
});

describe("ZaiProvider enablement (needs ZAI_API_KEY and ZAI_ENABLED=true)", () => {
  it("is disabled with neither variable set", () => {
    delete process.env.ZAI_API_KEY;
    delete process.env.ZAI_ENABLED;
    expect(zai().isEnabled()).toBe(false);
  });

  it("is off by default even with a key", () => {
    delete process.env.ZAI_ENABLED;
    const p = zai();
    expect(p.isEnabled()).toBe(false);
    expect(p.isAvailable()).toBe(false);
  });

  it.each(["false", "1", "TRUE", "yes", ""])("stays disabled when ZAI_ENABLED=%j", (value) => {
    process.env.ZAI_ENABLED = value;
    expect(zai().isEnabled()).toBe(false);
  });

  it("is disabled with ZAI_ENABLED=true but no key", () => {
    delete process.env.ZAI_API_KEY;
    expect(zai().isEnabled()).toBe(false);
  });

  it("is enabled with both a key and ZAI_ENABLED=true", () => {
    const p = zai();
    expect(p.isEnabled()).toBe(true);
    expect(p.isAvailable()).toBe(true);
  });

  it("parses comma-separated keys", () => {
    process.env.ZAI_API_KEY = "a, b ,c";
    expect(zai().exposeGetApiKeys()).toEqual(["a", "b", "c"]);
  });
});

describe("ZaiProvider request shape", () => {
  it("posts to /api/paas/v4/chat/completions with a Bearer key and no provider prefix", async () => {
    const calls = mockFetch();
    const pending = zai().complete(req());
    await tick();
    calls[0]?.reply.resolve(ok());
    await pending;

    expect(calls[0]?.url).toBe("https://api.z.ai/api/paas/v4/chat/completions");
    expect(calls[0]?.url).not.toContain("/v1/");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer zk-test");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(sentBody(calls[0]).model).toBe("glm-4.7-flash");
  });

  it.each([
    [undefined, "disabled"],
    ["none", "disabled"],
    ["low", "enabled"],
    ["medium", "enabled"],
    ["high", "enabled"],
  ] as const)("maps reasoning_effort=%s to thinking %s", (effort, expected) => {
    const mapped = zai().exposeMapRequest(req(effort ? { reasoning_effort: effort } : {}));
    expect(mapped.thinking).toEqual({ type: expected });
    expect("reasoning_effort" in mapped).toBe(false);
    expect(mapped.model).toBe("glm-4.7-flash");
  });

  it("leaves other fields untouched", () => {
    const mapped = zai().exposeMapRequest(
      req({ model: "zai/glm-4.6v-flash", temperature: 0.3, max_tokens: 64 }),
    );
    expect(mapped.model).toBe("glm-4.6v-flash");
    expect(mapped.temperature).toBe(0.3);
    expect(mapped.max_tokens).toBe(64);
  });
});

describe("ZaiProvider concurrency queue", () => {
  it("runs one request at a time: a second request waits for the first", async () => {
    const calls = mockFetch();
    const p = zai();
    const first = p.complete(req());
    const second = p.complete(req());
    await tick();
    expect(calls).toHaveLength(1);
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 1 });

    calls[0]?.reply.resolve(ok());
    expect((await first).status).toBe(200);
    await tick();
    expect(calls).toHaveLength(2);
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 0 });

    calls[1]?.reply.resolve(ok());
    expect((await second).status).toBe(200);
    expect(p.getQueueState()).toEqual({ inFlight: 0, queued: 0 });
  });

  it("queues at most 3, rejects the fifth at once, and serves the queue in order", async () => {
    const calls = mockFetch();
    const p = zai();
    const accepted = [1, 2, 3, 4].map((n) => p.complete(req({ user: `r${n}` })));
    await tick();
    expect(ZAI_MAX_QUEUE_DEPTH).toBe(3);
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 3 });

    const err = await rejection(p.complete(req({ user: "r5" })));
    expect(err.reason).toBe("queue_full");
    expect(err.code).toBe("provider_rate_limited");
    expect(err.context.provider).toBe("zai");
    expect(calls).toHaveLength(1);
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 3 });

    for (let i = 0; i < 4; i++) {
      await tick();
      expect(calls).toHaveLength(i + 1);
      calls[i]?.reply.resolve(ok());
      expect((await accepted[i])?.status).toBe(200);
    }
    expect(calls.map((c) => sentBody(c).user)).toEqual(["r1", "r2", "r3", "r4"]);
    expect(p.getQueueState()).toEqual({ inFlight: 0, queued: 0 });
  });

  it("releases the slot when the upstream call throws", async () => {
    const calls = mockFetch();
    const p = zai();
    const first = p.complete(req());
    const second = p.complete(req());
    await tick();

    calls[0]?.reply.reject(new TypeError("fetch failed"));
    await expect(first).rejects.toThrow("fetch failed");
    await tick();
    expect(calls).toHaveLength(2);
    calls[1]?.reply.resolve(ok());
    expect((await second).status).toBe(200);
  });

  it("releases the slot when the upstream answers with an error status", async () => {
    const calls = mockFetch();
    const p = zai();
    const first = p.complete(req());
    const second = p.complete(req());
    await tick();

    calls[0]?.reply.resolve(json(500, { error: { message: "boom" } }));
    expect((await first).status).toBe(500);
    await tick();
    expect(calls).toHaveLength(2);
    calls[1]?.reply.resolve(ok());
    await second;
    expect(p.getQueueState()).toEqual({ inFlight: 0, queued: 0 });
  });

  it("holds the slot until a streamed body ends, not when headers arrive", async () => {
    const calls = mockFetch();
    const p = zai();
    const upstream = controllableStream();
    const first = p.complete(req({ stream: true }));
    const second = p.complete(req());
    await tick();

    calls[0]?.reply.resolve(
      new Response(upstream.stream, {
        status: 200,
        headers: { "content-type": "text/event-stream", "x-upstream": "zai" },
      }),
    );
    const response = await first;
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("x-upstream")).toBe("zai");

    await tick();
    expect(calls).toHaveLength(1);
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 1 });

    const reader = bodyOf(response).getReader();
    upstream.push("data: {}\n\n");
    const chunk = await reader.read();
    expect(new TextDecoder().decode(chunk.value)).toBe("data: {}\n\n");
    await tick();
    expect(calls).toHaveLength(1);

    upstream.push("data: [DONE]\n\n");
    upstream.close();
    await reader.read();
    expect((await reader.read()).done).toBe(true);
    await tick();
    expect(calls).toHaveLength(2);

    calls[1]?.reply.resolve(ok());
    await second;
  });

  it("releases the slot when the caller cancels a streamed body", async () => {
    const calls = mockFetch();
    const p = zai();
    const upstream = controllableStream();
    const first = p.complete(req({ stream: true }));
    const second = p.complete(req());
    await tick();

    calls[0]?.reply.resolve(new Response(upstream.stream, { status: 200 }));
    const response = await first;
    await tick();
    expect(calls).toHaveLength(1);

    await bodyOf(response).getReader().cancel("client went away");
    expect(upstream.wasCancelled()).toBe(true);
    await tick();
    expect(calls).toHaveLength(2);

    calls[1]?.reply.resolve(ok());
    await second;
  });

  it("releases the slot when a streamed body errors", async () => {
    const calls = mockFetch();
    const p = zai();
    const upstream = controllableStream();
    const first = p.complete(req({ stream: true }));
    const second = p.complete(req());
    await tick();

    calls[0]?.reply.resolve(new Response(upstream.stream, { status: 200 }));
    const reader = bodyOf(await first).getReader();
    upstream.error(new Error("connection reset"));
    await expect(reader.read()).rejects.toThrow("connection reset");
    await tick();
    expect(calls).toHaveLength(2);

    calls[1]?.reply.resolve(ok());
    await second;
  });

  it("releases the slot at once for a non-OK streaming response", async () => {
    const calls = mockFetch();
    const p = zai();
    const first = p.complete(req({ stream: true }));
    const second = p.complete(req());
    await tick();

    calls[0]?.reply.resolve(zaiError(429, "1302"));
    expect((await first).status).toBe(429);
    await tick();
    expect(calls).toHaveLength(2);
    calls[1]?.reply.resolve(ok());
    await second;
  });

  it("a queued request gives up when its deadline passes and never reaches upstream", async () => {
    const calls = mockFetch();
    const p = zai();
    const first = p.complete(req());
    const queued = p.complete(req(), { deadline: Date.now() + 20 });
    await tick();
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 1 });

    const err = await rejection(queued);
    expect(err.reason).toBe("deadline");
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 0 });

    calls[0]?.reply.resolve(ok());
    await first;
    await tick();
    expect(calls).toHaveLength(1);
    expect(p.getQueueState()).toEqual({ inFlight: 0, queued: 0 });
  });

  it("rejects at once when the slot is busy and the deadline has already passed", async () => {
    const calls = mockFetch();
    const p = zai();
    const first = p.complete(req());
    await tick();

    const err = await rejection(p.complete(req(), { deadline: Date.now() - 1 }));
    expect(err.reason).toBe("deadline");
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 0 });

    calls[0]?.reply.resolve(ok());
    await first;
  });

  it("a queued request gives up when its abort signal fires and never reaches upstream", async () => {
    const calls = mockFetch();
    const p = zai();
    const first = p.complete(req());
    const controller = new AbortController();
    const queued = p.complete(req(), { signal: controller.signal });
    const third = p.complete(req({ user: "third" }));
    await tick();
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 2 });

    controller.abort();
    const err = await rejection(queued);
    expect(err.reason).toBe("aborted");
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 1 });

    calls[0]?.reply.resolve(ok());
    await first;
    await tick();
    // The slot skipped the aborted request and went to the next one.
    expect(calls).toHaveLength(2);
    expect(sentBody(calls[1]).user).toBe("third");
    calls[1]?.reply.resolve(ok());
    await third;
  });

  it("rejects an already-aborted request before anything is sent", async () => {
    const calls = mockFetch();
    const p = zai();
    const controller = new AbortController();
    controller.abort();

    const err = await rejection(p.complete(req(), { signal: controller.signal }));
    expect(err.reason).toBe("aborted");
    expect(calls).toHaveLength(0);
    expect(p.getQueueState()).toEqual({ inFlight: 0, queued: 0 });
  });

  it("aborting an in-flight request cancels the upstream fetch and frees the slot", async () => {
    const calls = mockFetch();
    const p = zai();
    const controller = new AbortController();
    const first = p.complete(req(), { signal: controller.signal });
    const second = p.complete(req());
    await tick();
    expect(calls[0]?.init.signal).toBe(controller.signal);

    controller.abort();
    const err = await rejection(first);
    expect(err.reason).toBe("aborted");
    await tick();
    expect(calls).toHaveLength(2);
    calls[1]?.reply.resolve(ok());
    await second;
  });
});

describe("ZaiProvider string error codes", () => {
  it("reads the string code from the documented error shape", async () => {
    const documented = ERRORS.zai_documented_error_shape;
    expect(await readZaiErrorCode(json(429, { error: documented?.error }))).toBe("1302");
    expect(await readZaiErrorCode(json(401, ERRORS.zai_401_chat?.body))).toBe("1001");
    expect(await readZaiErrorCode(new Response("<html></html>", { status: 500 }))).toBeUndefined();
  });

  it("1302 (rate limit) keeps its 429 and the default 60s key cooldown", async () => {
    mockFetchAlways(() => zaiError(429, "1302", "Rate limit reached for requests"));
    const p = zai();
    const response = await p.complete(req());
    expect(response.status).toBe(429);
    p.onRateLimit(response);
    const cooldown = p.getKeysStatus()[0]?.retryAfterMs ?? 0;
    expect(cooldown).toBeGreaterThan(55_000);
    expect(cooldown).toBeLessThanOrEqual(60_000);
  });

  it("1305 (overloaded) under a non-429 status is normalized to a 429 and keeps its body", async () => {
    mockFetchAlways(() => zaiError(503, "1305", "The service may be temporarily overloaded"));
    const response = await zai().complete(req());
    expect(response.status).toBe(429);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.json()).toEqual({
      error: { code: "1305", message: "The service may be temporarily overloaded" },
    });
  });

  it("1113 (insufficient balance) puts the key on a one-hour cooldown", async () => {
    mockFetchAlways(() => zaiError(429, "1113", "Insufficient balance or no resource package."));
    const p = zai();
    const response = await p.complete(req());
    expect(response.status).toBe(429);
    p.onRateLimit(response);
    expect(p.getKeysStatus()[0]?.retryAfterMs ?? 0).toBeGreaterThan(3_590_000);
    expect(p.getCircuitBreakerState()).toBe("closed");
  });

  it("leaves other codes and statuses untouched", async () => {
    mockFetchAlways(() => zaiError(400, "1214", "Parameter `messages` is invalid."));
    const response = await zai().complete(req());
    expect(response.status).toBe(400);
  });

  it("1211 (unknown model) is classified as model-unavailable, so the router fails over", async () => {
    const body = JSON.stringify({
      error: { code: "1211", message: "Unknown Model, please check the model code." },
    });
    expect(bodyIndicatesModelUnavailable(body)).toBe(true);
    expect(await isProviderScopedClientError(new Response(body, { status: 400 }))).toBe(true);
  });

  it("1001 (missing key, HTTP 401) is provider-scoped by status", async () => {
    const fixture = ERRORS.zai_401_chat;
    const response = json(fixture?.status ?? 401, fixture?.body);
    expect(await isProviderScopedClientError(response)).toBe(true);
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

/** Registry stub that hands out providers in array order, skipping excluded ones. */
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

describe("ZaiProvider behind GatewayRouter", () => {
  it("a full queue fails over to the next provider without tripping the circuit breaker", async () => {
    const calls = mockFetch();
    const p = zai();
    const fallback = fallbackProvider();
    const router = new GatewayRouter(stubRegistry([p, fallback]));

    // Fill the slot and the queue with direct calls.
    const busy = [1, 2, 3, 4].map(() => p.complete(req()));
    await tick();
    expect(p.getQueueState()).toEqual({ inFlight: 1, queued: 3 });

    // More overflows than the circuit breaker threshold (3 by default).
    for (let i = 0; i < 4; i++) {
      const result = await router.route({
        model: "free",
        messages: [{ role: "user", content: "hi" }],
      });
      expect(result.provider.id).toBe("fallback");
      expect(result.attempted).toEqual(["zai", "fallback"]);
    }
    expect(fallback.calls).toBe(4);
    expect(p.getCircuitBreakerState()).toBe("closed");
    expect(p.getStats().failedRequests).toBe(0);
    expect(p.getStats().rateLimitedRequests).toBe(4);

    for (let i = 0; i < 4; i++) {
      await tick();
      calls[i]?.reply.resolve(ok());
      await busy[i];
    }
  });

  it("a real upstream failure still counts toward the circuit breaker", async () => {
    mockFetchAlways(() => Promise.reject(new TypeError("fetch failed")));
    const p = zai();
    const router = new GatewayRouter(stubRegistry([p, fallbackProvider()]));

    for (let i = 0; i < 3; i++) {
      const result = await router.route({
        model: "free",
        messages: [{ role: "user", content: "hi" }],
      });
      expect(result.provider.id).toBe("fallback");
    }
    expect(p.getStats().failedRequests).toBe(3);
    expect(p.getCircuitBreakerState()).toBe("open");
  });

  it("1113 fails over and keeps the key cooled down for an hour", async () => {
    mockFetchAlways(() => zaiError(429, "1113", "Insufficient balance or no resource package."));
    const p = zai();
    const router = new GatewayRouter(stubRegistry([p, fallbackProvider()]));

    const result = await router.route({
      model: "free",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(result.provider.id).toBe("fallback");
    expect(result.attempted).toEqual(["zai", "fallback"]);
    expect(p.getKeysStatus()[0]?.retryAfterMs ?? 0).toBeGreaterThan(3_590_000);
    expect(p.isAvailable()).toBe(false);
    expect(p.getCircuitBreakerState()).toBe("closed");
  });

  it("1302 fails over like any 429, with the default cooldown", async () => {
    mockFetchAlways(() => zaiError(429, "1302", "Rate limit reached for requests"));
    const p = zai();
    const router = new GatewayRouter(stubRegistry([p, fallbackProvider()]));

    const result = await router.route({
      model: "free",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(result.provider.id).toBe("fallback");
    const cooldown = p.getKeysStatus()[0]?.retryAfterMs ?? 0;
    expect(cooldown).toBeGreaterThan(55_000);
    expect(cooldown).toBeLessThanOrEqual(60_000);
    expect(p.getCircuitBreakerState()).toBe("closed");
  });
});
