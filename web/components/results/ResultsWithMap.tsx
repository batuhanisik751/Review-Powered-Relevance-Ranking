import type { ReactNode } from "react";

import { ResultsMap } from "@/components/map/ResultsMap";
import type { SiteSearch } from "@/lib/site/data";

/**
 * The list (children) with its map: beside it on wide screens, after the list in the
 * page's order; above it on phones, where the map waits behind "Show map". ResultsMap
 * renders the one placement that fits the screen, and neither without JavaScript.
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
      <ResultsMap results={results} first={first} layout="phone" />
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">{children}</div>
      <ResultsMap results={results} first={first} layout="wide" />
    </div>
  );
}
