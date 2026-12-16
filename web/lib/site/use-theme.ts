"use client";

import { useSyncExternalStore } from "react";

import { currentTheme, subscribeTheme, type Theme } from "./theme";

/** The current theme in a component; null while rendering on the server, which can't know it. */
export function useTheme(): Theme | null {
  return useSyncExternalStore(subscribeTheme, currentTheme, () => null);
}
