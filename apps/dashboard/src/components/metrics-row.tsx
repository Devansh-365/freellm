import type { GatewayStatus, ProviderStatus } from "@/api/schemas";
import { cn } from "@/lib/utils";

export function formatCompact(n: number): string {
  if (n < 1000) return n.toLocaleString();
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}K`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  return `${(n / 1_000_000_000).toFixed(2)}B`;
}

/** Colour of a provider's square light. Shared with the provider list. */
export function providerLight(p: Pick<ProviderStatus, "enabled" | "circuitBreakerState">) {
  if (!p.enabled) return "border border-muted-foreground/45 bg-transparent";
  if (p.circuitBreakerState === "open") return "bg-destructive";
  if (p.circuitBreakerState === "half_open") return "bg-warn";
  return "bg-ok";
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <dt className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
      {children}
    </dt>
  );
}

function Sub({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("mt-2 font-mono text-[11px] text-muted-foreground", className)}>{children}</p>
  );
}

/**
 * The page's lead: request volume with its success split, a rack of
 * provider lights, then cache and token totals as supporting figures.
 */
export function MetricsRow({ status }: { status: GatewayStatus }) {
  const total = status.totalRequests;
  const ok = status.successRequests;
  const failed = status.failedRequests;
  const okPct = total > 0 ? (ok / total) * 100 : 0;
  const failPct = total > 0 ? (failed / total) * 100 : 0;

  const providers = status.providers;
  const ready = providers.filter((p) => p.enabled && p.circuitBreakerState !== "open");
  const noKey = providers.filter((p) => !p.enabled).length;
  const failing = providers.filter((p) => p.enabled && p.circuitBreakerState === "open").length;

  // Read as a gauge: healthy lights first, then testing, failing, no key.
  const rank = (p: ProviderStatus) =>
    !p.enabled
      ? 3
      : p.circuitBreakerState === "open"
        ? 2
        : p.circuitBreakerState === "half_open"
          ? 1
          : 0;
  const rack = [...providers].sort((a, b) => rank(a) - rank(b));

  const cache = status.cache;
  const usage = status.usage;

  return (
    <dl className="grid grid-cols-2 border-t border-l border-border bg-card lg:grid-cols-[1.5fr_1.25fr_1fr_1fr]">
      {/* Lead: requests */}
      <div className="col-span-2 border-r border-b border-border p-5 lg:col-span-1">
        <Label>Requests</Label>
        <dd>
          <div className="mt-3 flex items-baseline gap-3">
            <span className="font-pixel text-[3.25rem] leading-none">{total.toLocaleString()}</span>
            <span className="font-mono text-[11px] text-muted-foreground">since start</span>
          </div>
          <div
            className="mt-4 flex h-2 w-full bg-muted"
            role="img"
            aria-label={`${ok} succeeded, ${failed} failed`}
          >
            <span className="h-full bg-ok" style={{ width: `${okPct}%` }} />
            <span className="h-full bg-destructive" style={{ width: `${failPct}%` }} />
          </div>
          <Sub className="flex flex-wrap gap-x-3">
            <span>
              <span className="text-foreground">{ok.toLocaleString()}</span> ok
            </span>
            <span>
              <span className={failed > 0 ? "text-destructive" : "text-foreground"}>
                {failed.toLocaleString()}
              </span>{" "}
              failed
            </span>
            <span>{total > 0 ? `${okPct.toFixed(1)}% success` : "No traffic yet"}</span>
          </Sub>
        </dd>
      </div>

      {/* Provider rack */}
      <div className="col-span-2 border-r border-b border-border p-5 lg:col-span-1">
        <Label>Providers ready</Label>
        <dd>
          <div className="mt-3 flex items-baseline gap-1">
            <span className="font-pixel text-[2.25rem] leading-none">{ready.length}</span>
            <span className="font-pixel text-[1.25rem] leading-none text-muted-foreground">
              /{providers.length}
            </span>
          </div>
          <ul className="mt-4 flex flex-wrap gap-1" aria-label="Provider status">
            {rack.map((p) => (
              <li
                key={p.id}
                title={`${p.name}: ${!p.enabled ? "no key" : p.circuitBreakerState === "closed" ? "healthy" : p.circuitBreakerState === "open" ? "failing" : "testing"}`}
                className={cn("h-3 w-3", providerLight(p))}
              >
                <span className="sr-only">{p.name}</span>
              </li>
            ))}
          </ul>
          <Sub>
            {failing > 0 && <span className="text-destructive">{failing} failing · </span>}
            {noKey > 0 ? `${noKey} without a key` : "All providers have keys"}
          </Sub>
        </dd>
      </div>

      {/* Cache */}
      <div className="border-r border-b border-border p-5">
        <Label>Cache hits</Label>
        <dd>
          <span className="mt-3 block font-pixel text-[2.25rem] leading-none">
            {formatCompact(cache?.hits ?? 0)}
          </span>
          <Sub>
            {!cache?.enabled
              ? "Cache off"
              : (cache.hits ?? 0) > 0
                ? `${(cache.hitRate * 100).toFixed(0)}% hit rate`
                : "No hits yet"}
          </Sub>
        </dd>
      </div>

      {/* Tokens */}
      <div className="border-r border-b border-border p-5">
        <Label>Tokens · 24h</Label>
        <dd>
          <span className="mt-3 block font-pixel text-[2.25rem] leading-none">
            {formatCompact(usage?.totalTokens ?? 0)}
          </span>
          <Sub>
            in {formatCompact(usage?.promptTokens ?? 0)} · out{" "}
            {formatCompact(usage?.completionTokens ?? 0)}
          </Sub>
        </dd>
      </div>
    </dl>
  );
}
