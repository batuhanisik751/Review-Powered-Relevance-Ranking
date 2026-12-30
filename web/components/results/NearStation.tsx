import { LineChips } from "@/components/place/LineChips";
import type { SiteSearch } from "@/lib/site/data";

/** The T stop the search is around, so a name read as one can be seen and reworded (decision
 *  F.42). An answer kept from an older deploy has no `station`. */
export function NearStation({ station }: { station: SiteSearch["parsed"]["station"] | undefined }) {
  if (!station) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
      <span>
        Around <strong className="font-semibold text-ink">{station.name}</strong>:
      </span>
      <LineChips lines={station.lines} />
    </p>
  );
}
