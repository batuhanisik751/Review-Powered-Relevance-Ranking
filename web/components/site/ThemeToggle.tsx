"use client";

import { setTheme } from "@/lib/site/theme";
import { useTheme } from "@/lib/site/use-theme";

type ViewProps = { dark: boolean | null; onToggle: () => void };

/** The button itself. `dark` is null while the server renders, which can't know the theme, so
 *  the button says nothing about its state until the page does. */
export function ThemeToggleView({ dark, onToggle }: ViewProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={dark === null ? undefined : dark}
      className="js-only inline-flex items-center gap-1.5 rounded border border-field px-2 py-0.5 text-sm text-muted hover:border-accent hover:text-ink aria-pressed:text-ink"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
      </svg>
      Night mode
    </button>
  );
}

/** Night mode on or off; the choice is kept on this device (lib/site/theme.ts). */
export function ThemeToggle() {
  const theme = useTheme();
  const dark = theme === null ? null : theme === "dark";
  return <ThemeToggleView dark={dark} onToggle={() => setTheme(dark ? "light" : "dark")} />;
}
