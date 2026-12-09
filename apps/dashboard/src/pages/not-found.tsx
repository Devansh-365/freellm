import { Button } from "@/components/ui/button";
import { Link } from "wouter";

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-start justify-center gap-4">
      <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
        Error 404
      </p>
      <h1 className="font-pixel text-[2.5rem] leading-none">Page not found</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        This page is not part of the dashboard. Head back to the gateway status.
      </p>
      <Button asChild>
        <Link href="/">Back to dashboard</Link>
      </Button>
    </div>
  );
}
