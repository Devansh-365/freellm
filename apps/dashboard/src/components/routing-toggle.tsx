import { Switch } from "@/components/ui/switch";
import { ArrowRightLeft } from "lucide-react";

interface RoutingToggleProps {
  strategy: string | undefined;
  onToggle: (checked: boolean) => void;
  disabled: boolean;
}

export function RoutingToggle({ strategy, onToggle, disabled }: RoutingToggleProps) {
  return (
    <div className="flex h-10 items-center gap-3 self-start border border-border bg-card px-3 sm:self-auto">
      <ArrowRightLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <label
        htmlFor="routing-switch"
        className="flex cursor-pointer items-center gap-3 font-mono text-[11px] uppercase tracking-[0.08em]"
      >
        <span className="text-muted-foreground">Routing</span>
        <span className="min-w-[6.5rem] text-foreground">
          {strategy?.replace("_", " ") ?? "..."}
        </span>
      </label>
      <Switch
        id="routing-switch"
        checked={strategy === "round_robin"}
        onCheckedChange={onToggle}
        disabled={disabled}
        aria-label="Round robin routing"
      />
    </div>
  );
}
