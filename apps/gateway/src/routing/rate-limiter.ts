export interface WindowConfig {
  windowMs: number;
  maxRequests: number;
}

// Conservative free-tier defaults per provider (kept below actual limits to avoid hard 429s).
// These limits apply PER KEY when multiple API keys are configured for a provider.
const PROVIDER_WINDOW_CONFIGS: Record<string, WindowConfig> = {
  groq: { windowMs: 60_000, maxRequests: 28 }, // ~30 RPM free per key
  gemini: { windowMs: 60_000, maxRequests: 13 }, // ~15 RPM free per key
  nim: { windowMs: 60_000, maxRequests: 38 }, // ~40 RPM free per key
  // Cloudflare has no published RPM; it rations by Neurons per day
  // (~10k/day). 20 RPM keeps us well under any realistic burst rate
  // and lets CF's own limiter enforce the Neuron budget. On 429 we
  // honor their Retry-After.
  cloudflare: { windowMs: 60_000, maxRequests: 20 },
  nova: { windowMs: 60_000, maxRequests: 18 }, // 20 RPM documented per Nova 2 model
  // OpenRouter :free models allow 20 RPM; conservative 18. The daily cap
  // (50/day, or 1,000/day after a $10 purchase) is enforced upstream.
  openrouter: { windowMs: 60_000, maxRequests: 18 },
  // Soft cap only. Z.ai's real limit is one request in flight, enforced by
  // the queue in providers/zai.ts.
  zai: { windowMs: 60_000, maxRequests: 50 },
  requesty: { windowMs: 60_000, maxRequests: 18 }, // 20 RPM / 200 RPD per org, all free models
  // Kilo documents 200 req/hour per IP for keyless use; conservative 180.
  // Note the 1-hour window, unlike the 1-minute window of other providers.
  kilo: { windowMs: 3_600_000, maxRequests: 180 },
  ollama: { windowMs: 60_000, maxRequests: 999 }, // local, effectively unlimited
};

const FALLBACK_CONFIG: WindowConfig = { windowMs: 60_000, maxRequests: 10 };

interface CooldownEntry {
  blockedUntil: number;
}

/**
 * Extract the provider ID from a tracking ID.
 * Tracking IDs are either bare provider IDs ("groq") or composites ("groq#0", "groq#1").
 * The config is always looked up by the bare provider ID.
 */
function getProviderId(trackingId: string): string {
  const hashIdx = trackingId.indexOf("#");
  return hashIdx === -1 ? trackingId : trackingId.substring(0, hashIdx);
}

export class RateLimiter {
  private cooldowns = new Map<string, CooldownEntry>();
  private windows = new Map<string, number[]>(); // per-key request timestamps

  /** Call every time a request is dispatched to a specific key. */
  recordRequest(trackingId: string): void {
    const now = Date.now();
    const cfg = PROVIDER_WINDOW_CONFIGS[getProviderId(trackingId)] ?? FALLBACK_CONFIG;
    const existing = this.windows.get(trackingId) ?? [];
    const fresh = existing.filter((t) => now - t < cfg.windowMs);
    fresh.push(now);
    this.windows.set(trackingId, fresh);
  }

  /** Returns true if the key should be skipped (cooldown OR window full). */
  isRateLimited(trackingId: string): boolean {
    const cooldown = this.cooldowns.get(trackingId);
    if (cooldown) {
      if (Date.now() < cooldown.blockedUntil) return true;
      this.cooldowns.delete(trackingId);
    }
    return this.isWindowFull(trackingId);
  }

  private isWindowFull(trackingId: string): boolean {
    const now = Date.now();
    const cfg = PROVIDER_WINDOW_CONFIGS[getProviderId(trackingId)] ?? FALLBACK_CONFIG;
    const window = this.windows.get(trackingId);
    if (!window || window.length === 0) return false;
    const fresh = window.filter((t) => now - t < cfg.windowMs);
    this.windows.set(trackingId, fresh);
    return fresh.length >= cfg.maxRequests;
  }

  /** Call when a specific key receives an upstream 429. */
  markRateLimited(trackingId: string, retryAfterSeconds?: number): void {
    const cooldownMs = retryAfterSeconds != null ? retryAfterSeconds * 1_000 : 60_000;
    this.cooldowns.set(trackingId, { blockedUntil: Date.now() + cooldownMs });
  }

  /** Call on successful response — clears the explicit cooldown for that key. */
  clearRateLimit(trackingId: string): void {
    this.cooldowns.delete(trackingId);
  }

  /** Returns current sliding-window stats for a specific key. */
  getWindowStats(trackingId: string): {
    requestsInWindow: number;
    maxRequests: number;
    windowMs: number;
    retryAfterMs: number | null;
  } {
    const now = Date.now();
    const cfg = PROVIDER_WINDOW_CONFIGS[getProviderId(trackingId)] ?? FALLBACK_CONFIG;
    const window = this.windows.get(trackingId) ?? [];
    const fresh = window.filter((t) => now - t < cfg.windowMs);
    const cooldown = this.cooldowns.get(trackingId);
    const retryAfterMs =
      cooldown && now < cooldown.blockedUntil ? cooldown.blockedUntil - now : null;
    return {
      requestsInWindow: fresh.length,
      maxRequests: cfg.maxRequests,
      windowMs: cfg.windowMs,
      retryAfterMs,
    };
  }
}
