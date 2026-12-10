"use client";

import dynamic from "next/dynamic";
import { useId, useMemo, useState, useSyncExternalStore } from "react";

import type { SiteSearch } from "@/lib/site/data";
import { useHydrated } from "@/lib/site/hydrated";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="h-full rounded border border-rule bg-panel" />,
});

const WIDE = "(min-width: 1024px)"; // Tailwind's lg

function subscribe(onChange: () => void) {
  const q = window.matchMedia(WIDE);
  q.addEventListener("change", onChange);
  return () => q.removeEventListener("change", onChange);
}

/** True on a wide screen; false on the server, so phones never start loading tiles. */
function useWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

type Props = {
  results: SiteSearch["results"];
  first: number; // the rank of results[0], as the list numbers it
};

/**
 * The results on a map, pins numbered as the list is. Beside the list on wide screens;
 * on phones behind "Show map", so tiles load only when asked for. Without JavaScript there
 * is no map and no button. It takes the results only: the visitor's position never
 * reaches the map.
 */
export function ResultsMap({ results, first }: Props) {
  const wide = useWide();
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const id = useId();
  const pins = useMemo(
    () =>
      results.map((r, i) => ({ lat: r.lat, lon: r.lon, label: String(first + i), href: `#result-${first + i}` })),
    [results, first],
  );
  if (results.length === 0) return null;
  const show = wide || open;
  return (
    <div className="space-y-2">
      {hydrated && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="rounded border border-field px-3 py-1.5 text-sm hover:border-accent lg:hidden"
        >
          {open ? "Hide map" : "Show map"}
        </button>
      )}
      <div id={id} hidden={!show} className="h-72 lg:h-[calc(100vh-6rem)]">
        {show && <MapView label="Map of these results" pins={pins} />}
      </div>
    </div>
  );
}
