import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

/**
 * False in the server's HTML and while hydrating, then true. Controls that need scripts
 * (the location and map buttons) render only once it's true, so a visitor without
 * JavaScript never sees a button that does nothing.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}
