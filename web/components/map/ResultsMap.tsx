"use client";

import dynamic from "next/dynamic";
import { useId, useMemo, useState, useSyncExternalStore } from "react";

import type { SiteSearch } from "@/lib/site/data";
import { useHydrated } from "@/lib/site/hydrated";
import { KINDS, kindOf } from "@/lib/site/kind";
import { RESULTS_MAP_ALT } from "@/lib/site/map";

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
  // Where this copy sits: "phone" before the list, "wide" after it (shown beside it).
  // Each renders only on its own kind of screen, so the page's order matches what you
  // see: on phones "Show map" comes before the results, on wide screens the map's
  // controls come after them rather than between the search and result 1.
  layout: "phone" | "wide";
};

/**
 * The results on a map, pins numbered as the list is. Beside the list on wide screens;
 * on phones behind "Show map", so tiles load only when asked for. Without JavaScript there
 * is no map, no button and no "Map" landmark. It takes the results only: the visitor's
 * position never reaches the map.
 */
export function ResultsMap({ results, first, layout }: Props) {
  const wide = useWide();
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const id = useId();
  const pins = useMemo(
    () =>
      results.map((r, i) => ({
        lat: r.lat,
        lon: r.lon,
        label: String(first + i),
        href: `#result-${first + i}`,
        kindColor: KINDS[kindOf(r.categories)].color,
      })),
    [results, first],
  );
  if (results.length === 0 || !hydrated || wide !== (layout === "wide")) return null;
  if (layout === "wide") {
    return (
      <aside aria-label="Map" className="sticky top-4 col-start-2 row-start-1 self-start">
        <div className="h-[calc(100vh-6rem)]">
          <MapView label="Map of these results" alt={RESULTS_MAP_ALT} pins={pins} />
        </div>
      </aside>
    );
  }
  return (
    <aside aria-label="Map" className="space-y-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="rounded border border-field px-3 py-1.5 text-sm hover:border-accent"
      >
        {open ? "Hide map" : "Show map"}
      </button>
      <div id={id} hidden={!open} className="h-72">
        {open && <MapView label="Map of these results" alt={RESULTS_MAP_ALT} pins={pins} />}
      </div>
    </aside>
  );
}
