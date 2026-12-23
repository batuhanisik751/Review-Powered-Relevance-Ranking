import { PlaceTile } from "@/components/results/PlaceKind";
import { SiteLink } from "@/components/site/SiteLink";

import { AREA_LISTS, areaPath } from "@/lib/site/areas";
import { placeCount } from "@/lib/site/format";

/** A tile per kind of place in the neighborhood, each a link to the list of them. */
export function AreaKinds({ slug, lists }: { slug: string; lists: { slug: string; count: number }[] }) {
  const counts = new Map(lists.map((l) => [l.slug, l.count]));
  return (
    <ul className="grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-7">
      {AREA_LISTS.map(({ slug: list, label, kind }) => {
        const count = counts.get(list);
        if (!kind || !count) return null;
        return (
          <li key={list}>
            <SiteLink
              href={areaPath(slug, list)}
              className="group flex flex-col items-center gap-2 rounded-xl p-1 text-sm text-ink no-underline"
            >
              <PlaceTile kind={kind} />
              <span className="text-center">
                <span className="block group-hover:underline">{label}</span>{" "}
                <span className="text-xs text-muted">{placeCount(count)}</span>
              </span>
            </SiteLink>
          </li>
        );
      })}
    </ul>
  );
}
