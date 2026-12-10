import type { ReactNode } from "react";

import { ResultsMap } from "@/components/map/ResultsMap";
import type { SiteSearch } from "@/lib/site/data";

/**
 * The list (children) with its map: beside it on wide screens, above it on phones (where
 * the map waits behind "Show map"). The map comes first in the page's order.
 */
export function ResultsWithMap({
  results,
  first,
  children,
}: {
  results: SiteSearch["results"];
  first: number;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8">
      <aside aria-label="Map" className="lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:self-start">
        <ResultsMap results={results} first={first} />
      </aside>
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">{children}</div>
    </div>
  );
}
