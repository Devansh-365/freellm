import { logger } from "../logger.js";

const DEFAULT_COOLDOWN_MS = 30_000;

export interface RedisFallbackOptions {
  /** How long to bypass Redis after a connection/command failure before probing again. */
  cooldownMs?: number;
  /** Clock function for testability. */
  now?: () => number;
}

function resolveDefaultCooldownMs(): number {
  const parsed = Number.parseInt(process.env.REDIS_FALLBACK_COOLDOWN_MS ?? "", 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_COOLDOWN_MS;
}

/**
 * Coordinates graceful fallback from Redis to in-memory stores.
 *
 * When a Redis command fails, logs a warning and routes subsequent calls to the
 * in-memory fallback for a cooldown window so requests neither fail nor stall
 * on repeated failing network round-trips. After the cooldown expires, the next
 * call probes Redis and automatically restores it if healthy.
 */
export class RedisFallbackGuard {
  private unavailableUntil = 0;
  private degraded = false;
  private readonly cooldownMs: number;
  private readonly now: () => number;

  constructor(opts?: RedisFallbackOptions) {
    this.cooldownMs = opts?.cooldownMs ?? resolveDefaultCooldownMs();
    this.now = opts?.now ?? (() => Date.now());
  }

  isDegraded(): boolean {
    return this.degraded && this.now() < this.unavailableUntil;
  }

  async run<T>(
    operation: string,
    redisOp: () => Promise<T>,
    fallbackOp: () => T | Promise<T>,
  ): Promise<T> {
    if (this.now() < this.unavailableUntil) {
      return await fallbackOp();
    }

    try {
      const result = await redisOp();
      if (this.degraded) {
        this.degraded = false;
        this.unavailableUntil = 0;
        logger.info({ operation }, "Redis connection restored");
      }
      return result;
    } catch (err) {
      const failTime = this.now();
      const shouldWarn = failTime >= this.unavailableUntil;
      if (shouldWarn) {
        this.degraded = true;
        this.unavailableUntil = failTime + this.cooldownMs;
        logger.warn(
          { err, operation, cooldownMs: this.cooldownMs },
          "Redis unavailable; falling back to in-memory store",
        );
      }
      return await fallbackOp();
    }
  }
}

/**
 * Wrap a Redis store instance so every async method falls back to the paired
 * in-memory store via the shared RedisFallbackGuard on failure.
 */
export function withStoreFallback<T extends object>(
  storeName: string,
  primary: T,
  fallback: T,
  guard: RedisFallbackGuard,
): T {
  return new Proxy(primary, {
    get(target, prop) {
      if (typeof prop === "symbol" || prop === "then" || prop === "constructor") {
        return Reflect.get(target, prop, target);
      }
      const primaryVal = Reflect.get(target, prop, target);
      if (typeof primaryVal !== "function") {
        return primaryVal;
      }
      const fallbackVal = Reflect.get(fallback, prop, fallback);
      if (typeof fallbackVal !== "function") {
        return primaryVal.bind(target);
      }
      const operation = `${storeName}.${prop}`;
      return (...args: unknown[]) =>
        guard.run(
          operation,
          () => Promise.resolve(primaryVal.apply(target, args)),
          () => fallbackVal.apply(fallback, args),
        );
    },
  });
}
