import { AreaMap } from "@/components/map/AreaMap";
import { Evidence } from "@/components/results/Evidence";
import { OpenLabel } from "@/components/place/OpenLabel";
import { PlaceRow } from "@/components/saved/PlaceRow";
import { SaveButtons } from "@/components/saved/SaveButtons";
import { SearchForm } from "@/components/search/SearchForm";
import { SiteLink } from "@/components/site/SiteLink";

import type { AreaState } from "@/lib/site/area-data";
import { type AreaPage, areaPath, inSentence, partialNote } from "@/lib/site/areas";
import { placeCount } from "@/lib/site/format";
import { KINDS, kindOf } from "@/lib/site/kind";

import { AreaKinds } from "./AreaKinds";
import { GuideNote } from "./GuideNote";

type Props = { area: AreaPage; state: Extract<AreaState, { kind: "area" }> };

/** A neighborhood or town (decision F.32): a search box for it, a few places the travel guide
 *  describes, a map, and every place by kind. */
export function AreaGuide({ area, state }: Props) {
  const { slug, name } = area;
  const written = state.lists.find((l) => l.slug === "travel-guide")?.count ?? 0;
  const where = area.kind === "town" ? `in ${name}` : "in this part of Boston";
  return (
    <div className="space-y-12 pt-4 sm:pt-8">
      <div className="max-w-3xl space-y-6">
        <div className="space-y-2">
          <p className="text-sm">
            <SiteLink href={areaPath()}>All neighborhoods and towns</SiteLink>
          </p>
          <h1 className="text-3xl leading-tight sm:text-4xl">{name}</h1>
          <p className="text-muted">
            {state.total > 0
              ? `${placeCount(state.total)} to eat and drink ${where}.`
              : "The site has no places here right now."}
            {area.partial && ` ${partialNote(area)}`}
          </p>
        </div>
        <SearchForm cities={null} area={{ slug, name: inSentence(area) }} />
      </div>
      {state.start.length > 0 && (
        <section aria-labelledby="start" className="space-y-4">
          <div className="max-w-3xl space-y-2">
            <h2 id="start" className="text-xl">
              Start here
            </h2>
            <GuideNote
              lead={`The free travel guide Wikivoyage describes ${placeCount(written)} here${
                written > state.start.length ? ". These have the most written about them." : "."
              }`}
            />
          </div>
          <ol className="grid gap-3 lg:grid-cols-2">
            {state.start.map(({ place, snippet, hours }, i) => (
              <li key={place.key} id={`start-${i + 1}`}>
                <PlaceRow place={place} rank={i + 1} buttons={<SaveButtons place={place} />}>
                  <OpenLabel hours={hours} />
                  <Evidence snippets={[snippet]} short />
                </PlaceRow>
              </li>
            ))}
          </ol>
          {written > state.start.length && (
            <p>
              <SiteLink href={areaPath(slug, "travel-guide")}>See all {written} from the travel guide</SiteLink>
            </p>
          )}
        </section>
      )}
      {state.total > 0 && (
        <>
          <section aria-labelledby="area-map" className="space-y-3 noscript:hidden">
            <h2 id="area-map" className="text-xl">
              On the map
            </h2>
            <AreaMap
              label={`Map of ${inSentence(area)}`}
              polygons={area.polygons}
              dots={state.dots}
              start={state.start.map(({ place, lat, lon }) => ({
                lat,
                lon,
                kindColor: KINDS[kindOf(place.categories)].color,
              }))}
            />
            <p className="text-sm text-muted">
              Each dot is a place, in the color of its kind below.
              {state.start.length > 0 && " The numbers are the places above."}
            </p>
          </section>
          <section aria-labelledby="area-kinds" className="space-y-4">
            <h2 id="area-kinds" className="text-xl">
              Browse by kind
            </h2>
            <AreaKinds slug={slug} lists={state.lists} />
          </section>
        </>
      )}
    </div>
  );
}
