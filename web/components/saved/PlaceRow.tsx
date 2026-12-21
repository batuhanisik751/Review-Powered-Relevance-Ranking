import type { ReactNode } from "react";

import { GoogleMapsLink, KindChip, PlaceTile } from "@/components/results/PlaceKind";
import { SiteLink } from "@/components/site/SiteLink";

import { formatCategories } from "@/lib/site/format";
import { KINDS, kindOf } from "@/lib/site/kind";
import { sitePlacePath } from "@/lib/site/paths";
import type { PlaceCard } from "@/lib/site/saved";

/** One place in a saved or shared list: picture tile, name (a link to its page), what it is and
 *  where, any `children` (a rating), and its buttons. */
export function PlaceRow({ place, buttons, children }: { place: PlaceCard; buttons: ReactNode; children?: ReactNode }) {
  const kind = kindOf(place.categories);
  const kinds = formatCategories(place.categories);
  return (
    <article
      data-kind-color={KINDS[kind].color}
      className="kind-card grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-xl p-4 sm:p-5"
    >
      <PlaceTile kind={kind} />
      <div className="min-w-0 space-y-2">
        <h3 className="text-lg break-words">
          <SiteLink href={sitePlacePath(place.key)} className="text-ink no-underline hover:underline">
            {place.name}
          </SiteLink>
        </h3>
        {(kinds || place.address) && (
          <div className="text-sm text-muted break-words">
            {kinds && <p>{kinds}</p>}
            {place.address && <p>{place.address}</p>}
          </div>
        )}
        {children}
        <div className="flex flex-wrap items-center gap-2">
          <KindChip kind={kind} />
          <GoogleMapsLink name={place.name} address={place.address} />
          {buttons}
        </div>
      </div>
    </article>
  );
}
