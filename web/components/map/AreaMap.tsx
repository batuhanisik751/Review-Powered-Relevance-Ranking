"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";

import type { AreaDots } from "@/lib/site/area-data";
import type { Polygon } from "@/lib/site/areas";
import type { KindColor } from "@/lib/site/kind";
import { AREA_MAP_ALT } from "@/lib/site/map";

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => <div className="h-full rounded border border-rule bg-panel" />,
});

type Props = {
  label: string;
  polygons: Polygon[];
  dots: AreaDots;
  start: { lat: number; lon: number; kindColor: KindColor }[]; // the numbered places, in order
};

/** A neighborhood's map: its outline, a dot for each place, and a numbered pin for each place its
 *  page starts with. Hidden without scripts, as PlaceMap is. */
export function AreaMap({ label, polygons, dots, start }: Props) {
  const pins = useMemo(() => start.map((p, i) => ({ ...p, label: String(i + 1), href: `#start-${i + 1}` })), [start]);
  const area = useMemo(() => ({ polygons, dots }), [polygons, dots]);
  return (
    <div className="h-80 sm:h-[28rem] noscript:hidden">
      <MapView label={label} alt={AREA_MAP_ALT} pins={pins} area={area} maxZoom={16} />
    </div>
  );
}
