import cloudflare from "@/assets/provider-logos/cloudflare.svg";
import gemini from "@/assets/provider-logos/gemini.svg";
import groq from "@/assets/provider-logos/groq.svg";
import kilo from "@/assets/provider-logos/kilocode.svg";
import nova from "@/assets/provider-logos/nova.svg";
import nvidia from "@/assets/provider-logos/nvidia.svg";
import ollama from "@/assets/provider-logos/ollama.svg";
import openrouter from "@/assets/provider-logos/openrouter.svg";
import requesty from "@/assets/provider-logos/requesty.svg";
import zai from "@/assets/provider-logos/zai.svg";
import { cn } from "@/lib/utils";

// Keyed by provider id, as the gateway reports it. Sources and licensing:
// src/assets/provider-logos/NOTICE.md
const LOGOS: Record<string, string> = {
  groq,
  gemini,
  nim: nvidia,
  cloudflare,
  nova,
  openrouter,
  zai,
  requesty,
  kilo,
  ollama,
};

export function hasProviderLogo(id: string | null | undefined): boolean {
  return !!id && id in LOGOS;
}

/**
 * Single-colour provider logo. The SVG is used as a mask over the current
 * text colour, so it follows the theme and any `text-*` class, the same
 * way the landing page inlines it.
 */
export function ProviderLogo({ id, className }: { id: string; className?: string }) {
  const src = LOGOS[id];
  if (!src) return null;
  const mask = `url("${src}") center / contain no-repeat`;
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block h-4 w-4 shrink-0 bg-current", className)}
      style={{ mask, WebkitMask: mask }}
    />
  );
}

/**
 * The logo in a square tile, the provider's "slot" in the list. An
 * optional status light sits on the tile's corner.
 */
export function ProviderTile({
  id,
  light,
  size = "md",
  className,
}: {
  id: string;
  light?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center border border-border bg-background",
        size === "md" ? "h-9 w-9" : "h-7 w-7",
        className,
      )}
    >
      {hasProviderLogo(id) ? (
        <ProviderLogo id={id} className={size === "md" ? "h-[18px] w-[18px]" : "h-3.5 w-3.5"} />
      ) : (
        <span className="font-mono text-[11px] uppercase">{id.slice(0, 2)}</span>
      )}
      {light && (
        <span
          className={cn("absolute -top-[4px] -right-[4px] h-2 w-2 ring-2 ring-card", light)}
          aria-hidden="true"
        />
      )}
    </span>
  );
}
