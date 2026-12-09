import { type ThemePreference, setThemePreference, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { Monitor, Moon, Sun } from "lucide-react";

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "system", label: "System theme", icon: Monitor },
  { value: "light", label: "Light theme", icon: Sun },
  { value: "dark", label: "Dark theme", icon: Moon },
];

/**
 * Three-way theme switch, the same segmented control as the docs header.
 * Native radio inputs, so arrow keys, focus and screen readers work as
 * they do for any radio group.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { preference } = useTheme();

  return (
    <fieldset className={cn("flex h-8 shrink-0 border border-border", className)}>
      <legend className="sr-only">Theme</legend>
      {OPTIONS.map((option) => {
        const checked = option.value === preference;
        return (
          <label
            key={option.value}
            title={option.label}
            className={cn(
              "flex w-8 cursor-pointer items-center justify-center border-l border-border transition-colors duration-150 first-of-type:border-l-0",
              "has-[:focus-visible]:relative has-[:focus-visible]:z-10 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
              checked
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <input
              type="radio"
              name="freellm-theme"
              value={option.value}
              checked={checked}
              onChange={() => setThemePreference(option.value)}
              className="sr-only"
            />
            <option.icon className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">{option.label}</span>
          </label>
        );
      })}
    </fieldset>
  );
}
