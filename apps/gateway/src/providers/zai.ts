import { FreeLLMError } from "../errors/index.js";
import type { ChatCompletionRequest, ModelObject } from "../types.js";
import { BaseProvider, parseApiKeys } from "./base.js";

/**
 * Z.ai (Zhipu) GLM Flash adapter.
 *
 * Off by default: it needs both ZAI_API_KEY and ZAI_ENABLED=true, because
 * Zhipu is on the US Entity List and operators should opt in on purpose.
 *
 * Quirks handled here:
 *
 * 1. **No `/v1` in the path.** The OpenAI-compatible API lives under
 *    `/api/paas/v4`, so chat goes to
 *    https://api.z.ai/api/paas/v4/chat/completions.
 *
 * 2. **Concurrency 1.** The free tier allows one request in flight. This
 *    provider instance runs one request at a time and queues at most
 *    ZAI_MAX_QUEUE_DEPTH more. A request that finds the queue full is
 *    rejected at once so the router fails over to the next provider. A
 *    queued request gives up when its deadline passes or its abort signal
 *    fires, so it never runs after the caller has gone. The slot is freed
 *    when the response arrives, or for a successful stream when the body
 *    ends or is cancelled.
 *
 * 3. **String error codes.** Z.ai sends `{ error: { code: "1302", ... } }`.
 *    "1302" (rate limit) and "1305" (overloaded) are handled as 429s.
 *    "1113" (insufficient balance, also a 429 upstream) puts the key on a
 *    long cooldown instead of the 60 second default, since balance does
 *    not come back on its own within a minute.
 *
 * 4. **Thinking toggle.** GLM models take a non-standard
 *    `thinking: { type: "enabled" | "disabled" }` field. Thinking is off
 *    unless the caller sets `reasoning_effort` to something other than
 *    "none", which keeps latency down on the default path.
 */

/** Requests allowed to wait for the slot while one is in flight. */
export const ZAI_MAX_QUEUE_DEPTH = 3;

/**
 * Queue-wait budget when the caller passes no deadline. Mirrors
 * ROUTE_TIMEOUT_MS in routing/router.ts (same env var, same default).
 */
const DEFAULT_QUEUE_BUDGET_MS = (() => {
  const parsed = Number.parseInt(process.env.ROUTE_TIMEOUT_MS ?? "30000", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 30_000;
})();

/**
 * Longest a single streaming response may hold the slot. The chat route
 * always reads a stream to the end or cancels it, so this only matters if
 * a consumer drops the body without doing either, which would otherwise
 * wedge the provider until restart.
 */
const STREAM_SLOT_MAX_HOLD_MS = 10 * 60_000;

/** Z.ai error codes that mean "slow down", handled like an HTTP 429. */
const RATE_LIMIT_CODES = new Set(["1302", "1305"]);

/** Z.ai error code for "Insufficient balance or no resource package". */
const INSUFFICIENT_BALANCE_CODE = "1113";

/** Key cooldown after an insufficient-balance error. */
const INSUFFICIENT_BALANCE_COOLDOWN_SECONDS = 3_600;

export type ZaiLocalRejectionReason = "queue_full" | "deadline" | "aborted" | "no_key";

/**
 * Thrown when this provider turns a request away locally, without any
 * upstream failure. The router catches every throw from complete() and
 * fails over to the next provider; in strict mode it rethrows, and the
 * error handler answers 429 provider_rate_limited.
 */
export class ZaiLocalRejectionError extends FreeLLMError {
  readonly reason: ZaiLocalRejectionReason;

  constructor(reason: ZaiLocalRejectionReason, message: string, cause?: unknown) {
    super("provider_rate_limited", message, { provider: "zai" });
    this.name = "ZaiLocalRejectionError";
    this.reason = reason;
    if (cause !== undefined) this.cause = cause;
  }
}

export interface ZaiCompleteOptions {
  /** Epoch ms after which a queued request gives up. Defaults to now + ROUTE_TIMEOUT_MS. */
  deadline?: number;
  /** Aborts a queued request, and the upstream fetch once it is sent. */
  signal?: AbortSignal;
}

type ZaiChatRequest = ChatCompletionRequest & {
  thinking: { type: "enabled" | "disabled" };
};

interface Waiter {
  grant: () => void;
}

export class ZaiProvider extends BaseProvider {
  readonly id = "zai";
  readonly name = "Z.ai (Zhipu)";
  readonly baseUrl = "https://api.z.ai/api/paas/v4";

  /**
   * Free models per docs.z.ai pricing. Z.ai needs a key even to list
   * models, so this is a static allowlist. glm-4.5-flash is skipped: it
   * was retired on bigmodel.cn. glm-4.7-flash has 200K context, tools,
   * JSON output and thinking; glm-4.6v-flash has 128K context and image
   * input.
   */
  readonly models: ModelObject[] = [
    {
      id: "zai/glm-4.7-flash",
      object: "model",
      created: 1700000000,
      owned_by: "z-ai",
      provider: "zai",
    },
    {
      id: "zai/glm-4.6v-flash",
      object: "model",
      created: 1700000000,
      owned_by: "z-ai",
      provider: "zai",
      supportsVision: true,
    },
  ];

  /** True while a request holds the concurrency slot. */
  private slotHeld = false;
  /** Requests waiting for the slot, oldest first. */
  private readonly waiters: Waiter[] = [];
  /**
   * Local rejections thrown from complete() whose matching onError() call
   * has not arrived yet. The router calls onError() exactly once after
   * every throw from complete(); those calls are absorbed here so a full
   * queue or a gone caller never counts as a circuit breaker failure.
   */
  private pendingLocalRejections = 0;
  /** Z.ai error code of each non-OK Response this provider returned. */
  private readonly errorCodes = new WeakMap<Response, string>();

  protected getApiKeys(): string[] {
    return parseApiKeys(process.env.ZAI_API_KEY);
  }

  override isEnabled(): boolean {
    return process.env.ZAI_ENABLED === "true" && super.isEnabled();
  }

  /** Current queue state, for tests and observability. */
  getQueueState(): { inFlight: number; queued: number } {
    return { inFlight: this.slotHeld ? 1 : 0, queued: this.waiters.length };
  }

  override async complete(
    request: ChatCompletionRequest,
    options: ZaiCompleteOptions = {},
  ): Promise<Response> {
    const { signal } = options;
    const deadline = options.deadline ?? Date.now() + DEFAULT_QUEUE_BUDGET_MS;
    const release = await this.acquireSlot(deadline, signal);

    let slotOwnedByStream = false;
    try {
      const picked = this.pickKey();
      if (!picked) {
        throw this.localRejection(
          "no_key",
          `Provider ${this.name} has no available keys (all rate-limited or not configured)`,
        );
      }

      this.stats.totalRequests++;
      this.stats.lastUsedAt = new Date().toISOString();
      this.rateLimiter.recordRequest(picked.trackingId);

      let upstream: Response;
      try {
        upstream = await fetch(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${picked.key}`,
            ...this.extraHeaders(),
          },
          body: JSON.stringify(this.mapRequest(request)),
          signal,
        });
      } catch (err) {
        if (signal?.aborted) {
          throw this.localRejection("aborted", `${this.name} request was aborted`, err);
        }
        throw err;
      }

      let response = await this.normalizeErrorResponse(upstream);
      if (request.stream === true && response.ok && response.body) {
        response = this.holdSlotUntilStreamEnds(response, release);
        slotOwnedByStream = true;
      }
      this.attachResponseToKey(response, picked.trackingId);
      return response;
    } finally {
      if (!slotOwnedByStream) release();
    }
  }

  /** Strip the "zai/" prefix and translate reasoning_effort into `thinking`. */
  protected override mapRequest(request: ChatCompletionRequest): ZaiChatRequest {
    const { reasoning_effort, ...rest } = super.mapRequest(request);
    const thinking = reasoning_effort !== undefined && reasoning_effort !== "none";
    return { ...rest, thinking: { type: thinking ? "enabled" : "disabled" } };
  }

  override onRateLimit(response: Response, retryAfterSeconds?: number): void {
    if (this.errorCodes.get(response) === INSUFFICIENT_BALANCE_CODE) {
      super.onRateLimit(
        response,
        Math.max(retryAfterSeconds ?? 0, INSUFFICIENT_BALANCE_COOLDOWN_SECONDS),
      );
      return;
    }
    super.onRateLimit(response, retryAfterSeconds);
  }

  override onError(): void {
    if (this.pendingLocalRejections > 0) {
      this.pendingLocalRejections--;
      this.stats.rateLimitedRequests++;
      return;
    }
    super.onError();
  }

  /** Build a local rejection and record it so its onError() is absorbed. */
  private localRejection(
    reason: ZaiLocalRejectionReason,
    message: string,
    cause?: unknown,
  ): ZaiLocalRejectionError {
    this.pendingLocalRejections++;
    return new ZaiLocalRejectionError(reason, message, cause);
  }

  /**
   * Resolve with a release function once this request holds the slot.
   * Rejects at once when the caller already aborted, the queue is full,
   * or the deadline has passed; rejects later if the deadline passes or
   * the signal fires while waiting.
   */
  private acquireSlot(deadline: number, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      return Promise.reject(
        this.localRejection(
          "aborted",
          `${this.name} request was aborted before it was sent`,
          signal.reason,
        ),
      );
    }
    if (!this.slotHeld) {
      this.slotHeld = true;
      return Promise.resolve(this.createRelease());
    }
    if (this.waiters.length >= ZAI_MAX_QUEUE_DEPTH) {
      return Promise.reject(
        this.localRejection(
          "queue_full",
          `${this.name} allows one request at a time and ${ZAI_MAX_QUEUE_DEPTH} are already queued`,
        ),
      );
    }
    const budgetMs = deadline - Date.now();
    if (!(budgetMs > 0)) {
      return Promise.reject(
        this.localRejection("deadline", `${this.name} is busy and the routing deadline has passed`),
      );
    }

    return new Promise((resolve, reject) => {
      // cleanup() is declared last but only runs later, from the timer, the
      // abort listener, or a release handing over the slot.
      const waiter: Waiter = {
        grant: () => {
          cleanup();
          resolve(this.createRelease());
        },
      };
      const leaveQueue = (err: ZaiLocalRejectionError) => {
        const index = this.waiters.indexOf(waiter);
        if (index !== -1) this.waiters.splice(index, 1);
        cleanup();
        reject(err);
      };
      const onAbort = () =>
        leaveQueue(
          this.localRejection(
            "aborted",
            `${this.name} request was aborted while queued`,
            signal?.reason,
          ),
        );
      const timer = setTimeout(
        () =>
          leaveQueue(
            this.localRejection(
              "deadline",
              `${this.name} queue wait ran past the routing deadline`,
            ),
          ),
        budgetMs,
      );
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };

      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }

  /**
   * A release function for the slot. Idempotent. Hands the slot straight
   * to the oldest waiter, so a newcomer can never jump the queue.
   */
  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) next.grant();
      else this.slotHeld = false;
    };
  }

  /**
   * Re-wrap a successful streaming response so the slot is released when
   * the body ends, errors, or is cancelled, rather than when the headers
   * arrive.
   */
  private holdSlotUntilStreamEnds(response: Response, release: () => void): Response {
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const guard = setTimeout(release, STREAM_SLOT_MAX_HOLD_MS);
    const finish = () => {
      clearTimeout(guard);
      release();
    };

    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            finish();
            controller.close();
            return;
          }
          controller.enqueue(value);
        } catch (err) {
          finish();
          controller.error(err);
        }
      },
      async cancel(reason) {
        finish();
        await reader.cancel(reason);
      },
    });

    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }

  /**
   * Record the Z.ai error code of a non-OK response, and make sure the
   * rate-limit and balance codes reach the router as a 429 even if Z.ai
   * ever sends them under another status.
   */
  private async normalizeErrorResponse(response: Response): Promise<Response> {
    if (response.ok) return response;
    const code = await readZaiErrorCode(response);
    if (code === undefined) return response;

    let result = response;
    const actsLike429 = RATE_LIMIT_CODES.has(code) || code === INSUFFICIENT_BALANCE_CODE;
    if (actsLike429 && response.status !== 429) {
      result = new Response(response.body, {
        status: 429,
        statusText: "Too Many Requests",
        headers: response.headers,
      });
    }
    this.errorCodes.set(result, code);
    return result;
  }
}

/** The `error.code` of a Z.ai error body as a string. Reads a clone. */
export async function readZaiErrorCode(response: Response): Promise<string | undefined> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await response.clone().text());
  } catch {
    return undefined;
  }
  const code = (parsed as { error?: { code?: unknown } } | null)?.error?.code;
  if (typeof code === "string") return code;
  if (typeof code === "number") return String(code);
  return undefined;
}
