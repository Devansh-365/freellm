/**
 * Lazy model discovery with a static seed, shared by the aggregator
 * providers whose free catalogs rotate (Kilo, OpenRouter).
 *
 * Provider constructors are synchronous and `models` is read
 * synchronously on every routing decision, so discovery cannot block.
 * The lifecycle is:
 *
 *   1. The list starts as the provider's hardcoded seed.
 *   2. The provider calls `refresh()` from its constructor, but only when
 *      it is enabled. A disabled provider never touches the network.
 *   3. On success the response is filtered by the provider's free-marker
 *      callback, deduped, merged with the seed and swapped in atomically.
 *      On failure, timeout or an empty result the current list is kept
 *      and a warning is logged.
 *   4. Results live for 6 hours. After that, the next `models` read starts
 *      one background refresh and keeps serving the stale list until it
 *      settles. Only one refresh is in flight at a time.
 *
 * There are no intervals. The only timer is the one behind
 * `AbortSignal.timeout`, which Node unrefs, so discovery never keeps the
 * process alive.
 */
import { logger } from "../logger.js";
import type { ModelObject } from "../types.js";

/** Call shape of global fetch, narrowed to what discovery needs. */
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Options accepted by every discovery-backed provider constructor. */
export interface DiscoveryProviderOptions {
  /**
   * Replaces global fetch for catalog discovery. Tests inject a fake that
   * serves fixtures, so no test reaches the real catalog.
   */
  fetchFn?: FetchFn;
  /** Clock in epoch milliseconds, for TTL tests. Defaults to Date.now. */
  now?: () => number;
}

/** The fields of an OpenRouter-style `/models` entry that discovery reads. */
export interface CatalogEntry {
  id: string;
  created?: number;
  context_length?: number | null;
  top_provider?: { context_length?: number | null } | null;
  architecture?: {
    input_modalities?: string[] | null;
    output_modalities?: string[] | null;
  } | null;
  supported_parameters?: string[] | null;
  pricing?: { prompt?: string | number | null; completion?: string | number | null } | null;
  /** Kilo's free marker. OpenRouter does not send it. */
  isFree?: boolean;
  retires_on?: string | null;
  expiration_date?: string | null;
}

/**
 * Per-model capabilities read from the catalog. `ModelObject` only has
 * room for `supportsVision`, so the rest is kept here for lookup.
 */
export interface ModelCapabilities {
  supportsVision: boolean;
  supportsTools: boolean;
  /** `response_format` or `structured_outputs` is listed. */
  supportsJsonMode: boolean;
  contextLength?: number;
}

export const DISCOVERY_TTL_MS = 6 * 60 * 60 * 1000;
export const DISCOVERY_TIMEOUT_MS = 5_000;

/** Fallback `created` timestamp, matching the static provider catalogs. */
const DEFAULT_CREATED = 1700000000;

export interface ModelDiscoveryOptions {
  providerId: string;
  /** Catalog URL. Read on every refresh so base-URL env overrides apply. */
  url: () => string;
  /** Hardcoded models served until discovery succeeds, best first. */
  seed: readonly CatalogEntry[];
  /** Provider-specific free marker and exclusions. */
  filter: (entry: CatalogEntry, now: number) => boolean;
  /** Refresh-on-read only runs while this returns true. */
  isEnabled: () => boolean;
  fetchFn?: FetchFn;
  now?: () => number;
  ttlMs?: number;
  timeoutMs?: number;
}

/**
 * Call the injected fetch, or global fetch when none was injected. Global
 * fetch is looked up at call time, not construction time, so a spy
 * installed later still sees every call.
 */
export function callFetch(
  fetchFn: FetchFn | undefined,
  input: string,
  init?: RequestInit,
): Promise<Response> {
  return fetchFn ? fetchFn(input, init) : fetch(input, init);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export function capabilitiesFromEntry(entry: CatalogEntry): ModelCapabilities {
  const inputs = stringArray(entry.architecture?.input_modalities);
  const params = stringArray(entry.supported_parameters);
  const context = entry.context_length ?? entry.top_provider?.context_length;
  return {
    supportsVision: inputs.includes("image"),
    supportsTools: params.includes("tools"),
    supportsJsonMode: params.includes("response_format") || params.includes("structured_outputs"),
    ...(typeof context === "number" && context > 0 ? { contextLength: context } : {}),
  };
}

/** True when a lifecycle date (YYYY-MM-DD or ISO 8601) is at or before `now`. */
export function isPastDate(value: unknown, now: number): boolean {
  if (typeof value !== "string" || value.length === 0) return false;
  const at = Date.parse(value);
  return Number.isFinite(at) && at <= now;
}

/** True when the catalog says the model has retired or expired. */
export function isRetired(entry: CatalogEntry, now: number): boolean {
  return isPastDate(entry.retires_on, now) || isPastDate(entry.expiration_date, now);
}

/**
 * False when the catalog lists output modalities and text is not one of
 * them (music or image generation models). Missing data counts as text.
 */
export function producesText(entry: CatalogEntry): boolean {
  const outputs = stringArray(entry.architecture?.output_modalities);
  return outputs.length === 0 || outputs.includes("text");
}

/**
 * False when the catalog lists a nonzero prompt or completion price.
 * Router models use "-1" for "variable", which counts as nonzero. A
 * missing price is not evidence of cost, so it passes.
 */
export function hasZeroPrice(entry: CatalogEntry): boolean {
  for (const price of [entry.pricing?.prompt, entry.pricing?.completion]) {
    if (price === undefined || price === null || price === "") continue;
    if (Number(price) !== 0) return false;
  }
  return true;
}

function isCatalogEntry(value: unknown): value is CatalogEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { id?: unknown }).id === "string" &&
    (value as { id: string }).id.length > 0
  );
}

/** The vendor segment of an upstream ID, e.g. "nvidia" for "nvidia/x:free". */
function ownerOf(upstreamId: string): string {
  const slash = upstreamId.indexOf("/");
  return slash > 0 ? upstreamId.slice(0, slash) : upstreamId;
}

interface BuiltList {
  models: ModelObject[];
  capabilities: Map<string, ModelCapabilities>;
}

function buildList(providerId: string, entries: readonly CatalogEntry[]): BuiltList {
  const models: ModelObject[] = [];
  const capabilities = new Map<string, ModelCapabilities>();
  for (const entry of entries) {
    const id = `${providerId}/${entry.id}`;
    if (capabilities.has(id)) continue;
    const caps = capabilitiesFromEntry(entry);
    capabilities.set(id, caps);
    models.push({
      id,
      object: "model",
      created:
        typeof entry.created === "number" && entry.created > 0 ? entry.created : DEFAULT_CREATED,
      owned_by: ownerOf(entry.id),
      provider: providerId,
      ...(caps.supportsVision ? { supportsVision: true } : {}),
    });
  }
  return { models, capabilities };
}

/**
 * Seed entries keep their curated position (the router treats the list as
 * best first) but take fresher catalog data when discovery saw them.
 * Discovered models the seed does not know are appended in catalog order.
 */
function mergeWithSeed(
  seed: readonly CatalogEntry[],
  discovered: readonly CatalogEntry[],
): CatalogEntry[] {
  const byId = new Map<string, CatalogEntry>();
  for (const entry of discovered) {
    if (!byId.has(entry.id)) byId.set(entry.id, entry);
  }
  const merged: CatalogEntry[] = [];
  const seen = new Set<string>();
  for (const entry of seed) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(byId.get(entry.id) ?? entry);
  }
  for (const entry of byId.values()) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
  }
  return merged;
}

export class ModelDiscovery {
  private readonly options: ModelDiscoveryOptions;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly timeoutMs: number;
  private current: BuiltList;
  private inFlight: Promise<void> | undefined;
  /** When the last refresh settled, success or not. Undefined until the first one. */
  private lastAttemptAt: number | undefined;

  constructor(options: ModelDiscoveryOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? DISCOVERY_TTL_MS;
    this.timeoutMs = options.timeoutMs ?? DISCOVERY_TIMEOUT_MS;
    this.current = buildList(options.providerId, options.seed);
  }

  /**
   * The current list. When the provider is enabled and the cache is stale
   * (or discovery never ran), this starts one background refresh and
   * still returns the current list straight away.
   */
  get models(): ModelObject[] {
    if (!this.inFlight && this.isStale() && this.options.isEnabled()) {
      void this.refresh();
    }
    return this.current.models;
  }

  /** The in-flight refresh, if any. Never rejects. */
  get pending(): Promise<void> | undefined {
    return this.inFlight;
  }

  /** Capabilities for a prefixed model ID (e.g. "kilo/kilo-auto/free"). */
  capabilities(modelId: string): ModelCapabilities | undefined {
    return this.current.capabilities.get(modelId);
  }

  /**
   * Start a refresh unless one is already running, and return the
   * in-flight promise. It never rejects: failures are logged and the
   * current list stays in place.
   */
  refresh(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    const run = this.run().finally(() => {
      this.lastAttemptAt = this.now();
      this.inFlight = undefined;
    });
    this.inFlight = run;
    return run;
  }

  private isStale(): boolean {
    return this.lastAttemptAt === undefined || this.now() - this.lastAttemptAt >= this.ttlMs;
  }

  private async run(): Promise<void> {
    const provider = this.options.providerId;
    try {
      const entries = await this.fetchCatalog();
      const now = this.now();
      const discovered = entries.filter((entry) => this.options.filter(entry, now));
      if (discovered.length === 0) {
        logger.warn(
          { provider, catalogSize: entries.length },
          "model discovery found no usable free models, keeping the current list",
        );
        return;
      }
      const next = buildList(provider, mergeWithSeed(this.options.seed, discovered));
      this.current = next;
      logger.info(
        { provider, discovered: discovered.length, total: next.models.length },
        "model discovery complete",
      );
    } catch (err) {
      logger.warn(
        { provider, err: err instanceof Error ? err.message : String(err) },
        "model discovery failed, keeping the current list",
      );
    }
  }

  private async fetchCatalog(): Promise<CatalogEntry[]> {
    const response = await callFetch(this.options.fetchFn, this.options.url(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`catalog request returned HTTP ${response.status}`);
    }
    const body = (await response.json()) as { data?: unknown } | null;
    if (!body || !Array.isArray(body.data)) {
      throw new Error("catalog response has no data array");
    }
    return body.data.filter(isCatalogEntry);
  }
}
