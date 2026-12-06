/**
 * Unit tests for the Ollama provider's key handling and complete() override.
 *
 * These never reach a real Ollama server: the global fetch is stubbed and
 * the test reads back the URL and headers it was called with. The key
 * behavior under test: a local Ollama runs without auth, so no
 * Authorization header is sent unless OLLAMA_API_KEY is set (for hosts
 * such as Ollama Cloud), and OLLAMA_BASE_URL alone decides whether the
 * provider is enabled.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OllamaProvider } from "../src/providers/ollama.js";
import type { ChatCompletionRequest } from "../src/types.js";

class ExposedOllamaProvider extends OllamaProvider {
  public exposeGetApiKeys(): string[] {
    return this.getApiKeys();
  }
}

const ENV_VARS = ["OLLAMA_BASE_URL", "OLLAMA_API_KEY", "OLLAMA_MODELS"] as const;
const saved: Partial<Record<(typeof ENV_VARS)[number], string | undefined>> = {};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  for (const name of ENV_VARS) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
  fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify({ id: "x", choices: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of ENV_VARS) {
    const value = saved[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function request(): ChatCompletionRequest {
  return { model: "ollama/gemma4:e4b", messages: [{ role: "user", content: "hi" }] };
}

/** URL and headers of the nth fetch call. */
function fetchCall(n = 0): { url: string; headers: Record<string, string> } {
  const call = fetchMock.mock.calls[n] as [string, RequestInit] | undefined;
  if (!call) throw new Error(`fetch was not called ${n + 1} time(s)`);
  return { url: call[0], headers: call[1].headers as Record<string, string> };
}

describe("OllamaProvider.getApiKeys", () => {
  it("returns empty when OLLAMA_BASE_URL is unset", () => {
    expect(new ExposedOllamaProvider().exposeGetApiKeys()).toEqual([]);
    expect(new OllamaProvider().isEnabled()).toBe(false);
  });

  it("does not enable the provider from OLLAMA_API_KEY alone", () => {
    process.env.OLLAMA_API_KEY = "ok-test";
    expect(new ExposedOllamaProvider().exposeGetApiKeys()).toEqual([]);
    expect(new OllamaProvider().isEnabled()).toBe(false);
  });

  it("returns the keyless sentinel when only OLLAMA_BASE_URL is set", () => {
    process.env.OLLAMA_BASE_URL = "http://localhost:11434";
    expect(new ExposedOllamaProvider().exposeGetApiKeys()).toEqual(["ollama"]);
    expect(new OllamaProvider().isEnabled()).toBe(true);
  });

  it("treats an empty OLLAMA_API_KEY as unset", () => {
    process.env.OLLAMA_BASE_URL = "http://localhost:11434";
    process.env.OLLAMA_API_KEY = "";
    expect(new ExposedOllamaProvider().exposeGetApiKeys()).toEqual(["ollama"]);
  });

  it("returns the configured keys instead of the sentinel when OLLAMA_API_KEY is set", () => {
    process.env.OLLAMA_BASE_URL = "https://ollama.com";
    process.env.OLLAMA_API_KEY = "ok-a, ok-b";
    expect(new ExposedOllamaProvider().exposeGetApiKeys()).toEqual(["ok-a", "ok-b"]);
  });
});

describe("OllamaProvider.complete", () => {
  it("sends no Authorization header when OLLAMA_API_KEY is unset", async () => {
    process.env.OLLAMA_BASE_URL = "http://localhost:11434";
    await new OllamaProvider().complete(request());

    const { url, headers } = fetchCall();
    expect(url).toBe("http://localhost:11434/v1/chat/completions");
    expect(headers).toEqual({ "Content-Type": "application/json" });
  });

  it("sends Authorization: Bearer <key> when OLLAMA_API_KEY is set", async () => {
    process.env.OLLAMA_BASE_URL = "https://ollama.com";
    process.env.OLLAMA_API_KEY = "ok-test";
    await new OllamaProvider().complete(request());

    const { url, headers } = fetchCall();
    expect(url).toBe("https://ollama.com/v1/chat/completions");
    expect(headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer ok-test",
    });
  });

  it("rotates across comma-separated OLLAMA_API_KEY values", async () => {
    process.env.OLLAMA_BASE_URL = "https://ollama.com";
    process.env.OLLAMA_API_KEY = "ok-a,ok-b";
    const provider = new OllamaProvider();
    await provider.complete(request());
    await provider.complete(request());

    expect(fetchCall(0).headers.Authorization).toBe("Bearer ok-a");
    expect(fetchCall(1).headers.Authorization).toBe("Bearer ok-b");
  });

  it("strips the 'ollama/' prefix from the model in the request body", async () => {
    process.env.OLLAMA_BASE_URL = "http://localhost:11434";
    await new OllamaProvider().complete(request());

    const call = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(call[1].body as string).model).toBe("gemma4:e4b");
  });

  it("throws without calling fetch when OLLAMA_BASE_URL is unset", async () => {
    process.env.OLLAMA_API_KEY = "ok-test";
    await expect(new OllamaProvider().complete(request())).rejects.toThrow("not configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
