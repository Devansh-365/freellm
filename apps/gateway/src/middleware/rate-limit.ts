import type { Redis } from "@upstash/redis";
import type { NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { freellmError } from "../errors/index.js";
import { getStores } from "../stores/create-stores.js";
import { RedisFallbackGuard } from "../stores/redis-fallback.js";
import { isApiPath } from "./paths.js";

const windowMs = Number.parseInt(process.env.RATE_LIMIT_WINDOW_MS ?? "60000", 10);
const max = Number.parseInt(process.env.RATE_LIMIT_RPM ?? "60", 10);

class MemoryRateLimitFallback {
  private hits = new Map<string, { totalHits: number; resetAt: number }>();

  increment(key: string): { totalHits: number; resetTime: Date } {
    const now = Date.now();
    if (this.hits.size > 10_000) {
      for (const [k, v] of this.hits) {
        if (now >= v.resetAt) this.hits.delete(k);
      }
    }
    const existing = this.hits.get(key);
    if (!existing || now >= existing.resetAt) {
      const resetAt = now + windowMs;
      this.hits.set(key, { totalHits: 1, resetAt });
      return { totalHits: 1, resetTime: new Date(resetAt) };
    }
    existing.totalHits += 1;
    return { totalHits: existing.totalHits, resetTime: new Date(existing.resetAt) };
  }

  decrement(key: string): void {
    const existing = this.hits.get(key);
    if (!existing) return;
    existing.totalHits = Math.max(0, existing.totalHits - 1);
  }

  resetKey(key: string): void {
    this.hits.delete(key);
  }
}

/**
 * Minimal express-rate-limit Store backed by Upstash Redis, with automatic
 * warning + in-memory fallback when Redis is unreachable.
 * Implements the subset used by express-rate-limit v7.
 */
export class UpstashRateLimitStore {
  prefix = "freellm:iprl:";
  private fallback = new MemoryRateLimitFallback();
  private guard: RedisFallbackGuard;

  constructor(
    private redis: Redis,
    guard?: RedisFallbackGuard | null,
  ) {
    this.guard = guard ?? new RedisFallbackGuard();
  }

  async increment(key: string): Promise<{ totalHits: number; resetTime: Date | undefined }> {
    return this.guard.run(
      "clientRateLimit.increment",
      async () => {
        const redisKey = this.prefix + key;
        const totalHits = await this.redis.incr(redisKey);
        if (totalHits === 1) {
          await this.redis.pexpire(redisKey, windowMs);
        }
        const pttl = await this.redis.pttl(redisKey);
        const resetTime = new Date(Date.now() + Math.max(pttl, 0));
        return { totalHits, resetTime };
      },
      () => this.fallback.increment(key),
    );
  }

  async decrement(key: string): Promise<void> {
    await this.guard.run(
      "clientRateLimit.decrement",
      async () => {
        await this.redis.decr(this.prefix + key);
      },
      () => this.fallback.decrement(key),
    );
  }

  async resetKey(key: string): Promise<void> {
    await this.guard.run(
      "clientRateLimit.resetKey",
      async () => {
        await this.redis.del(this.prefix + key);
      },
      () => this.fallback.resetKey(key),
    );
  }
}

function buildClientRateLimit() {
  const stores = getStores();
  const store =
    stores.backend === "redis" && stores.redis
      ? new UpstashRateLimitStore(stores.redis as Redis, stores.redisFallback)
      : undefined;

  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    ...(store ? { store: store as never } : {}),
    skip: (req) => !isApiPath(req.path),
    handler: (_req: Request, _res: Response, next: NextFunction) => {
      next(
        freellmError({
          code: "client_rate_limited",
          message: `Client rate limit exceeded. Max ${max} requests per ${windowMs / 1000}s.`,
          retry_after_ms: windowMs,
        }),
      );
    },
  });
}

/** Lazily constructed so initStores() can run first. */
let _middleware: ReturnType<typeof rateLimit> | null = null;

export function clientRateLimit(req: Request, res: Response, next: NextFunction): void {
  if (!_middleware) {
    _middleware = buildClientRateLimit();
  }
  _middleware(req, res, next);
}

/** Test helper. */
export function resetClientRateLimit(): void {
  _middleware = null;
}
