import { useSyncExternalStore } from "react";

// The minute it is now, for lines that say whether a place is open (decision F.35): one timer for the
// whole page, however many there are.

const MINUTE = 60_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

const tell = () => listeners.forEach((listener) => listener());

/** Runs at the start of each minute. */
function wait() {
  timer = setTimeout(() => {
    wait();
    tell();
  }, MINUTE - (Date.now() % MINUTE));
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    wait();
    // Timers sleep while a tab is hidden or the computer is: catch up as soon as it is seen again.
    document.addEventListener("visibilitychange", tell);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", tell);
  };
}

/** The current minute, and again each time it changes. Null in the server's HTML, which may be kept
 *  for hours, and while hydrating. */
export function useNow(): Date | null {
  const minute = useSyncExternalStore(
    subscribe,
    () => Math.floor(Date.now() / MINUTE),
    () => null,
  );
  return minute === null ? null : new Date(minute * MINUTE);
}
