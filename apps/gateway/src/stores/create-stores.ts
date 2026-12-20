import type { Redis } from "@upstash/redis";
import { logger } from "../logger.js";
import { MemoryCacheBackend } from "./cache/memory.js";
import type { CacheBackend } from "./cache/types.js";
import { MemoryCircuitBreakerStore } from "./circuit-breaker/memory.js";
import type { CircuitBreakerStore } from "./circuit-breaker/types.js";
import {
  MemoryIdentifierLimiterStore,
  parseIdentifierLimitEnv,
} from "./identifier-limiter/memory.js";
import type {
  IdentifierLimiterConfig,
  IdentifierLimiterStore,
} from "./identifier-limiter/types.js";
import { MemoryProviderDisableStore } from "./provider-disable/memory.js";
import type { ProviderDisableStore } from "./provider-disable/types.js";
import { MemoryRateLimiterStore } from "./rate-limiter/memory.js";
import type { RateLimiterStore } from "./rate-limiter/types.js";
import { RedisFallbackGuard, withStoreFallback } from "./redis-fallback.js";
import { RedisFallbackGuard, withStoreFallback } from "./redis-fallback.js";
import { MemoryRequestLogStore } from "./request-log/memory.js";
import type { RequestLogStore } from "./request-log/types.js";
import { MemoryRequestMetricsStore } from "./request-metrics/memory.js";
import type { RequestMetricsStore } from "./request-metrics/types.js";
import { MemoryRoutingConfigStore } from "./routing-config/memory.js";
import type { RoutingConfigStore } from "./routing-config/types.js";
import { type StateBackend, resolveStateBackend } from "./types.js";
import { MemoryUsageTrackerStore } from "./usage/memory.js";
import type { UsageTrackerStore } from "./usage/types.js";
import { MemoryVirtualKeyCounterStore } from "./virtual-keys/memory.js";
import type { VirtualKeyCounterStore } from "./virtual-keys/types.js";

function requestLogMaxEntries(): number {
  const n = Number.parseInt(process.env.REQUEST_LOG_MAX_ENTRIES ?? "500", 10);
  return Number.isFinite(n) && n >= 1 ? n : 500;
}

export interface GatewayStores {
  backend: StateBackend;
  redis: Redis | null;
  redisFallback: RedisFallbackGuard | null;
  createRateLimiter: () => RateLimiterStore;
  createCircuitBreaker: (providerId: string) => CircuitBreakerStore;
  createIdentifierLimiter: (config?: IdentifierLimiterConfig) => IdentifierLimiterStore;
  cacheBackend: CacheBackend;
  usageTracker: UsageTrackerStore;
  vkCounters: VirtualKeyCounterStore;
  providerDisable: ProviderDisableStore;
  requestMetrics: RequestMetricsStore;
  requestLogStore: RequestLogStore;
  routingConfig: RoutingConfigStore;
}

function createMemoryStores(): GatewayStores {
  const maxLog = requestLogMaxEntries();
  return {
    backend: "memory",
    redis: null,
    redisFallback: null,
    createRateLimiter: () => new MemoryRateLimiterStore(),
    createCircuitBreaker: (_providerId: string) => new MemoryCircuitBreakerStore(),
    createIdentifierLimiter: (config) =>
      new MemoryIdentifierLimiterStore(
        config ??
          parseIdentifierLimitEnv(
            process.env.FREELLM_IDENTIFIER_LIMIT,
            Number.parseInt(process.env.FREELLM_IDENTIFIER_MAX_BUCKETS ?? "10000", 10),
          ),
      ),
    cacheBackend: new MemoryCacheBackend(),
    usageTracker: new MemoryUsageTrackerStore(),
    vkCounters: new MemoryVirtualKeyCounterStore(),
    providerDisable: new MemoryProviderDisableStore(),
    requestMetrics: new MemoryRequestMetricsStore(),
    requestLogStore: new MemoryRequestLogStore(maxLog),
    routingConfig: new MemoryRoutingConfigStore(),
  };
}

let _stores: GatewayStores | null = null;

/**
 * Build gateway stores for the configured backend.
 * Redis implementations are loaded lazily so memory-only deploys never
 * touch @upstash/redis at runtime beyond the type import being erased.
 */
export async function createStores(
  backend: StateBackend = resolveStateBackend(),
): Promise<GatewayStores> {
  if (backend === "memory") {
    return createMemoryStores();
  }

  const { createRedisClient } = await import("./redis-client.js");
  const { RedisRateLimiterStore } = await import("./rate-limiter/redis.js");
  const { RedisCircuitBreakerStore } = await import("./circuit-breaker/redis.js");
  const { RedisIdentifierLimiterStore } = await import("./identifier-limiter/redis.js");
  const { RedisCacheBackend } = await import("./cache/redis.js");
  const { RedisUsageTrackerStore } = await import("./usage/redis.js");
  const { RedisVirtualKeyCounterStore } = await import("./virtual-keys/redis.js");
  const { RedisProviderDisableStore } = await import("./provider-disable/redis.js");
  const { RedisRequestMetricsStore } = await import("./request-metrics/redis.js");
  const { RedisRequestLogStore } = await import("./request-log/redis.js");
  const { RedisRoutingConfigStore } = await import("./routing-config/redis.js");

  let redis: Redis;
  try {
    redis = createRedisClient();
  } catch (err) {
    logger.warn(
      { err },
      "Failed to initialize Redis client; falling back to in-memory state backend",
    );
    return createMemoryStores();
  }

  const fallbackGuard = new RedisFallbackGuard();
  const maxLog = requestLogMaxEntries();
  return {
    backend: "redis",
    redis,
    redisFallback: fallbackGuard,
    createRateLimiter: () =>
      withStoreFallback<RateLimiterStore>(
        "rateLimiter",
        new RedisRateLimiterStore(redis),
        new MemoryRateLimiterStore(),
        fallbackGuard,
      ),
    createCircuitBreaker: (providerId: string) =>
      withStoreFallback<CircuitBreakerStore>(
        `circuitBreaker:${providerId}`,
        new RedisCircuitBreakerStore(redis, providerId),
        new MemoryCircuitBreakerStore(),
        fallbackGuard,
      ),
    createIdentifierLimiter: (config) => {
      const resolvedConfig =
        config ??
        parseIdentifierLimitEnv(
          process.env.FREELLM_IDENTIFIER_LIMIT,
          Number.parseInt(process.env.FREELLM_IDENTIFIER_MAX_BUCKETS ?? "10000", 10),
        );
      return withStoreFallback<IdentifierLimiterStore>(
        "identifierLimiter",
        new RedisIdentifierLimiterStore(redis, resolvedConfig),
        new MemoryIdentifierLimiterStore(resolvedConfig),
        fallbackGuard,
      );
    },
    cacheBackend: withStoreFallback<CacheBackend>(
      "cache",
      new RedisCacheBackend(redis),
      new MemoryCacheBackend(),
      fallbackGuard,
    ),
    usageTracker: withStoreFallback<UsageTrackerStore>(
      "usageTracker",
      new RedisUsageTrackerStore(redis),
      new MemoryUsageTrackerStore(),
      fallbackGuard,
    ),
    vkCounters: withStoreFallback<VirtualKeyCounterStore>(
      "vkCounters",
      new RedisVirtualKeyCounterStore(redis),
      new MemoryVirtualKeyCounterStore(),
      fallbackGuard,
    ),
    providerDisable: withStoreFallback<ProviderDisableStore>(
      "providerDisable",
      new RedisProviderDisableStore(redis),
      new MemoryProviderDisableStore(),
      fallbackGuard,
    ),
    requestMetrics: withStoreFallback<RequestMetricsStore>(
      "requestMetrics",
      new RedisRequestMetricsStore(redis),
      new MemoryRequestMetricsStore(),
      fallbackGuard,
    ),
    requestLogStore: withStoreFallback<RequestLogStore>(
      "requestLog",
      new RedisRequestLogStore(redis, maxLog),
      new MemoryRequestLogStore(maxLog),
      fallbackGuard,
    ),
    routingConfig: withStoreFallback<RoutingConfigStore>(
      "routingConfig",
      new RedisRoutingConfigStore(redis),
      new MemoryRoutingConfigStore(),
      fallbackGuard,
    ),
  };
}

/** Initialize (or return) the process-wide store singleton. */
export async function initStores(backend?: StateBackend): Promise<GatewayStores> {
  if (_stores && (backend === undefined || backend === _stores.backend)) {
    return _stores;
  }
  _stores = await createStores(backend);
  return _stores;
}

export function getStores(): GatewayStores {
  if (!_stores) {
    // Sync fallback for tests that construct providers before initStores.
    _stores = createMemoryStores();
  }
  return _stores;
}

/** Test helper: replace the singleton. */
export function setStores(stores: GatewayStores): void {
  _stores = stores;
}

/** Test helper: reset to uninitialized. */
export function resetStores(): void {
  _stores = null;
}
