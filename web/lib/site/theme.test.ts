import { afterEach, describe, expect, it, vi } from "vitest";

import { currentTheme, setTheme, subscribeTheme, THEME_KEY, THEME_SCRIPT } from "./theme";

type Fake = { dataset: Record<string, string>; store: Map<string, string>; win: EventTarget; dark: EventTarget };

/** A document, localStorage and window just big enough for the theme code. */
function fakeBrowser(systemDark: boolean, saved?: string): Fake {
  const dataset: Record<string, string> = {};
  const store = new Map<string, string>(saved === undefined ? [] : [[THEME_KEY, saved]]);
  const dark = Object.assign(new EventTarget(), { matches: systemDark });
  const win = Object.assign(new EventTarget(), { matchMedia: () => dark });
  vi.stubGlobal("document", { documentElement: { dataset } });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
  vi.stubGlobal("window", win);
  return { dataset, store, win, dark };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("night mode", () => {
  it("the head script applies a saved choice before the page draws", () => {
    const b = fakeBrowser(false, "dark");
    new Function(THEME_SCRIPT)();
    expect(b.dataset.theme).toBe("dark");
  });

  it("the head script ignores anything but light or dark, and leaves the system's choice", () => {
    const b = fakeBrowser(true, "purple");
    new Function(THEME_SCRIPT)();
    expect(b.dataset.theme).toBeUndefined();
  });

  it("the head script survives storage that throws (private mode)", () => {
    fakeBrowser(false);
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
    });
    expect(() => new Function(THEME_SCRIPT)()).not.toThrow();
  });

  it("follows the system until a choice is saved", () => {
    fakeBrowser(true);
    expect(currentTheme()).toBe("dark");
    fakeBrowser(false);
    expect(currentTheme()).toBe("light");
  });

  it("a saved choice wins over the system", () => {
    const b = fakeBrowser(true);
    b.dataset.theme = "light";
    expect(currentTheme()).toBe("light");
  });

  it("setTheme applies, saves and tells subscribers", () => {
    const b = fakeBrowser(false);
    const seen = vi.fn();
    const stop = subscribeTheme(seen);
    setTheme("dark");
    expect(b.dataset.theme).toBe("dark");
    expect(b.store.get(THEME_KEY)).toBe("dark");
    expect(seen).toHaveBeenCalledTimes(1);
    stop();
    setTheme("light");
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("subscribers hear the system switching too", () => {
    const b = fakeBrowser(false);
    const seen = vi.fn();
    subscribeTheme(seen);
    b.dark.dispatchEvent(new Event("change"));
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
