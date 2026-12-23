import { Evidence } from "@/components/results/Evidence";
import { OpenLabel } from "@/components/place/OpenLabel";
import { PageLinks } from "@/components/results/Pager";
import { PlaceRow } from "@/components/saved/PlaceRow";
import { SaveButtons } from "@/components/saved/SaveButtons";
import { SiteLink } from "@/components/site/SiteLink";

import { AREA_PAGE_SIZE, type AreaListState } from "@/lib/site/area-data";
import { type AreaPage, areaPath, listTitle, partialNote } from "@/lib/site/areas";
import { placeCount } from "@/lib/site/format";

import { GuideNote } from "./GuideNote";

type Props = { area: AreaPage; list: string; state: Extract<AreaListState, { kind: "list" }> };

/** Every place of one kind in a neighborhood, A to Z, or those the travel guide describes. */
export function AreaListing({ area, list, state }: Props) {
  const count = `${placeCount(state.total)}, A to Z.`;
  return (
    <div className="space-y-6 pt-4 sm:pt-8">
      <div className="max-w-3xl space-y-2">
        <p className="text-sm">
          <SiteLink href={areaPath(area.slug)}>Back to {area.name}</SiteLink>
        </p>
        <h1 className="text-3xl leading-tight sm:text-4xl">{listTitle(area, list)}</h1>
        <p className="text-muted">
          {state.pages > 1 ? `${count} Page ${state.page} of ${state.pages}.` : count}
          {area.partial && ` ${partialNote(area)}`}
        </p>
        {list === "travel-guide" && <GuideNote lead="The words on each place are from Wikivoyage, the free travel guide." />}
      </div>
      <ol start={(state.page - 1) * AREA_PAGE_SIZE + 1} className="grid gap-3 lg:grid-cols-2">
        {state.places.map(({ place, snippet, hours }) => (
          <li key={place.key}>
            <PlaceRow place={place} heading="h2" buttons={<SaveButtons place={place} />}>
              <OpenLabel hours={hours} />
              {snippet && <Evidence snippets={[snippet]} />}
            </PlaceRow>
          </li>
        ))}
      </ol>
      <PageLinks page={state.page} pages={state.pages} pageHref={(n) => areaPath(area.slug, list, n)} />
    </div>
  );
}
