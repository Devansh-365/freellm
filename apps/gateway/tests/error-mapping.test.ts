import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "../src/logger.js";
import { BaseProvider } from "../src/providers/base.js";
import { CircuitBreaker } from "../src/routing/circuit-breaker.js";
import type { ProviderRegistry } from "../src/routing/registry.js";
import { GatewayRouter, ProviderClientError } from "../src/routing/router.js";
import {
  bodyIndicatesModelUnavailable,
  summarizeErrorBody,
  summarizeUpstreamError,
} from "../src/routing/upstream-errors.js";
import type { ChatCompletionRequest, ModelObject } from "../src/types.js";

/**
 * Amazon Nova answers a missing or invalid key with an HTML 500 page
 * ("Login Provider Error"), not a 401. Providers that opt in with
 * `htmlServerErrorIsAuthFailure` get that 500 treated as a key auth
 * failure: a 600s key cooldown and no circuit breaker failure. Everyone
 * else keeps the old behavior.
 *
 * These tests use real BaseProvider subclasses so the rate limiter and
 * circuit breaker under test are the production ones.
 */

const NOVA_HTML = readFileSync(new URL("./fixtures/nova_error.html", import.meta.url), "utf8");
const NOVA_SUMMARY =
  "Amazon | Login Provider Error. | Your Login Provider is not acting as expected, please contact your login administrator.";

const OK_BODY = {
  id: "chatcmpl-test",
  object: "chat.completion",
  created: 0,
  model: "m",
  choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};

interface Canned {
  status: number;
  body: string;
  contentType: string;
}

const OK: Canned = { status: 200, body: JSON.stringify(OK_BODY), contentType: "application/json" };
const NOVA_500: Canned = {
  status: 500,
  body: NOVA_HTML,
  contentType: "text/html; charset=UTF-8",
};
const CDN_503: Canned = {
  status: 503,
  body: "<html><head><title>503 Service Unavailable</title></head><body></body></html>",
  contentType: "text/html",
};
const JSON_500: Canned = {
  status: 500,
  body: JSON.stringify({ error: { message: "internal error" } }),
  contentType: "application/json",
};

/** A BaseProvider whose complete() returns canned responses instead of calling fetch. */
class CannedProvider extends BaseProvider {
  readonly id: string;
  readonly name: string;
  readonly baseUrl = "http://upstream.invalid";
  readonly models: ModelObject[];
  // Pin the threshold so the tests do not depend on CB_FAILURE_THRESHOLD.
  protected circuitBreaker = new CircuitBreaker({ failureThreshold: 3 });
  callCount = 0;
  private readonly keys: string[];
  private readonly responses: Canned[];

  constructor(id: string, responses: Canned[], keyCount = 1) {
    super();
    this.id = id;
    this.name = id;
    this.models = [{ id: `${id}/m`, object: "model", created: 0, owned_by: id, provider: id }];
    this.responses = responses;
    this.keys = Array.from({ length: keyCount }, (_, i) => `${id}-key-${i}`);
  }

  protected getApiKeys(): string[] {
    return this.keys;
  }

  async complete(_request: ChatCompletionRequest): Promise<Response> {
    const picked = this.pickKey();
    if (!picked) throw new Error(`${this.id} has no available keys`);
    const canned = this.responses[Math.min(this.callCount, this.responses.length - 1)] ?? OK;
    this.callCount++;
    const response = new Response(canned.body, {
      status: canned.status,
      headers: { "content-type": canned.contentType },
    });
    this.attachResponseToKey(response, picked.trackingId);
    return response;
  }
}

/** Opts in exactly the way the Nova provider does. */
class NovaLikeProvider extends CannedProvider {
  readonly htmlServerErrorIsAuthFailure = true;
}

/** Registry stub that hands out available providers in array order, like the real one filters. */
function fakeRegistry(providers: BaseProvider[]): ProviderRegistry {
  const available = () => providers.filter((p) => p.isAvailable());
  return {
    getAll: () => providers,
    getEnabled: () => providers,
    getAvailable: available,
    getById: (id: string) => providers.find((p) => p.id === id),
    getAllModels: () => providers.flatMap((p) => p.models),
    getProviderForMetaModel: (_meta: string, excluded: Set<string>) =>
      available().find((p) => !excluded.has(p.id)),
    getStatusAll: () => [],
  } as unknown as ProviderRegistry;
}

const req = (model: string): ChatCompletionRequest => ({
  model,
  messages: [{ role: "user", content: "hi" }],
});

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("HTML 500 from a provider that opts in (Nova)", () => {
  it("cools the key down for about 600s and fails over without a circuit breaker failure", async () => {
    const nova = new NovaLikeProvider("nova", [NOVA_500], 2);
    const fallback = new CannedProvider("gemini", [OK]);
    const onError = vi.spyOn(nova, "onError");
    const router = new GatewayRouter(fakeRegistry([nova, fallback]));

    const result = await router.route(req("free"));

    expect(result.provider.id).toBe("gemini");
    expect(result.attempted).toEqual(["nova", "gemini"]);
    expect(result.failoverCount).toBe(1);

    const [key0, key1] = nova.getKeysStatus();
    expect(key0?.rateLimited).toBe(true);
    expect(key0?.retryAfterMs).toBeGreaterThan(590_000);
    expect(key0?.retryAfterMs).toBeLessThanOrEqual(600_000);
    // Key-level, not provider-level: the other key still serves.
    expect(key1?.rateLimited).toBe(false);
    expect(nova.isAvailable()).toBe(true);

    expect(onError).not.toHaveBeenCalled();
    expect(nova.getStats().failedRequests).toBe(0);
    expect(nova.getCircuitBreakerState()).toBe("closed");
  });

  it("logs a warning with the text extracted from the HTML page", async () => {
    const nova = new NovaLikeProvider("nova", [NOVA_500]);
    const router = new GatewayRouter(fakeRegistry([nova, new CannedProvider("gemini", [OK])]));

    await router.route(req("free"));

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "nova",
        status: 500,
        cooldownSeconds: 600,
        upstreamMessage: NOVA_SUMMARY,
      }),
      expect.stringContaining("API key may be invalid or the region unsupported"),
    );
  });

  it("never opens the circuit breaker, however many keys fail", async () => {
    const nova = new NovaLikeProvider("nova", [NOVA_500], 3);
    const fallback = new CannedProvider("gemini", [OK]);
    const router = new GatewayRouter(fakeRegistry([nova, fallback]));

    for (let i = 0; i < 3; i++) await router.route(req("free"));

    expect(nova.callCount).toBe(3);
    expect(nova.getKeysStatus().every((k) => k.rateLimited)).toBe(true);
    expect(nova.getCircuitBreakerState()).toBe("closed");
    expect(nova.getStats().failedRequests).toBe(0);

    // Every key is cooling down, so the next request skips Nova entirely.
    const result = await router.route(req("free"));
    expect(result.attempted).toEqual(["gemini"]);
    expect(nova.callCount).toBe(3);
  });

  it("strict mode surfaces the 500 and still cools the key without a breaker failure", async () => {
    const nova = new NovaLikeProvider("nova", [NOVA_500]);
    const fallback = new CannedProvider("gemini", [OK]);
    const router = new GatewayRouter(fakeRegistry([nova, fallback]));

    const err = await router.route(req("nova/m"), { strict: true }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ProviderClientError);
    expect((err as ProviderClientError).statusCode).toBe(500);
    expect(fallback.callCount).toBe(0);
    expect(nova.getKeysStatus()[0]?.rateLimited).toBe(true);
    expect(nova.getStats().failedRequests).toBe(0);
  });

  it.each([
    ["a JSON 500", JSON_500],
    ["an HTML 503", CDN_503],
  ])("treats %s as an ordinary server error", async (_label, canned) => {
    const nova = new NovaLikeProvider("nova", [canned]);
    const onError = vi.spyOn(nova, "onError");
    const router = new GatewayRouter(fakeRegistry([nova, new CannedProvider("gemini", [OK])]));

    const result = await router.route(req("free"));

    expect(result.provider.id).toBe("gemini");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(nova.getKeysStatus()[0]?.rateLimited).toBe(false);
  });
});

describe("HTML 500 from a provider that does not opt in", () => {
  it("still calls onError() and counts toward the circuit breaker", async () => {
    const plain = new CannedProvider("cloudflare", [NOVA_500]);
    const fallback = new CannedProvider("gemini", [OK]);
    const onError = vi.spyOn(plain, "onError");
    const router = new GatewayRouter(fakeRegistry([plain, fallback]));

    const result = await router.route(req("free"));

    expect(result.provider.id).toBe("gemini");
    expect(result.failoverCount).toBe(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(plain.getStats().failedRequests).toBe(1);
    // No key cooldown: the HTML is not read as an auth signal.
    expect(plain.getKeysStatus()[0]?.rateLimited).toBe(false);
    expect(warn).not.toHaveBeenCalledWith(
      expect.objectContaining({ cooldownSeconds: 600 }),
      expect.anything(),
    );

    // Two more HTML 500s reach the failure threshold and open the breaker.
    await router.route(req("free"));
    await router.route(req("free"));
    expect(onError).toHaveBeenCalledTimes(3);
    expect(plain.getCircuitBreakerState()).toBe("open");
    expect(plain.isAvailable()).toBe(false);
  });
});

describe("HTML error body extraction", () => {
  it("summarizes Nova's page from its title, h1 and p text", () => {
    const summary = summarizeErrorBody(NOVA_HTML);
    expect(summary).toBe(NOVA_SUMMARY);
    // Styles, SVG and the request-id <pre> are left out.
    expect(summary).not.toContain("mons-error-page-template");
    expect(summary).not.toContain("RID:");
  });

  it("strips nested tags and decodes common entities", () => {
    expect(
      summarizeErrorBody(
        "<!DOCTYPE html><html><head><title>Bad &amp; Broken</title></head><body><p>Model <b>x</b> &lt;gone&gt;</p></body></html>",
      ),
    ).toBe("Bad & Broken | Model x <gone>");
  });

  it("falls back to the page text, without style or script, when there is no title, h1 or p", () => {
    expect(
      summarizeErrorBody(
        "<html><style>body{color:red}</style><script>var a=1;</script><div>Gateway <span>Timeout</span></div></html>",
      ),
    ).toBe("Gateway Timeout");
  });

  it("classifies HTML bodies by their text, not their markup", () => {
    expect(bodyIndicatesModelUnavailable(NOVA_HTML)).toBe(false);
    expect(
      bodyIndicatesModelUnavailable(
        "<html><head><title>Error</title></head><body><h1>The model foo does not exist</h1></body></html>",
      ),
    ).toBe(true);
  });

  it("summarizes JSON and plain-text bodies, and redacts secrets", () => {
    expect(summarizeErrorBody(JSON.stringify({ error: { message: "  bad\n  key " } }))).toBe(
      "bad key",
    );
    expect(summarizeErrorBody("upstream said Bearer abc.def-123")).toBe(
      "upstream said Bearer [REDACTED]",
    );
    expect(summarizeErrorBody("x".repeat(1_000))).toHaveLength(300);
    expect(summarizeErrorBody("")).toBeUndefined();
  });

  it("summarizeUpstreamError reads a clone and leaves the response unread", async () => {
    const response = new Response(NOVA_HTML, {
      status: 500,
      headers: { "content-type": "text/html; charset=UTF-8" },
    });
    expect(await summarizeUpstreamError(response)).toBe(NOVA_SUMMARY);
    expect(response.bodyUsed).toBe(false);
  });
});
