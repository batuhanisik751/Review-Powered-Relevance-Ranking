import { PlaceRow } from "@/components/saved/PlaceRow";
import { SaveButtons } from "@/components/saved/SaveButtons";
import { formatDistance } from "@/lib/site/format";
import type { SimilarPlace } from "@/lib/site/similar-data";

import { OpenLabel } from "./OpenLabel";

/** Places like this one (decision F.40), or nothing when there are none or they can't be read. */
export function MoreLikeThis({ places }: { places: SimilarPlace[] | null }) {
  if (!places?.length) return null;
  return (
    <section aria-labelledby="similar" className="space-y-3">
      <h2 id="similar" className="text-lg">
        More like this
      </h2>
      <ul className="grid gap-3 lg:grid-cols-2">
        {places.map(({ place, km, hours }) => (
          <li key={place.key}>
            <PlaceRow place={place} buttons={<SaveButtons place={place} />}>
              <p className="text-sm">{formatDistance(km)} from here</p>
              <OpenLabel hours={hours} />
            </PlaceRow>
          </li>
        ))}
      </ul>
    </section>
  );
}
