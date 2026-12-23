import type { ReactNode } from "react";

import { GoogleMapsLink, KindChip, PlaceTile } from "@/components/results/PlaceKind";
import { SiteLink } from "@/components/site/SiteLink";

import { formatCategories } from "@/lib/site/format";
import { KINDS, kindOf } from "@/lib/site/kind";
import { sitePlacePath } from "@/lib/site/paths";
import type { PlaceCard } from "@/lib/site/saved";

type Props = { place: PlaceCard; buttons: ReactNode; children?: ReactNode; rank?: number; heading?: "h2" | "h3" };

/** One place in a saved, shared or neighborhood's list: picture tile, name (a link to its page), what it is and
 *  where, any `children` (a rating), and its buttons. The name is a level-3 heading, or level 2 in a
 *  list right under the page's title; `rank` is the number its pin on the map shows. */
export function PlaceRow({ place, buttons, children, rank, heading: Heading = "h3" }: Props) {
  const kind = kindOf(place.categories);
  const kinds = formatCategories(place.categories);
  return (
    <article
      data-kind-color={KINDS[kind].color}
      className="kind-card grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-xl p-4 sm:p-5"
    >
      <div className="space-y-2">
        <PlaceTile kind={kind} />
        {rank !== undefined && (
          <p aria-hidden="true" className="text-center text-lg font-semibold text-accent-text tabular-nums">
            {rank}
          </p>
        )}
      </div>
      <div className="min-w-0 space-y-2">
        <Heading className="text-lg break-words">
          <SiteLink href={sitePlacePath(place.key)} className="text-ink no-underline hover:underline">
            {place.name}
          </SiteLink>
        </Heading>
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
