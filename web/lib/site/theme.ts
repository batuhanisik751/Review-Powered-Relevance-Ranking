// Night mode (decision F.16). The page follows the device's light or dark setting until the
// visitor presses the header's Night mode button; that choice is kept in localStorage, on this
// device only, and set as data-theme on <html>. globals.css holds both sets of colors. Plain
// code, so the root layout (a server component) can import THEME_SCRIPT; the hook is in use-theme.ts.

export type Theme = "light" | "dark";

export const THEME_KEY = "bostonbites-theme";
const THEME_EVENT = "bostonbites-theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** Runs in <head> before the page draws, so a saved choice never flashes the other theme. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

/** The theme the page shows: the saved choice, else the device's setting. */
export function currentTheme(): Theme {
  const chosen = document.documentElement.dataset.theme;
  if (chosen === "light" || chosen === "dark") return chosen;
  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/** Show `theme` now and keep it for later visits on this device. */
export function setTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage can be off (private mode); the choice then lasts until the page is left.
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}

/** Calls `onChange` when the visitor or the device switches theme; returns the unsubscribe. */
export function subscribeTheme(onChange: () => void): () => void {
  const system = window.matchMedia(DARK_QUERY);
  system.addEventListener("change", onChange);
  window.addEventListener(THEME_EVENT, onChange);
  return () => {
    system.removeEventListener("change", onChange);
    window.removeEventListener(THEME_EVENT, onChange);
  };
}
