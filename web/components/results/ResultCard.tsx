import { OpenLabel } from "@/components/place/OpenLabel";
import { RatingSummaryLine } from "@/components/place/Stars";
import { SaveButtons } from "@/components/saved/SaveButtons";
import { SiteLink } from "@/components/site/SiteLink";

import type { RatingSummary } from "@/lib/api/ratings";
import type { Scoring } from "@/lib/search/types";
import type { SiteSearch } from "@/lib/site/data";
import { formatCategories, formatDistance } from "@/lib/site/format";
import { KINDS, kindOf } from "@/lib/site/kind";
import { sitePlacePath } from "@/lib/site/paths";
import { placeCard } from "@/lib/site/saved";

import { Chips } from "./Chips";
import { Evidence } from "./Evidence";
import { GoogleMapsLink, KindChip, PlaceTile } from "./PlaceKind";
import { Relevance } from "./Relevance";
import { SourceList } from "./SourceList";
import { VoteButtons } from "./VoteButtons";

type Props = {
  result: SiteSearch["results"][number];
  rank: number; // the number the map's marker shows too
  asked: string[]; // the attributes the query asked for (parsed.attributes)
  q: string; // the search answer's query, which a vote must send back
  scoring: Scoring; // how the search's scores compare (decision F.24)
  rating?: RatingSummary | null; // visitors' ratings (decision F.25); null or left out when unread
  from?: string; // the T stop the distance is from (decision F.42), when the search names one
};

/** One result: its rank, picture tile, name (a link to its page), what it is, where, whether
 *  it is open, its visitors' rating, its relevance, a link to Google Maps, the save buttons, and why it matched. */
export function ResultCard({ result, rank, asked, q, scoring, rating = null, from }: Props) {
  const far = result.distanceKm === undefined ? "" : `${formatDistance(result.distanceKm)} ${from ? `from ${from}` : "away"}`;
  const where = [result.address, far].filter(Boolean).join(", ");
  const kinds = formatCategories(result.categories);
  const kind = kindOf(result.categories);
  return (
    <article
      data-kind-color={KINDS[kind].color}
      className="kind-card grid grid-cols-[2rem_auto_minmax(0,1fr)] gap-x-3 rounded-xl p-4 sm:p-5"
    >
      <span aria-hidden="true" className="pt-0.5 text-lg font-semibold text-accent-text tabular-nums">
        {rank}
      </span>
      <PlaceTile kind={kind} />
      <div className="min-w-0 space-y-2">
        <h2 className="text-lg break-words">
          <SiteLink href={sitePlacePath(result.key)} className="text-ink no-underline hover:underline">
            {result.name}
          </SiteLink>
        </h2>
        {(kinds || where) && (
          <div className="text-sm text-muted break-words">
            {kinds && <p>{kinds}</p>}
            {where && <p>{where}</p>}
          </div>
        )}
        <OpenLabel hours={result.hours} />
        <RatingSummaryLine summary={rating} />
        <Relevance result={result} scoring={scoring} />
        <div className="flex flex-wrap items-center gap-2">
          <KindChip kind={kind} />
          <GoogleMapsLink name={result.name} address={result.address} />
          <SaveButtons place={placeCard(result)} />
        </div>
        <Chips
          attributes={result.attributes}
          asked={asked}
          missing={result.missing ?? {}} // an answer from an older deploy, after a rollback, has none
        />
        <Evidence snippets={result.evidence} />
        <SourceList sources={result.sources} />
        <VoteButtons q={q} place={result.key} name={result.name} token={result.voteToken} />
      </div>
    </article>
  );
}
