import type { ChatCompletionRequest, ModelObject } from "../types.js";
import { BaseProvider, parseApiKeys } from "./base.js";

/**
 * Amazon Nova API adapter (the free developer API at nova.amazon.com/dev,
 * separate from Bedrock). Opt-in: enabled only when NOVA_API_KEY is set.
 * AWS describes it as an environment for experimentation, not production.
 *
 * Quirks handled here or flagged for the router:
 *
 * 1. **Missing or invalid key returns an HTML 500**, not a 401. CloudFront
 *    serves a "Login Provider Error" page with `content-type: text/html`.
 *    `htmlServerErrorIsAuthFailure` tells the router to treat that as a
 *    key auth failure (long key cooldown, no circuit breaker failure).
 *
 * 2. **Named tool_choice is not supported.** Nova accepts only "auto",
 *    "required" and "none". A named function choice becomes "required",
 *    with `tools` narrowed to that function so the model still has to
 *    call it.
 */
export class NovaProvider extends BaseProvider {
  readonly id = "nova";
  readonly name = "Amazon Nova";
  readonly baseUrl = "https://api.nova.amazon.com/v1";
  override readonly htmlServerErrorIsAuthFailure = true;

  /**
   * Nova 2 only: Nova 1 has lower free limits and Premier is end of life.
   * Both models have 1M context, 64K max output, tool calls, reasoning,
   * structured output, and image input. Only vision has a ModelObject
   * flag. Nova needs a key even to list models, so the list is static.
   */
  readonly models: ModelObject[] = [
    {
      id: "nova/nova-2-pro-v1",
      object: "model",
      created: 1700000000,
      owned_by: "amazon",
      provider: "nova",
      supportsVision: true,
    },
    {
      id: "nova/nova-2-lite-v1",
      object: "model",
      created: 1700000000,
      owned_by: "amazon",
      provider: "nova",
      supportsVision: true,
    },
  ];

  protected getApiKeys(): string[] {
    return parseApiKeys(process.env.NOVA_API_KEY);
  }

  protected override mapRequest(request: ChatCompletionRequest): ChatCompletionRequest {
    const mapped = super.mapRequest(request);
    const choice = mapped.tool_choice;
    if (choice && typeof choice === "object") {
      const named = mapped.tools?.filter((t) => t.function.name === choice.function.name);
      mapped.tool_choice = "required";
      if (named && named.length > 0) mapped.tools = named;
    }
    return mapped;
  }
}
