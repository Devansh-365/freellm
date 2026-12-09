import {
  getGetGatewayStatusQueryKey,
  useGetGatewayStatus,
  useResetProviderCircuitBreaker,
  useUpdateRoutingStrategy,
} from "@/api/hooks";
import { BrowserTokensCard } from "@/components/browser-tokens-card";
import { MetricsRow } from "@/components/metrics-row";
import { ProviderList } from "@/components/provider-list";
import { RequestFeed } from "@/components/request-feed";
import { RoutingToggle } from "@/components/routing-toggle";
import { VirtualKeysPanel } from "@/components/virtual-keys-panel";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { toast } from "sonner";

function SectionHead({ id, title, meta }: { id: string; title: string; meta?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h2 id={id} className="font-pixel text-[1.375rem] leading-none">
        {title}
      </h2>
      {meta && <span className="font-mono text-[11px] text-muted-foreground">{meta}</span>}
    </div>
  );
}

export default function Dashboard() {
  const queryClient = useQueryClient();
  const { data: status, isLoading } = useGetGatewayStatus({
    query: { refetchInterval: 3000, queryKey: getGetGatewayStatusQueryKey() },
  });

  const resetCircuitBreaker = useResetProviderCircuitBreaker({
    mutation: {
      onSuccess: () => {
        toast.success("Circuit breaker reset");
        queryClient.invalidateQueries({ queryKey: getGetGatewayStatusQueryKey() });
      },
      onError: () => toast.error("Failed to reset circuit breaker"),
    },
  });

  const updateRouting = useUpdateRoutingStrategy({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetGatewayStatusQueryKey() });
      },
    },
  });

  if (isLoading && !status) {
    return (
      <div
        className="animate-pulse space-y-10"
        aria-busy="true"
        aria-label="Loading gateway status"
      >
        <div className="h-16 w-72 bg-muted" />
        <div className="h-40 border border-border bg-card" />
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="h-96 border border-border bg-card" />
          <div className="h-96 border border-border bg-card" />
        </div>
      </div>
    );
  }

  if (!status) {
    return (
      <div className="border border-destructive/40 bg-card px-6 py-10 text-center">
        <p className="text-sm font-medium">The gateway did not answer.</p>
        <p className="mt-1 font-mono text-[11px] text-muted-foreground">
          Check that it is running, then this page retries every 3 seconds.
        </p>
      </div>
    );
  }

  const live = status.providers.filter((p) => p.enabled).length;

  return (
    <div className="animate-in fade-in space-y-10 duration-500">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-link">
            <span className="h-1.5 w-1.5 animate-pulse bg-current" aria-hidden="true" />
            Live
          </p>
          <h1 className="mt-2 font-pixel text-[2.5rem] leading-none tracking-tight">
            Gateway status
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Traffic, provider health and routing. Refreshes every 3 seconds.
          </p>
        </div>
        <RoutingToggle
          strategy={status.routingStrategy}
          onToggle={(checked) =>
            updateRouting.mutate({ data: { strategy: checked ? "round_robin" : "random" } })
          }
          disabled={updateRouting.isPending}
        />
      </div>

      <MetricsRow status={status} />

      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-8 xl:grid-cols-[minmax(0,1fr)_25rem]">
        <section aria-labelledby="providers-heading" className="min-w-0">
          <SectionHead
            id="providers-heading"
            title="Providers"
            meta={`${live} live · ${status.providers.length - live} no key`}
          />
          <ProviderList
            providers={status.providers}
            onReset={(id) => resetCircuitBreaker.mutate({ providerId: id })}
            resetPending={resetCircuitBreaker.isPending}
          />
        </section>

        <aside className="min-w-0 space-y-10">
          <section aria-labelledby="requests-heading">
            <SectionHead
              id="requests-heading"
              title="Recent requests"
              meta={
                status.recentRequests.length ? `last ${status.recentRequests.length}` : undefined
              }
            />
            <RequestFeed requests={status.recentRequests} />
          </section>

          <section aria-labelledby="access-heading">
            <SectionHead id="access-heading" title="Access" />
            <div className="space-y-3">
              <VirtualKeysPanel />
              {status.browserTokens && <BrowserTokensCard info={status.browserTokens} />}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
