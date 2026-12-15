// What the layout's live region (components/site/Announcer.tsx) says. A page's status line
// arrives already filled in when a search mounts a fresh page, and screen readers often
// don't read a live region that appears with its words; the layout's region is in the page
// before the search, so a change to it is read out.

/** How long the region stays empty before the words go in, so the same words twice are
 * still a change. */
export const ANNOUNCE_DELAY_MS = 100;

let current = "";
let pending: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(text: string) {
  current = text;
  listeners.forEach((fn) => fn());
}

/** Says `text` in the live region: empties it, then puts the words in. */
export function announce(text: string): void {
  clearTimeout(pending);
  set("");
  pending = setTimeout(() => set(text), ANNOUNCE_DELAY_MS);
}

export function announcement(): string {
  return current;
}

export function subscribeAnnouncement(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
