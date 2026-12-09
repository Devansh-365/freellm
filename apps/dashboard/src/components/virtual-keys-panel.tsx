import type { VirtualKeySummary } from "@/api/schemas";
import { Badge } from "@/components/ui/badge";
import { useVirtualKeys } from "@/hooks/virtual-keys";
import { cn } from "@/lib/utils";
import { AlertTriangle, Clock, KeyRound, Package } from "lucide-react";

function formatCompact(n: number | null): string {
  if (n == null) return "—";
  if (n < 1000) return n.toString();
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}K`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  return `${(n / 1_000_000_000).toFixed(2)}B`;
}

interface ProgressBarProps {
  used: number;
  cap: number | null;
  tint: "emerald" | "amber";
}

function ProgressBar({ used, cap, tint }: ProgressBarProps) {
  if (cap == null) {
    return (
      <div className="font-mono text-xs text-muted-foreground">
        {formatCompact(used)} / unlimited
      </div>
    );
  }
  const pct = Math.min(100, Math.round((used / cap) * 100));
  const trackColor = tint === "emerald" ? "bg-ok/15" : "bg-warn/15";
  const fillColor = pct >= 90 ? "bg-destructive" : tint === "emerald" ? "bg-ok" : "bg-warn";
  return (
    <div className="space-y-1">
      <div className="flex justify-between font-mono text-xs">
        <span className="text-muted-foreground">
          {formatCompact(used)} / {formatCompact(cap)}
        </span>
        <span className={cn(pct >= 90 ? "text-destructive" : "text-muted-foreground")}>{pct}%</span>
      </div>
      <div className={cn("h-1.5 overflow-hidden", trackColor)}>
        <div className={cn("h-full transition-all", fillColor)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function VirtualKeyRow({ vk }: { vk: VirtualKeySummary }) {
  return (
    <div className="space-y-3 border-b border-border px-4 py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-medium text-sm truncate">{vk.label}</div>
          <div className="font-mono text-[11px] text-muted-foreground mt-0.5 truncate">
            {vk.maskedId}
          </div>
        </div>
        {vk.expired && (
          <Badge variant="outline" className="border-destructive/40 text-destructive">
            Expired
          </Badge>
        )}
      </div>

      <div className="space-y-3">
        <div>
          <div className="mb-1 flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
            <Package className="w-3 h-3" /> Requests (24h)
          </div>
          <ProgressBar used={vk.requestsInWindow} cap={vk.dailyRequestCap} tint="emerald" />
        </div>
        <div>
          <div className="mb-1 flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
            <Package className="w-3 h-3" /> Tokens (24h)
          </div>
          <ProgressBar used={vk.tokensInWindow} cap={vk.dailyTokenCap} tint="amber" />
        </div>
      </div>

      {vk.allowedModels && vk.allowedModels.length > 0 && (
        <div className="flex flex-wrap gap-1">
          <span className="mr-1 self-center font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
            Models
          </span>
          {vk.allowedModels.map((m) => (
            <Badge
              key={m}
              variant="outline"
              className="border-border normal-case tracking-normal text-muted-foreground"
            >
              {m}
            </Badge>
          ))}
        </div>
      )}

      {vk.expiresAt && !vk.expired && (
        <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Clock className="w-3 h-3" />
          Expires {new Date(vk.expiresAt).toLocaleDateString()}
        </div>
      )}
    </div>
  );
}

export function VirtualKeysPanel() {
  const { data, isLoading, isError } = useVirtualKeys();

  // No admin session, no data, or endpoint not mounted yet.
  // Render nothing so operators who do not use virtual keys see no clutter.
  if (isLoading) return null;
  if (isError || !data) return null;
  if (data.count === 0) return null;

  return (
    <section className="border border-border bg-card" aria-labelledby="virtual-keys-heading">
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h3 id="virtual-keys-heading" className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /> Virtual
            keys
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{data.count} loaded from config</p>
        </div>
        <span
          className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-warn"
          title={data.softCapWarning}
        >
          <AlertTriangle className="h-3 w-3" aria-hidden="true" /> Soft caps
        </span>
      </header>
      <div>
        {data.keys.map((vk) => (
          <VirtualKeyRow key={vk.maskedId} vk={vk} />
        ))}
      </div>
    </section>
  );
}
