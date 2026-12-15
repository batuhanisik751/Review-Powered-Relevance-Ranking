"use client";

import { useEffect, useSyncExternalStore } from "react";

import { announce, announcement, subscribeAnnouncement } from "@/lib/site/announce";

/** The site's one polite live region, in the layout, so it outlives every page change
 * (lib/site/announce.ts). Empty in the server's page. */
export function Announcer() {
  const text = useSyncExternalStore(subscribeAnnouncement, announcement, () => "");
  return (
    <p role="status" aria-live="polite" className="sr-only" data-announcer>
      {text}
    </p>
  );
}

/** Reads `text` out through the Announcer when this mounts and whenever it changes. */
export function Announce({ text }: { text: string }) {
  useEffect(() => {
    if (text) announce(text);
  }, [text]);
  return null;
}
