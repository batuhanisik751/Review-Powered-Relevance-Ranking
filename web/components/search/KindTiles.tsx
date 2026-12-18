import { PlaceTile } from "@/components/results/PlaceKind";
import { SiteLink } from "@/components/site/SiteLink";

import { KIND_SEARCHES } from "@/lib/site/kind";

/** A tile per kind of place, each a plain link to a search for it (decision F.23). The colored
 *  picture is decoration; the kind's name under it is the link's text. */
export function KindTiles() {
  return (
    <section aria-labelledby="kinds" className="space-y-3">
      <h2 id="kinds" className="text-base text-muted">
        Browse by kind of place
      </h2>
      <ul className="grid grid-cols-4 gap-x-2 gap-y-4 sm:grid-cols-7">
        {KIND_SEARCHES.map(({ kind, label, q }) => (
          <li key={kind}>
            <SiteLink
              href={`/search?${new URLSearchParams({ q })}`}
              className="group flex flex-col items-center gap-2 rounded-xl p-1 text-sm text-ink no-underline"
            >
              <PlaceTile kind={kind} />
              <span className="text-center group-hover:underline">{label}</span>
            </SiteLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
