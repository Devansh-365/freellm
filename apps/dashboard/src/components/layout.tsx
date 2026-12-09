import { getHealthCheckQueryKey, useHealthCheck } from "@/api/hooks";
import { Button } from "@/components/ui/button";
import { signOut, useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { Activity, Box, LogOut, Terminal } from "lucide-react";
import { Link, useLocation } from "wouter";
import { FreeLLMLogo } from "./logo";
import { ThemeToggle } from "./theme-toggle";

const navItems = [
  { href: "/", label: "Dashboard", icon: Activity },
  { href: "/models", label: "Models", icon: Box },
  { href: "/quickstart", label: "Quickstart", icon: Terminal },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const queryClient = useQueryClient();
  const { key: signedInKey } = useAuth();
  const { data: health, isLoading } = useHealthCheck({
    query: { refetchInterval: 10000, queryKey: getHealthCheckQueryKey() },
  });

  // Only shown when a key is stored. Clearing the cache drops data fetched
  // with the old key; the app then remounts and asks for a key if needed.
  const handleSignOut = () => {
    queryClient.clear();
    signOut();
  };

  const status = isLoading ? "..." : health?.status || "unk";
  const healthy = !isLoading && health?.status === "ok";
  // A square status light, like the provider cards. Pulses while loading.
  const gatewayLight = isLoading
    ? "bg-muted-foreground animate-pulse"
    : healthy
      ? "bg-ok"
      : "bg-destructive";

  const gatewayPill = (
    <div
      className="flex h-8 items-center gap-2 border border-border px-2.5 font-mono text-[11px] uppercase tracking-[0.08em]"
      title={`Gateway health: ${status}`}
    >
      <span className={cn("h-2 w-2 shrink-0", gatewayLight)} aria-hidden="true" />
      <span className="hidden text-muted-foreground sm:inline">Gateway</span>
      <span className={healthy ? "text-ok" : "text-foreground"}>{status}</span>
    </div>
  );

  return (
    <div className="flex min-h-[100dvh] w-full flex-col overflow-x-hidden bg-background font-sans text-foreground">
      {/* Top bar: brand, tab cells for each page, gateway health. The frame's
          side lines run from here to the bottom of the page. */}
      <header className="sticky top-0 z-20 shrink-0 border-b border-border bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-stretch border-x border-border">
          <div className="flex items-center gap-2.5 px-4 md:px-6">
            <FreeLLMLogo size={26} />
            <span className="text-[15px] font-semibold tracking-tight">FreeLLM</span>
          </div>

          <nav className="hidden items-stretch border-l border-border md:flex" aria-label="Pages">
            {navItems.map((item) => {
              const isActive = location === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2 border-r border-border px-5 font-mono text-[13px] transition-colors duration-150",
                    isActive
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <item.icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-2 px-4 md:px-6">
            {gatewayPill}
            <ThemeToggle />
            {signedInKey && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSignOut}
                aria-label="Sign out"
                className="h-8 px-2.5 text-muted-foreground hover:text-foreground"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Sign out</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Page content inside the frame */}
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col border-x border-border">
        <main className="flex-1 px-4 pt-6 pb-24 md:px-8 md:pt-8 md:pb-12">{children}</main>
      </div>

      {/* Mobile bottom tab bar */}
      <nav
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-border bg-background/95 backdrop-blur-lg md:hidden"
        aria-label="Pages"
      >
        <div className="flex pb-[env(safe-area-inset-bottom)]">
          {navItems.map((item) => {
            const isActive = location === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "relative flex flex-1 flex-col items-center justify-center gap-1 border-r border-border py-2.5 transition-colors last:border-r-0",
                  isActive ? "text-link" : "text-muted-foreground",
                )}
              >
                {isActive && <span className="absolute inset-x-0 top-0 h-0.5 bg-primary" />}
                <item.icon className="h-5 w-5" aria-hidden="true" />
                <span className="font-mono text-[10px] tracking-wide">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
