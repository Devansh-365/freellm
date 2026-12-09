import { useSyncExternalStore } from "react";

/** "system" follows the OS setting; the others pin a theme. */
export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "freellm-theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

function readPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "light" || value === "dark") return value;
  } catch {
    // Storage can be blocked (private mode, strict settings). Fall back to the OS.
  }
  return "system";
}

let preference = readPreference();

function resolve(pref: ThemePreference): ResolvedTheme {
  if (pref === "system") return media.matches ? "dark" : "light";
  return pref;
}

let snapshot = { preference, resolved: resolve(preference) };

function apply() {
  const resolved = resolve(preference);
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", resolved === "dark" ? "#171412" : "#f5f6f9");
  if (snapshot.preference !== preference || snapshot.resolved !== resolved) {
    snapshot = { preference, resolved };
    for (const listener of listeners) listener();
  }
}

export function setThemePreference(next: ThemePreference) {
  preference = next;
  try {
    if (next === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Not persisted, but the choice still applies for this visit.
  }
  apply();
}

// Follow the OS while on "system", and other tabs when the choice changes there.
media.addEventListener("change", apply);
window.addEventListener("storage", (event) => {
  if (event.key !== STORAGE_KEY) return;
  preference = readPreference();
  apply();
});
apply();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme() {
  return useSyncExternalStore(subscribe, () => snapshot);
}
