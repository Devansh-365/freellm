import type { ProviderStatus } from "@/api/schemas";
import { formatCompact, providerLight } from "@/components/metrics-row";
import { ProviderTile } from "@/components/provider-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AlertTriangle, RefreshCw, ShieldCheck } from "lucide-react";

const PRIVACY: Record<string, { label: string; className: string; title: string }> = {
  "no-training": {
    label: "No-train",
    className: "border-ok/30 text-ok",
    title: "Prompts are not used for training",
  },
  local: { label: "Local", className: "border-ok/30 text-ok", title: "Runs on your machine" },
  configurable: {
    label: "Config",
    className: "border-border text-muted-foreground",
    title: "Training can be switched off in the provider's settings",
  },
  "free-tier-trains": {
    label: "Trains",
    className: "border-warn/35 text-warn",
    title: "The free tier may use prompts for training",
  },
};

const STATE: Record<string, { label: string; className: string }> = {
  closed: { label: "Healthy", className: "border-ok/30 text-ok" },
  open: { label: "Failing", className: "border-destructive/40 text-destructive" },
  half_open: { label: "Testing", className: "border-warn/35 text-warn" },
};

function PrivacyTag({ provider }: { provider: ProviderStatus }) {
  if (!provider.privacy) return null;
  const p = PRIVACY[provider.privacy.policy];
  if (!p) return null;
  return (
    <a
      href={provider.privacy.sourceUrl}
      target="_blank"
      rel="noopener noreferrer"
      title={`${p.title}. Verified ${provider.privacy.lastVerified}.`}
      className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <Badge variant="outline" className={cn("hover:border-current", p.className)}>
        <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
        {p.label}
      </Badge>
    </a>
  );
}

/** "4s ago", "12m ago": shorter than a clock time and easier to judge. */
function timeAgo(iso: string) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

/* Column template shared by the header and every live row. */
const COLS = "md:grid-cols-[minmax(0,1fr)_5.5rem_6rem_3.75rem_3.75rem_4.5rem_4.75rem]";

function LiveRow({
  provider,
  onReset,
  resetPending,
}: {
  provider: ProviderStatus;
  onReset: (id: string) => void;
  resetPending: boolean;
}) {
  const state = STATE[provider.circuitBreakerState] ?? STATE.closed;
  const canReset = provider.circuitBreakerState !== "closed";
  const tokens = provider.usage?.totalTokens ?? 0;

  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 transition-colors duration-150 last:border-b-0 hover:bg-accent/40",
        COLS,
      )}
    >
      {/* Name, id, keys, last used, last error */}
      <div className="flex min-w-0 items-center gap-3">
        <ProviderTile id={provider.id} light={providerLight(provider)} />
        <div className="min-w-0">
          <span className="block truncate text-sm font-semibold">{provider.name}</span>
          <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
            {provider.id}
            {provider.keyCount > 1 && ` · ${provider.keysAvailable}/${provider.keyCount} keys`}
            {" · "}
            {provider.lastUsedAt ? (
              <time
                dateTime={provider.lastUsedAt}
                title={new Date(provider.lastUsedAt).toLocaleString()}
              >
                {timeAgo(provider.lastUsedAt)}
              </time>
            ) : (
              "not used yet"
            )}
          </p>
          {provider.lastError && (
            <p
              className="mt-1 flex items-center gap-1.5 truncate text-[11px] text-destructive"
              title={provider.lastError}
            >
              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{provider.lastError}</span>
            </p>
          )}
        </div>
      </div>

      {/* Phone: tags sit at the right of the name; md+: their own columns */}
      <div className="flex justify-end md:justify-start">
        <Badge variant="outline" className={state.className}>
          {state.label}
        </Badge>
      </div>
      <div className="col-span-2 flex items-center gap-3 pl-12 md:col-span-1 md:pl-0">
        <PrivacyTag provider={provider} />
        {/* Phone-only inline stats */}
        <span className="font-mono text-[11px] text-muted-foreground md:hidden">
          {provider.successRequests} ok · {provider.failedRequests} failed · {formatCompact(tokens)}{" "}
          tokens
        </span>
      </div>

      <span className="hidden text-right font-mono text-[13px] md:block">
        {provider.successRequests.toLocaleString()}
      </span>
      <span
        className={cn(
          "hidden text-right font-mono text-[13px] md:block",
          provider.failedRequests > 0 ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {provider.failedRequests.toLocaleString()}
      </span>
      <span
        className={cn(
          "hidden text-right font-mono text-[13px] md:block",
          tokens === 0 && "text-muted-foreground",
        )}
      >
        {formatCompact(tokens)}
      </span>

      <div
        className={cn("col-span-2 justify-end md:col-span-1", canReset ? "flex" : "hidden md:flex")}
      >
        {canReset && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onReset(provider.id)}
            disabled={resetPending}
            aria-label={`Reset circuit breaker for ${provider.name}`}
            className="h-7 border-warn/35 px-2 text-warn hover:border-warn/60 hover:bg-warn/10 hover:text-warn"
          >
            <RefreshCw className={cn("h-3 w-3", resetPending && "animate-spin")} />
            Reset
          </Button>
        )}
      </div>
    </li>
  );
}

function IdleRow({ provider }: { provider: ProviderStatus }) {
  return (
    <li className="flex items-center gap-3 border-b border-border px-4 py-2.5 last:border-b-0">
      <ProviderTile id={provider.id} size="sm" className="text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {provider.name}
        <span className="ml-2 font-mono text-[11px] text-muted-foreground/75">{provider.id}</span>
      </span>
      <PrivacyTag provider={provider} />
    </li>
  );
}

/**
 * Providers as dense rows: the live ones first with their numbers in
 * aligned columns, then the ones without an API key in a quiet group.
 */
export function ProviderList({
  providers,
  onReset,
  resetPending,
}: {
  providers: ProviderStatus[];
  onReset: (id: string) => void;
  resetPending: boolean;
}) {
  const live = providers.filter((p) => p.enabled);
  const idle = providers.filter((p) => !p.enabled);

  return (
    <div className="border border-border bg-card">
      <div
        className={cn(
          "hidden border-b border-border bg-muted/60 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground md:grid md:gap-x-4",
          COLS,
        )}
        aria-hidden="true"
      >
        <span>Provider</span>
        <span>Status</span>
        <span>Training</span>
        <span className="text-right">OK</span>
        <span className="text-right">Failed</span>
        <span className="text-right">Tokens</span>
        <span />
      </div>

      {live.length > 0 ? (
        <ul>
          {live.map((p) => (
            <LiveRow key={p.id} provider={p} onReset={onReset} resetPending={resetPending} />
          ))}
        </ul>
      ) : (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">
          No provider has an API key yet. Add one to your environment and restart the gateway.
        </p>
      )}

      {idle.length > 0 && (
        <details className="group border-t border-border" open={live.length === 0}>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 bg-muted/40 px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <span>No API key · {idle.length}</span>
            <span className="normal-case tracking-normal">
              <span className="group-open:hidden">Show</span>
              <span className="hidden group-open:inline">Hide</span>
            </span>
          </summary>
          <ul className="border-t border-border">
            {idle.map((p) => (
              <IdleRow key={p.id} provider={p} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
