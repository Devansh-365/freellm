import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { BookOpen, ExternalLink, ShieldOff } from "lucide-react";

/**
 * Dashboard card surfacing the FREELLM_TOKEN_SECRET boot state.
 *
 * Browser tokens are stateless by design, so there is no per-request
 * state to render here. The one thing an operator cannot see anywhere
 * else is whether they remembered to configure the secret. This card
 * answers that question in one glance and links out to the docs.
 */
interface BrowserTokensCardProps {
  info: {
    enabled: boolean;
    minSecretBytes: number;
    maxTtlSeconds: number;
  };
}

const DOCS_URL = "https://freellms.vercel.app/browser-integration/";

export function BrowserTokensCard({ info }: BrowserTokensCardProps) {
  return (
    <section className="border border-border bg-card" aria-labelledby="browser-tokens-heading">
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h3 id="browser-tokens-heading" className="text-sm font-semibold">
            Browser tokens
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Short-lived tokens for static sites
          </p>
        </div>
        <Badge
          variant="outline"
          className={info.enabled ? "border-ok/30 text-ok" : "border-border text-muted-foreground"}
        >
          <span
            className={cn("h-1.5 w-1.5", info.enabled ? "bg-ok" : "bg-muted-foreground")}
            aria-hidden="true"
          />
          {info.enabled ? "On" : "Off"}
        </Badge>
      </header>

      <dl className="grid grid-cols-2 border-b border-border">
        <div className="px-4 py-3">
          <dt className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
            Max TTL
          </dt>
          <dd className="mt-1 font-mono text-[13px]">{Math.floor(info.maxTtlSeconds / 60)} min</dd>
        </div>
        <div className="border-l border-border px-4 py-3">
          <dt className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
            Min secret
          </dt>
          <dd className="mt-1 font-mono text-[13px]">{info.minSecretBytes} bytes</dd>
        </div>
      </dl>

      {!info.enabled && (
        <p className="flex items-start gap-2 border-b border-border px-4 py-3 text-xs leading-relaxed text-muted-foreground">
          <ShieldOff className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden="true" />
          <span>
            Set <code className="font-mono text-foreground">FREELLM_TOKEN_SECRET</code> to at least{" "}
            {info.minSecretBytes} bytes and restart to issue browser-safe tokens.
          </span>
        </p>
      )}

      <a
        href={DOCS_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="group flex items-center justify-between px-4 py-2.5 font-mono text-xs text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <span className="flex items-center gap-2">
          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
          Browser integration guide
        </span>
        <ExternalLink className="h-3 w-3" aria-hidden="true" />
        <span className="sr-only">(opens in new tab)</span>
      </a>
    </section>
  );
}
