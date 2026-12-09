import type { RequestLogEntry } from "@/api/schemas";
import { ProviderLogo } from "@/components/provider-logo";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const STATUS: Record<string, { label: string; className: string }> = {
  success: { label: "OK", className: "border-ok/30 text-ok" },
  rate_limited: { label: "429", className: "border-warn/35 text-warn" },
  error: { label: "ERR", className: "border-destructive/40 text-destructive" },
  all_providers_failed: { label: "ERR", className: "border-destructive/40 text-destructive" },
};

function time(ts: string) {
  return new Date(ts).toLocaleTimeString(undefined, { hour12: false });
}

/**
 * The live request log as a feed: one entry per request, newest first.
 * Built for a narrow rail, so each entry takes two short lines.
 */
export function RequestFeed({ requests }: { requests: RequestLogEntry[] }) {
  if (!requests.length) {
    return (
      <div className="flex min-h-[14rem] flex-col items-center justify-center gap-2 border border-border bg-card px-6 py-10 text-center">
        <span className="h-2 w-2 animate-pulse bg-muted-foreground" aria-hidden="true" />
        <p className="text-sm font-medium">Waiting for the first request</p>
        <p className="max-w-[18rem] font-mono text-[11px] leading-relaxed text-muted-foreground">
          Send one to /v1/chat/completions and it shows up here within 3 seconds.
        </p>
      </div>
    );
  }

  return (
    <ol className="max-h-[34rem] overflow-y-auto border border-border bg-card">
      {requests.map((req) => {
        const status = STATUS[req.status] ?? STATUS.error;
        const slow = req.latencyMs > 2000;
        const hasTokens = req.promptTokens != null || req.completionTokens != null;
        return (
          <li
            key={req.id}
            className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 border-b border-border px-4 py-2.5 last:border-b-0 hover:bg-accent/40"
            title={req.error ?? undefined}
          >
            <Badge variant="outline" className={cn("justify-center self-center", status.className)}>
              {status.label}
            </Badge>
            <span className="truncate font-mono text-[13px]" title={req.requestedModel}>
              {req.requestedModel}
            </span>
            <span
              className={cn("font-mono text-[12px]", slow ? "text-warn" : "text-muted-foreground")}
            >
              {req.latencyMs.toLocaleString()}ms
            </span>

            <span className="col-start-2 col-end-4 truncate font-mono text-[11px] text-muted-foreground">
              {time(req.timestamp)}
              {" · "}
              {req.provider ? (
                <span className="text-foreground/80">
                  <ProviderLogo id={req.provider} className="mr-1 h-3 w-3 align-[-2px]" />
                  {req.provider}
                </span>
              ) : (
                "no provider"
              )}
              {hasTokens && ` · ${req.promptTokens ?? 0} → ${req.completionTokens ?? 0} tok`}
              {req.cached && <span className="text-link"> · cache</span>}
              {req.streaming && " · stream"}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
