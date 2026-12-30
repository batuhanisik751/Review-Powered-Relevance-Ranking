import { formatDistance } from "@/lib/site/format";
import { nearestStations } from "@/lib/stations";

import { LineChips } from "./LineChips";

/** The T stop nearest a place, and a commuter rail station when that is nearer (decision F.42). */
export function NearestStations({ lat, lon }: { lat: number; lon: number }) {
  return nearestStations({ lat, lon }).map(({ name, km, lines, train }) => (
    <p key={name} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
      <span>
        {train ? "Nearest train station" : "Nearest T stop"}: <span className="text-ink">{name}</span>, {formatDistance(km)}
      </span>
      <LineChips lines={lines} />
    </p>
  ));
}
