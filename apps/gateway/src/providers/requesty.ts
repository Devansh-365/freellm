import type { ModelObject } from "../types.js";
import { BaseProvider, parseApiKeys } from "./base.js";

/**
 * Requesty router adapter, the last-resort fallback. Enabled when
 * REQUESTY_API_KEY is set.
 *
 * Requesty has no free flag and no `:free` suffix. A model is free when
 * `input_price === 0 && output_price === 0` (numbers) in
 * router.requesty.ai/v1/models. On 2026-12-06 exactly four models matched,
 * and those are the static list below. The free entries look like NVIDIA
 * trial-tier models ("NVIDIA API Trial Terms of Service apply").
 *
 * Requesty's 401 body is `{ error: { origin, message } }` with no `code`.
 * That needs no handling here: 401 is provider-scoped by status alone.
 */
export class RequestyProvider extends BaseProvider {
  readonly id = "requesty";
  readonly name = "Requesty";
  readonly baseUrl = "https://router.requesty.ai/v1";
  override readonly supportsStreamUsage = true;

  /**
   * Context windows from the catalog: 1M for the Lightning and Ultra
   * models, 128K for Nano Omni, 256K for Gemma 4 31B. All four support
   * tool calling. None is marked vision-capable here: the three Nemotron
   * entries report `supports_vision: false`, and Gemma's vision support on
   * Requesty is unverified.
   */
  readonly models: ModelObject[] = [
    {
      id: "requesty/nvidia/nemotron-3.5-lightning-30b-a3b",
      object: "model",
      created: 1700000000,
      owned_by: "nvidia",
      provider: "requesty",
    },
    {
      id: "requesty/nvidia/nemotron-3-ultra-550b-a55b",
      object: "model",
      created: 1700000000,
      owned_by: "nvidia",
      provider: "requesty",
    },
    {
      id: "requesty/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
      object: "model",
      created: 1700000000,
      owned_by: "nvidia",
      provider: "requesty",
    },
    {
      id: "requesty/google/gemma-4-31b-it",
      object: "model",
      created: 1700000000,
      owned_by: "google",
      provider: "requesty",
    },
  ];

  protected getApiKeys(): string[] {
    return parseApiKeys(process.env.REQUESTY_API_KEY);
  }
}
