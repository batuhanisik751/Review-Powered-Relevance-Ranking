import Link from "next/link";

import type { SiteSearch } from "@/lib/site/data";
import { formatCategories, formatDistance } from "@/lib/site/format";
import { sitePlacePath } from "@/lib/site/paths";

import { Chips } from "./Chips";
import { Evidence } from "./Evidence";
import { SourceList } from "./SourceList";

type Props = {
  result: SiteSearch["results"][number];
  rank: number; // the number the map's marker shows too
  asked: string[]; // the attributes the query asked for (parsed.attributes)
};

/** One result: its rank, name (a link to its page), what it is, where, and why it matched. */
export function ResultCard({ result, rank, asked }: Props) {
  const where = [result.address, result.distanceKm === undefined ? "" : `${formatDistance(result.distanceKm)} away`]
    .filter(Boolean)
    .join(", ");
  const kinds = formatCategories(result.categories);
  return (
    <article className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3">
      <span aria-hidden="true" className="pt-0.5 font-mono text-lg text-accent-text tabular-nums">
        {rank}
      </span>
      <div className="min-w-0 space-y-2">
        <h2 className="text-lg break-words">
          <Link href={sitePlacePath(result.key)} className="text-ink no-underline hover:underline">
            {result.name}
          </Link>
        </h2>
        {(kinds || where) && (
          <div className="text-sm text-muted break-words">
            {kinds && <p>{kinds}</p>}
            {where && <p>{where}</p>}
          </div>
        )}
        <Chips attributes={result.attributes} asked={asked} />
        <Evidence snippets={result.evidence} />
        <SourceList sources={result.sources} />
      </div>
    </article>
  );
}
