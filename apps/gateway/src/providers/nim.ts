import { translateRequestForProvider } from "../features/json-mode.js";
import type { ChatCompletionRequest, ModelObject } from "../types.js";
import { BaseProvider, parseApiKeys } from "./base.js";

/**
 * NVIDIA NIM OpenAI-compatibility adapter.
 *
 * NIM's hosted endpoint takes JSON Schema structured output as a
 * top-level `guided_json` field. The older `nvext: { guided_json }`
 * shape is rejected with 400 "unknown field `guided_json`" by the
 * current Nemotron 3.x models (reported in NVIDIA/auto-ontology#440,
 * November 2026), and NVIDIA's own client moved to the top-level field.
 *
 * This adapter translates:
 *   response_format.type === "json_schema"
 *     -> guided_json: <schema>  (response_format removed)
 *
 * `response_format.type === "json_object"` is left as-is because NIM
 * accepts it natively (though enforcement is weak).
 *
 * Everything else flows through the base mapRequest untouched.
 */
export class NimProvider extends BaseProvider {
  readonly id = "nim";
  readonly name = "NVIDIA NIM";
  override readonly supportsStreamUsage = true;

  get baseUrl(): string {
    return process.env.NIM_BASE_URL ?? "https://integrate.api.nvidia.com/v1";
  }

  // NVIDIA retired every Llama, DeepSeek and Mixtral model on the hosted
  // API during 2026 (410 Gone with EOL dates, or 404). These IDs were
  // live on 2026-12-06 per integrate.api.nvidia.com/v1/models. Hosted
  // models tend to last 3-6 months, so re-check this list each release.
  // The /v1/models payload has no capability fields, so supportsVision
  // comes from each model's upstream page on build.nvidia.com.
  readonly models: ModelObject[] = [
    {
      id: "nim/nvidia/nemotron-3.5-lightning-30b-a3b",
      object: "model",
      created: 1700000000,
      owned_by: "nvidia",
      provider: "nim",
    },
    {
      id: "nim/nvidia/nemotron-3-ultra-550b-a55b",
      object: "model",
      created: 1700000000,
      owned_by: "nvidia",
      provider: "nim",
    },
    {
      id: "nim/moonshotai/kimi-k3.1-pro",
      object: "model",
      created: 1700000000,
      owned_by: "moonshotai",
      provider: "nim",
    },
    {
      id: "nim/z-ai/glm-5.3-flash",
      object: "model",
      created: 1700000000,
      owned_by: "z-ai",
      provider: "nim",
    },
    {
      // Image input per its build.nvidia.com page. The MiniMax licence
      // allows research and development use only.
      id: "nim/minimaxai/minimax-m3.1-flash",
      object: "model",
      created: 1700000000,
      owned_by: "minimaxai",
      provider: "nim",
      supportsVision: true,
    },
    {
      id: "nim/mistralai/mistral-large-4-1t-a52b",
      object: "model",
      created: 1700000000,
      owned_by: "mistralai",
      provider: "nim",
    },
    {
      id: "nim/nvidia/nemotron-3.5-super-vl-120b-a12b",
      object: "model",
      created: 1700000000,
      owned_by: "nvidia",
      provider: "nim",
      supportsVision: true,
    },
  ];

  protected getApiKeys(): string[] {
    return parseApiKeys(process.env.NVIDIA_NIM_API_KEY);
  }

  /**
   * Translate `response_format: { type: "json_schema" }` into NIM's
   * top-level `guided_json` field. See the class comment for why.
   */
  protected override mapRequest(request: ChatCompletionRequest): ChatCompletionRequest {
    const mapped = super.mapRequest(request);
    return translateRequestForProvider(mapped, "nim");
  }
}
