/**
 * Unit tests for the Amazon Nova provider.
 *
 * Hermetic: global fetch is mocked. Covers opt-in enablement, the static
 * Nova 2 model list, the auth header and URL, the named tool_choice
 * mapping, and the HTML 500 that Nova returns for a missing or invalid
 * key (the `nova_error.html` fixture), including the opt-in flag the
 * router uses to treat it as a key auth failure.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NovaProvider } from "../src/providers/nova.js";
import type { ChatCompletionRequest, ChatTool } from "../src/types.js";

const NOVA_HTML = readFileSync(new URL("./fixtures/nova_error.html", import.meta.url), "utf8");

class ExposedNovaProvider extends NovaProvider {
  public exposeMapRequest(request: ChatCompletionRequest): ChatCompletionRequest {
    return this.mapRequest(request);
  }
  public exposeGetApiKeys(): string[] {
    return this.getApiKeys();
  }
}

const nova = () => new ExposedNovaProvider();

const req = (overrides: Partial<ChatCompletionRequest> = {}): ChatCompletionRequest => ({
  model: "nova/nova-2-lite-v1",
  messages: [{ role: "user", content: "hi" }],
  ...overrides,
});

const tool = (name: string): ChatTool => ({
  type: "function",
  function: { name, parameters: { type: "object", properties: {} } },
});

function mockFetch(make: () => Response) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => make());
}

const ok = () =>
  new Response(JSON.stringify({ choices: [] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

let savedKey: string | undefined;

beforeEach(() => {
  savedKey = process.env.NOVA_API_KEY;
  process.env.NOVA_API_KEY = "nk-test";
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedKey === undefined) delete process.env.NOVA_API_KEY;
  else process.env.NOVA_API_KEY = savedKey;
});

describe("NovaProvider identity and models", () => {
  it("has the expected id, name and base URL", () => {
    const p = nova();
    expect(p.id).toBe("nova");
    expect(p.name).toBe("Amazon Nova");
    expect(p.baseUrl).toBe("https://api.nova.amazon.com/v1");
  });

  it("lists only the Nova 2 Pro and Lite models, both vision-capable", () => {
    const p = nova();
    expect(p.models.map((m) => m.id)).toEqual(["nova/nova-2-pro-v1", "nova/nova-2-lite-v1"]);
    for (const m of p.models) {
      expect(m.provider).toBe("nova");
      expect(m.owned_by).toBe("amazon");
      expect(m.supportsVision).toBe(true);
    }
    expect(p.supportsTools).toBe(true);
  });

  it("opts in to treating an HTML 500 as a key auth failure", () => {
    expect(nova().htmlServerErrorIsAuthFailure).toBe(true);
  });
});

describe("NovaProvider enablement (opt-in via NOVA_API_KEY)", () => {
  it("is disabled without NOVA_API_KEY", () => {
    delete process.env.NOVA_API_KEY;
    const p = nova();
    expect(p.isEnabled()).toBe(false);
    expect(p.isAvailable()).toBe(false);
  });

  it("is enabled with a key", () => {
    expect(nova().isEnabled()).toBe(true);
  });

  it("parses comma-separated keys", () => {
    process.env.NOVA_API_KEY = "a, b";
    expect(nova().exposeGetApiKeys()).toEqual(["a", "b"]);
  });
});

describe("NovaProvider request shape", () => {
  it("posts to /v1/chat/completions with a Bearer key and no provider prefix", async () => {
    const fetchSpy = mockFetch(ok);
    await nova().complete(req());

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe("https://api.nova.amazon.com/v1/chat/completions");
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer nk-test");
    expect(JSON.parse(String(init?.body)).model).toBe("nova-2-lite-v1");
  });

  it("maps a named tool_choice to required and narrows tools to that function", () => {
    const mapped = nova().exposeMapRequest(
      req({
        tools: [tool("get_weather"), tool("get_time")],
        tool_choice: { type: "function", function: { name: "get_time" } },
      }),
    );
    expect(mapped.tool_choice).toBe("required");
    expect(mapped.tools?.map((t) => t.function.name)).toEqual(["get_time"]);
  });

  it("still maps to required when the named function is not in tools", () => {
    const tools = [tool("get_weather")];
    const mapped = nova().exposeMapRequest(
      req({ tools, tool_choice: { type: "function", function: { name: "missing" } } }),
    );
    expect(mapped.tool_choice).toBe("required");
    expect(mapped.tools).toEqual(tools);
  });

  it.each(["auto", "required", "none"] as const)("passes tool_choice=%s through", (choice) => {
    const tools = [tool("a"), tool("b")];
    const mapped = nova().exposeMapRequest(req({ tools, tool_choice: choice }));
    expect(mapped.tool_choice).toBe(choice);
    expect(mapped.tools).toEqual(tools);
  });

  it("does not mutate the caller's request", () => {
    const original = req({
      tools: [tool("a"), tool("b")],
      tool_choice: { type: "function", function: { name: "a" } },
    });
    nova().exposeMapRequest(original);
    expect(original.model).toBe("nova/nova-2-lite-v1");
    expect(original.tool_choice).toEqual({ type: "function", function: { name: "a" } });
    expect(original.tools).toHaveLength(2);
  });
});

describe("NovaProvider HTML 500 (missing or invalid key)", () => {
  const html500 = () =>
    new Response(NOVA_HTML, {
      status: 500,
      headers: { "content-type": "text/html; charset=UTF-8" },
    });

  it("returns the HTML 500 to the router instead of throwing", async () => {
    mockFetch(html500);
    const response = await nova().complete(req());
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toMatch(/^text\/html/);
    expect(await response.text()).toContain("Login Provider Error");
  });

  it("attributes the response to its key, so a 600s auth cooldown lands on that key", async () => {
    mockFetch(html500);
    const p = nova();
    const response = await p.complete(req());
    p.onRateLimit(response, 600);

    const cooldown = p.getKeysStatus()[0]?.retryAfterMs ?? 0;
    expect(cooldown).toBeGreaterThan(595_000);
    expect(cooldown).toBeLessThanOrEqual(600_000);
    expect(p.isAvailable()).toBe(false);
    expect(p.getCircuitBreakerState()).toBe("closed");
  });
});
