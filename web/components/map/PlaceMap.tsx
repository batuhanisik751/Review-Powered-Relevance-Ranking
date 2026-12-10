"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="h-full rounded border border-rule bg-panel" />,
});

/** One place on the map. */
export function PlaceMap({ lat, lon, name }: { lat: number; lon: number; name: string }) {
  const pins = useMemo(() => [{ lat, lon, label: "" }], [lat, lon]);
  return (
    <div className="h-64 sm:h-80">
      <MapView label={`Map of ${name}`} pins={pins} maxZoom={16} />
    </div>
  );
}
