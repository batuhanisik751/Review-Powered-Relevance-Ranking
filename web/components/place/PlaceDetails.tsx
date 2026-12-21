import { PlaceMap } from "@/components/map/PlaceMap";
import { Evidence } from "@/components/results/Evidence";
import { GoogleMapsLink, KindChip, PlaceTile } from "@/components/results/PlaceKind";
import { SaveButtons } from "@/components/saved/SaveButtons";
import type { PlaceView } from "@/lib/api/place";
import type { RatingSummary } from "@/lib/api/ratings";
import { formatCategories, formatDay, placeAttributeLabels } from "@/lib/site/format";
import { KINDS, kindOf } from "@/lib/site/kind";
import { osmPinUrl } from "@/lib/site/map";
import { placeCard } from "@/lib/site/saved";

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

/** Everything the index has on one place, with where each part came from, and its visitors'
 *  rating (decision F.25; null when it couldn't be read). */
export function PlaceDetails({ place, rating = null }: { place: PlaceView; rating?: RatingSummary | null }) {
  const kinds = formatCategories(place.categories);
  const kind = kindOf(place.categories);
  const attributes = placeAttributeLabels(place.attributes);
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
          {attributes.length > 0 && (
            <Section id="features" title="Good to know">
              <ul className="flex flex-wrap gap-1.5">
                {attributes.map((a) => (
                  <li key={a} className="rounded-full border border-field px-2 py-0.5 text-sm">
                    {a}
                  </li>
                ))}
              </ul>
            </Section>
          )}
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
    </article>
  );
}
