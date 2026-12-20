import type { Redis } from "@upstash/redis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootGateway } from "../src/boot.js";
import { logger } from "../src/logger.js";
import { UpstashRateLimitStore } from "../src/middleware/rate-limit.js";
import { MemoryCacheBackend } from "../src/stores/cache/memory.js";
import { RedisCacheBackend } from "../src/stores/cache/redis.js";
import type { CacheBackend } from "../src/stores/cache/types.js";
import { MemoryCircuitBreakerStore } from "../src/stores/circuit-breaker/memory.js";
import { RedisCircuitBreakerStore } from "../src/stores/circuit-breaker/redis.js";
import type { CircuitBreakerStore } from "../src/stores/circuit-breaker/types.js";
import { createStores, resetStores } from "../src/stores/create-stores.js";
import { MemoryIdentifierLimiterStore } from "../src/stores/identifier-limiter/memory.js";
import { RedisIdentifierLimiterStore } from "../src/stores/identifier-limiter/redis.js";
import type { IdentifierLimiterStore } from "../src/stores/identifier-limiter/types.js";
import { MemoryProviderDisableStore } from "../src/stores/provider-disable/memory.js";
import { RedisProviderDisableStore } from "../src/stores/provider-disable/redis.js";
import type { ProviderDisableStore } from "../src/stores/provider-disable/types.js";
import { MemoryRateLimiterStore } from "../src/stores/rate-limiter/memory.js";
import { RedisRateLimiterStore } from "../src/stores/rate-limiter/redis.js";
import type { RateLimiterStore } from "../src/stores/rate-limiter/types.js";
import { RedisFallbackGuard, withStoreFallback } from "../src/stores/redis-fallback.js";
import { MemoryRequestLogStore } from "../src/stores/request-log/memory.js";
import { RedisRequestLogStore } from "../src/stores/request-log/redis.js";
import type { RequestLogStore } from "../src/stores/request-log/types.js";
import { MemoryRequestMetricsStore } from "../src/stores/request-metrics/memory.js";
import { RedisRequestMetricsStore } from "../src/stores/request-metrics/redis.js";
import type { RequestMetricsStore } from "../src/stores/request-metrics/types.js";
import { MemoryRoutingConfigStore } from "../src/stores/routing-config/memory.js";
import { RedisRoutingConfigStore } from "../src/stores/routing-config/redis.js";
import type { RoutingConfigStore } from "../src/stores/routing-config/types.js";
import { MemoryUsageTrackerStore } from "../src/stores/usage/memory.js";
import { RedisUsageTrackerStore } from "../src/stores/usage/redis.js";
import type { UsageTrackerStore } from "../src/stores/usage/types.js";
import { MemoryVirtualKeyCounterStore } from "../src/stores/virtual-keys/memory.js";
import { RedisVirtualKeyCounterStore } from "../src/stores/virtual-keys/redis.js";
import type { VirtualKeyCounterStore } from "../src/stores/virtual-keys/types.js";

function makeFailingRedis(errorMessage = "connect ECONNREFUSED"): Redis {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop === "symbol" || prop === "then") return undefined;
        return vi.fn().mockRejectedValue(new Error(errorMessage));
      },
    },
  ) as unknown as Redis;
}

describe("RedisFallbackGuard", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs a warning and falls back without throwing when Redis fails", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => {});
    let now = 1_000;
    const guard = new RedisFallbackGuard({ cooldownMs: 10_000, now: () => now });

    const redisOp = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    const fallbackOp = vi.fn().mockReturnValue("from-memory");

    const first = await guard.run("test.get", redisOp, fallbackOp);
    expect(first).toBe("from-memory");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(guard.isDegraded()).toBe(true);

    // During cooldown, Redis is bypassed without extra warnings.
    now += 5_000;
    const second = await guard.run("test.get", redisOp, fallbackOp);
    expect(second).toBe("from-memory");
    expect(redisOp).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // After cooldown, probes Redis and restores when healthy.
    now += 6_000;
    redisOp.mockResolvedValueOnce("from-redis");
    const third = await guard.run("test.get", redisOp, fallbackOp);
    expect(third).toBe("from-redis");
    expect(redisOp).toHaveBeenCalledTimes(2);
    expect(guard.isDegraded()).toBe(false);
    expect(infoSpy).toHaveBeenCalledTimes(1);
  });

  it("warns again if Redis is still unreachable after cooldown", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    let now = 1_000;
    const guard = new RedisFallbackGuard({ cooldownMs: 5_000, now: () => now });
    const redisOp = vi.fn().mockRejectedValue(new Error("timeout"));

    await guard.run("test.op", redisOp, () => "fallback");
    expect(warnSpy).toHaveBeenCalledTimes(1);

    now += 5_001;
    await guard.run("test.op", redisOp, () => "fallback");
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(redisOp).toHaveBeenCalledTimes(2);
  });

  it("deduplicates warnings for concurrent failures in the same window", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const guard = new RedisFallbackGuard({ cooldownMs: 30_000, now: () => 1_000 });

    const failing = () => Promise.reject(new Error("network down"));
    const results = await Promise.all([
      guard.run("op.1", failing, () => 1),
      guard.run("op.2", failing, () => 2),
      guard.run("op.3", failing, () => 3),
    ]);

    expect(results).toEqual([1, 2, 3]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});

describe("withStoreFallback across all Redis stores", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("falls back cleanly to memory stores without throwing", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const redis = makeFailingRedis();
    const guard = new RedisFallbackGuard({ cooldownMs: 30_000 });

    const routing = withStoreFallback<RoutingConfigStore>(
      "routingConfig",
      new RedisRoutingConfigStore(redis),
      new MemoryRoutingConfigStore(),
      guard,
    );
    expect(await routing.getStrategy()).toBe("round_robin");
    await routing.setStrategy("random");
    expect(await routing.getStrategy()).toBe("random");

    const cache = withStoreFallback<CacheBackend>(
      "cache",
      new RedisCacheBackend(redis),
      new MemoryCacheBackend(),
      guard,
    );
    await cache.set(
      "k1",
      {
        response: {
          id: "1",
          object: "chat.completion",
          created: 1,
          model: "m",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "hi" },
              finish_reason: "stop",
            },
          ],
        },
        provider: "groq",
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
        hitCount: 0,
        promptTokens: 1,
        completionTokens: 1,
      },
      60_000,
    );
    expect((await cache.get("k1"))?.provider).toBe("groq");

    const disable = withStoreFallback<ProviderDisableStore>(
      "providerDisable",
      new RedisProviderDisableStore(redis),
      new MemoryProviderDisableStore(),
      guard,
    );
    await disable.setDisabled("groq", true);
    expect(await disable.isDisabled("groq")).toBe(true);
    expect(await disable.listDisabled()).toEqual(["groq"]);

    const cb = withStoreFallback<CircuitBreakerStore>(
      "circuitBreaker:groq",
      new RedisCircuitBreakerStore(redis, "groq"),
      new MemoryCircuitBreakerStore(),
      guard,
    );
    expect(await cb.isAllowed()).toBe(true);
    await cb.trip();
    expect(await cb.getState()).toBe("open");

    const rl = withStoreFallback<RateLimiterStore>(
      "rateLimiter",
      new RedisRateLimiterStore(redis),
      new MemoryRateLimiterStore(),
      guard,
    );
    await rl.recordRequest("groq#0");
    expect(await rl.isRateLimited("groq#0")).toBe(false);

    const idLimiter = withStoreFallback<IdentifierLimiterStore>(
      "identifierLimiter",
      new RedisIdentifierLimiterStore(redis, { max: 5, windowMs: 60_000, maxBuckets: 100 }),
      new MemoryIdentifierLimiterStore({ max: 5, windowMs: 60_000, maxBuckets: 100 }),
      guard,
    );
    const idRes = await idLimiter.checkAndRecord("user-1");
    expect(idRes.allowed).toBe(true);
    expect(idRes.remaining).toBe(4);

    const usage = withStoreFallback<UsageTrackerStore>(
      "usageTracker",
      new RedisUsageTrackerStore(redis),
      new MemoryUsageTrackerStore(),
      guard,
    );
    await usage.record("groq", 10, 20);
    expect((await usage.getTotals("groq")).totalTokens).toBe(30);

    const metrics = withStoreFallback<RequestMetricsStore>(
      "requestMetrics",
      new RedisRequestMetricsStore(redis),
      new MemoryRequestMetricsStore(),
      guard,
    );
    await metrics.record("groq", "success");
    expect((await metrics.getTotals("groq")).successRequests).toBe(1);

    const reqLog = withStoreFallback<RequestLogStore>(
      "requestLog",
      new RedisRequestLogStore(redis, 10),
      new MemoryRequestLogStore(10),
      guard,
    );
    await reqLog.append({
      id: "r1",
      timestamp: new Date().toISOString(),
      requestedModel: "free-smart",
      provider: "groq",
      latencyMs: 5,
      status: "success",
      streaming: false,
    });
    expect(await reqLog.getRecent(5)).toHaveLength(1);

    const vk = withStoreFallback<VirtualKeyCounterStore>(
      "vkCounters",
      new RedisVirtualKeyCounterStore(redis),
      new MemoryVirtualKeyCounterStore(),
      guard,
    );
    await vk.set("sk-freellm-test", { requestTimes: [Date.now()], tokenEvents: [] });
    expect((await vk.get("sk-freellm-test")).requestTimes).toHaveLength(1);

    // One warning logged when Redis failed; subsequent ops used cooldown fallback cleanly.
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("UpstashRateLimitStore warns and falls back to memory when Redis fails", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const redis = makeFailingRedis();
    const guard = new RedisFallbackGuard({ cooldownMs: 30_000 });
    const store = new UpstashRateLimitStore(redis, guard);

    const first = await store.increment("127.0.0.1");
    expect(first.totalHits).toBe(1);
    expect(first.resetTime).toBeInstanceOf(Date);

    const second = await store.increment("127.0.0.1");
    expect(second.totalHits).toBe(2);

    await store.decrement("127.0.0.1");
    await store.resetKey("127.0.0.1");
    const afterReset = await store.increment("127.0.0.1");
    expect(afterReset.totalHits).toBe(1);

    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});

describe("createStores and bootGateway Redis resilience", () => {
  const savedEnv = {
    FREELLM_STATE_BACKEND: process.env.FREELLM_STATE_BACKEND,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
    REDIS_TIMEOUT_MS: process.env.REDIS_TIMEOUT_MS,
  };

  beforeEach(() => {
    resetStores();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetStores();
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  it("warns and falls back to memory when Redis env vars are missing", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    const stores = await createStores("redis");
    expect(stores.backend).toBe("memory");
    expect(stores.redis).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
  });

  it("warns and falls back to memory when UPSTASH_REDIS_REST_URL is invalid", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    vi.spyOn(logger, "info").mockImplementation(() => {});
    process.env.UPSTASH_REDIS_REST_URL = "ttps://broken-url.example.com";
    process.env.UPSTASH_REDIS_REST_TOKEN = "secret-token";

    const stores = await createStores("redis");
    expect(stores.backend).toBe("memory");
    expect(stores.redis).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
  });

  it("boots without throwing and warns when Redis is unreachable over the network", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    vi.spyOn(logger, "info").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("fetch failed: ECONNREFUSED")),
    );

    process.env.FREELLM_STATE_BACKEND = "redis";
    process.env.UPSTASH_REDIS_REST_URL = "https://unreachable.upstash.invalid";
    process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
    process.env.REDIS_TIMEOUT_MS = "500";

    await expect(bootGateway()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "routingConfig.getStrategy" }),
      "Redis unavailable; falling back to in-memory store",
    );
  });
});
