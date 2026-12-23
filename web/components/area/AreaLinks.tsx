import { SiteLink } from "@/components/site/SiteLink";

import { areaBySlug, areaPath } from "@/lib/site/areas";

/** The ten neighborhoods the travel guide describes the most places in (from 38 in Downtown to 12,
 *  counted on the local live index on 2026-12-22). The ten with the most places would leave out the
 *  North End, which is small and full of restaurants. */
const SHOWN = [
  "downtown",
  "north-end",
  "back-bay",
  "south-end",
  "dorchester",
  "south-boston",
  "east-boston",
  "charlestown",
  "beacon-hill",
  "seaport",
];

/** The home page's neighborhoods, and a link to them all. */
export function AreaLinks() {
  const link = "inline-block rounded-full border border-field px-3 py-1 text-sm no-underline hover:border-accent";
  return (
    <section aria-labelledby="areas" className="space-y-3">
      <h2 id="areas" className="text-base text-muted">
        Browse by neighborhood
      </h2>
      <ul className="flex flex-wrap gap-2">
        {SHOWN.map((slug) => (
          <li key={slug}>
            <SiteLink href={areaPath(slug)} className={`${link} text-ink hover:text-accent-text`}>
              {areaBySlug(slug)?.name}
            </SiteLink>
          </li>
        ))}
        <li>
          <SiteLink href={areaPath()} className={`${link} text-accent-text hover:underline`}>
            All neighborhoods and towns
          </SiteLink>
        </li>
      </ul>
    </section>
  );
}
