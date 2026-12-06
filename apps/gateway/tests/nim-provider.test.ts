/**
 * Unit tests for the NIM provider's mapRequest override.
 *
 * These do not hit the real NIM API. They call the protected
 * mapRequest method directly (via a tiny subclass that exposes it) and
 * assert the output shape. The key behavior under test: NIM takes JSON
 * Schema structured output as a top-level guided_json field, so the
 * adapter must rewrite response_format.type === "json_schema" into it
 * and remove response_format. The older nvext.guided_json shape is
 * rejected by current hosted models and must not be sent.
 */
import { describe, expect, it } from "vitest";
import { NimProvider } from "../src/providers/nim.js";
import type { ChatCompletionRequest } from "../src/types.js";

// Subclass that lets the test call the protected mapRequest directly.
class ExposedNimProvider extends NimProvider {
  public exposeMapRequest(request: ChatCompletionRequest): ChatCompletionRequest {
    return this.mapRequest(request);
  }
}

function nim() {
  return new ExposedNimProvider();
}

function baseRequest(overrides: Partial<ChatCompletionRequest> = {}): ChatCompletionRequest {
  return {
    model: "nim/nvidia/nemotron-3.5-lightning-30b-a3b",
    messages: [{ role: "user", content: "hi" }],
    ...overrides,
  };
}

const sampleSchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    age: { type: "number" },
  },
  required: ["name", "age"],
};

describe("NimProvider.mapRequest json_schema translation", () => {
  it("translates json_schema into top-level guided_json and removes response_format", () => {
    const mapped = nim().exposeMapRequest(
      baseRequest({
        response_format: {
          type: "json_schema",
          json_schema: { name: "person", schema: sampleSchema },
        },
      }),
    );
    expect((mapped as Record<string, unknown>).guided_json).toEqual(sampleSchema);
    expect((mapped as Record<string, unknown>).nvext).toBeUndefined();
    expect(mapped.response_format).toBeUndefined();
  });

  it("preserves the schema content exactly (deep equal)", () => {
    const complexSchema = {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "integer" },
              tags: { type: "array", items: { type: "string" } },
            },
            required: ["id"],
          },
        },
      },
      required: ["items"],
    };
    const mapped = nim().exposeMapRequest(
      baseRequest({
        response_format: {
          type: "json_schema",
          json_schema: { name: "complex", schema: complexSchema },
        },
      }),
    );
    expect((mapped as Record<string, unknown>).guided_json).toEqual(complexSchema);
  });

  it("passes through json_object response_format untouched", () => {
    const mapped = nim().exposeMapRequest(
      baseRequest({
        response_format: { type: "json_object" },
      }),
    );
    expect(mapped.response_format).toEqual({ type: "json_object" });
    expect((mapped as Record<string, unknown>).nvext).toBeUndefined();
  });

  it("passes through requests without response_format untouched", () => {
    const mapped = nim().exposeMapRequest(baseRequest());
    expect(mapped.response_format).toBeUndefined();
    expect((mapped as Record<string, unknown>).nvext).toBeUndefined();
  });
});

describe("NimProvider.mapRequest base behavior preserved", () => {
  it("still strips the 'nim/' prefix from the model name", () => {
    const mapped = nim().exposeMapRequest(
      baseRequest({ model: "nim/nvidia/nemotron-3.5-lightning-30b-a3b" }),
    );
    expect(mapped.model).toBe("nvidia/nemotron-3.5-lightning-30b-a3b");
  });

  it("preserves messages, temperature, and other untouched fields", () => {
    const mapped = nim().exposeMapRequest(
      baseRequest({
        temperature: 0.7,
        top_p: 0.9,
        messages: [{ role: "user", content: "test" }],
      }),
    );
    expect(mapped.temperature).toBe(0.7);
    expect(mapped.top_p).toBe(0.9);
    expect(mapped.messages).toEqual([{ role: "user", content: "test" }]);
  });
});

describe("NimProvider catalog", () => {
  it("lists the 4 existing models plus the 3 December 2026 additions", () => {
    const ids = new NimProvider().models.map((m) => m.id);
    expect(ids).toEqual([
      "nim/nvidia/nemotron-3.5-lightning-30b-a3b",
      "nim/nvidia/nemotron-3-ultra-550b-a55b",
      "nim/moonshotai/kimi-k3.1-pro",
      "nim/z-ai/glm-5.3-flash",
      "nim/minimaxai/minimax-m3.1-flash",
      "nim/mistralai/mistral-large-4-1t-a52b",
      "nim/nvidia/nemotron-3.5-super-vl-120b-a12b",
    ]);
  });

  it("flags vision only on MiniMax M3.1 Flash and Nemotron 3.5 Super VL", () => {
    const vision = new NimProvider().models
      .filter((m) => m.supportsVision === true)
      .map((m) => m.id);
    expect(vision).toEqual([
      "nim/minimaxai/minimax-m3.1-flash",
      "nim/nvidia/nemotron-3.5-super-vl-120b-a12b",
    ]);
  });

  it("translates json_schema into guided_json for every new model id", () => {
    for (const id of [
      "nim/minimaxai/minimax-m3.1-flash",
      "nim/mistralai/mistral-large-4-1t-a52b",
      "nim/nvidia/nemotron-3.5-super-vl-120b-a12b",
    ]) {
      const mapped = nim().exposeMapRequest(
        baseRequest({
          model: id,
          response_format: {
            type: "json_schema",
            json_schema: { name: "person", schema: sampleSchema },
          },
        }),
      );
      expect(mapped.model).toBe(id.slice("nim/".length));
      expect((mapped as unknown as Record<string, unknown>).guided_json).toEqual(sampleSchema);
      expect(mapped.response_format).toBeUndefined();
    }
  });
});
