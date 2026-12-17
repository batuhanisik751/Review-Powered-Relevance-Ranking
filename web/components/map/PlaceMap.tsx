"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";

import type { KindColor } from "@/lib/site/kind";
import { PLACE_MAP_ALT } from "@/lib/site/map";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="h-full rounded border border-rule bg-panel" />,
});

/**
 * One place on the map. The box is in the server's HTML so the page doesn't shift when
 * the map loads, and hidden when scripts are off (`noscript:`, CSS's `scripting: none`),
 * since then there is no map. (A <noscript> stylesheet in the layout stopped RouteFocus
 * from moving focus after navigation, so it's done in CSS.)
 */
export function PlaceMap({ lat, lon, name, kindColor }: { lat: number; lon: number; name: string; kindColor?: KindColor }) {
  const pins = useMemo(() => [{ lat, lon, label: "", kindColor }], [lat, lon, kindColor]);
  return (
    <div className="h-64 sm:h-80 noscript:hidden">
      <MapView label={`Map of ${name}`} alt={PLACE_MAP_ALT} pins={pins} maxZoom={16} />
    </div>
  );
}
