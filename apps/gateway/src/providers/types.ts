import type {
  ChatCompletionRequest,
  CircuitBreakerState,
  KeyStatus,
  ModelObject,
  ProviderStats,
} from "../types.js";

export interface CompleteOptions {
  deadline?: number;
  signal?: AbortSignal;
}

export interface ProviderAdapter {
  readonly id: string;
  readonly name: string;
  readonly models: ModelObject[];
  readonly supportsStreamUsage: boolean;
  /** Whether this provider accepts the `tools` / `tool_choice` fields.
   *  Providers that don't support tool calling return 400 when tools are present. */
  readonly supportsTools: boolean;
  /**
   * Opt-in for providers that answer a missing or invalid key with an HTML
   * 500 page instead of a 401 (Amazon Nova). When true, the router treats a
   * 500 with a `text/html` content type as a key auth failure: it puts the
   * key on a long cooldown and fails over without counting a circuit
   * breaker failure. Leave unset everywhere else, so an HTML 500 from a CDN
   * error page still counts as an ordinary server error.
   */
  readonly htmlServerErrorIsAuthFailure?: boolean;

  isEnabled(): boolean;
  getStats(): ProviderStats;
  getCircuitBreakerState(): CircuitBreakerState;
  isAvailable(): boolean;
  getKeysStatus(): KeyStatus[];

  /**
   * `options.deadline` is the router's absolute deadline (ms since epoch).
   * Providers that queue requests locally, such as Z.ai, give up when it
   * passes. Other providers ignore it.
   */
  complete(request: ChatCompletionRequest, options?: CompleteOptions): Promise<Response>;
  onSuccess(response: Response): void;
  onRateLimit(response: Response, retryAfterSeconds?: number): void;
  onError(): void;
  resetCircuitBreaker(): void;
}
