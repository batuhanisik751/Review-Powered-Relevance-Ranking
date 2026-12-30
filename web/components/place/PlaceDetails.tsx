import { PlaceMap } from "@/components/map/PlaceMap";
import { Evidence } from "@/components/results/Evidence";
import { GoogleMapsLink, KindChip, PlaceTile } from "@/components/results/PlaceKind";
import { SaveButtons } from "@/components/saved/SaveButtons";
import { SiteLink } from "@/components/site/SiteLink";
import type { PlaceView } from "@/lib/api/place";
import type { RatingSummary } from "@/lib/api/ratings";
import { areaAt, areaPath } from "@/lib/site/areas";
import { formatCategories, formatDay } from "@/lib/site/format";
import { KINDS, kindOf } from "@/lib/site/kind";
import { osmPinUrl } from "@/lib/site/map";
import { placeCard } from "@/lib/site/saved";
import type { SimilarPlace } from "@/lib/site/similar-data";

import { GoodToKnow } from "./GoodToKnow";
import { Hours } from "./Hours";
import { MoreLikeThis } from "./MoreLikeThis";
import { NearestStations } from "./NearestStations";
import { RateThisPlace } from "./RateThisPlace";
import { RatingSummaryLine } from "./Stars";

/** The website to link: http and https only, so no data's "javascript:" ever becomes a link. */
function safeWebsite(url: string | null): URL | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch {
    return null;
  }
}

/** "© OpenStreetMap contributors. License: ODbL-1.0." The license only when the credit doesn't name it. */
function sourceCredit(s: { license: string; attribution: string }): string {
  const credit = s.attribution.replace(/\.$/, "");
  return credit.includes(s.license) ? `${credit}.` : `${credit}. License: ${s.license}.`;
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg">
        {title}
      </h2>
      {children}
    </section>
  );
}

type Props = { place: PlaceView; rating?: RatingSummary | null; similar?: SimilarPlace[] | null };

/** Everything the index has on one place, with where each part came from, its visitors' rating
 *  (decision F.25) and places like it (F.40); each of those two is null when it couldn't be read. */
export function PlaceDetails({ place, rating = null, similar = null }: Props) {
  const kinds = formatCategories(place.categories);
  const kind = kindOf(place.categories);
  const area = areaAt(place.lat, place.lon); // its neighborhood or town (decision F.33)
  const website = safeWebsite(place.website);
  const tel = place.phone?.replace(/[^\d+]/g, "") || null;
  const evidence = place.evidence.map((e) => ({ ...e, highlights: [] as [number, number][] }));
  return (
    <article className="space-y-8">
      <header className="flex items-start gap-4">
        <PlaceTile kind={kind} large />
        <div className="min-w-0 space-y-2">
          <h1 className="text-3xl leading-tight break-words">{place.name}</h1>
          {kinds && <p className="text-muted">{kinds}</p>}
          {place.address && <p className="break-words">{place.address}</p>}
          {area && (
            <p className="text-sm text-muted">
              {area.kind === "town" ? "City or town" : "Neighborhood"}: <SiteLink href={areaPath(area.slug)}>{area.name}</SiteLink>
            </p>
          )}
          <NearestStations lat={place.lat} lon={place.lon} />
          <RatingSummaryLine summary={rating} large />
          <div className="flex flex-wrap items-center gap-2">
            <KindChip kind={kind} />
            <GoogleMapsLink name={place.name} address={place.address} />
            <SaveButtons place={placeCard(place)} />
          </div>
        </div>
      </header>
      {/* The details come first in the page, so Tab and screen readers reach them before
          the map; on wide screens the grid still shows the map on the right. */}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-8 lg:col-start-1 lg:row-start-1">
          <Section id="hours" title="Hours">
            <Hours hours={place.hours} written={place.openingHours} />
          </Section>
          <RateThisPlace placeKey={place.key} name={place.name} />
          {(website || tel) && (
            <Section id="contact" title="Contact">
              <ul className="space-y-1 break-words">
                {website && (
                  <li>
                    Website: <a href={website.href} rel="nofollow noopener noreferrer">{website.host}</a>
                  </li>
                )}
                {tel && (
                  <li>
                    Phone: <a href={`tel:${tel}`}>{place.phone}</a>
                  </li>
                )}
              </ul>
            </Section>
          )}
          <Section id="features" title="Good to know">
            <GoodToKnow
              name={place.name}
              attributes={place.attributes}
              osm={place.osm}
              lat={place.lat}
              lon={place.lon}
              texts={[place.name, ...place.categories, ...place.evidence.map((e) => e.text)]}
            />
          </Section>
          {evidence.length > 0 && (
            <Section id="evidence" title="What the sources say">
              <Evidence snippets={evidence} />
            </Section>
          )}
          <Section id="sources" title="Sources">
            <ul className="space-y-1 text-sm">
              {place.sources.map((s) => (
                <li key={s.id}>
                  <a href={s.url}>{s.name}</a>: {sourceCredit(s)}
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted">Data as of {formatDay(place.dataAsOf)}.</p>
          </Section>
        </div>
        <aside aria-label="Map" className="space-y-2 lg:col-start-2 lg:row-start-1">
          <PlaceMap lat={place.lat} lon={place.lon} name={place.name} kindColor={KINDS[kind].color} />
          <p className="text-sm">
            <a href={osmPinUrl(place.lat, place.lon)}>Open this spot on OpenStreetMap</a>
          </p>
        </aside>
      </div>
      <MoreLikeThis places={similar} />
    </article>
  );
}
