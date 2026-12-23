import type { Metadata } from "next";

import { AreaIndex } from "@/components/area/AreaIndex";
import { cachedAreaCounts } from "@/lib/site/cached";

// Served whole from the build or the cache, never by running a function per visit (docs/PLAN.md
// 9.0): the build fails if anything here reads uncached data.
export const ensureStatic = "navigation";

export const metadata: Metadata = {
  title: "Neighborhoods and towns",
  description: "Places to eat and drink in each of Boston's neighborhoods and the towns around it.",
};

export default async function NeighborhoodsPage() {
  const counts = await cachedAreaCounts();
  return (
    <div className="space-y-10 pt-4 sm:pt-8">
      <div className="max-w-3xl space-y-4">
        <h1 className="text-3xl leading-tight sm:text-4xl">Neighborhoods and towns</h1>
        <p className="text-muted">Pick one to see its places to eat and drink, on a map and by kind.</p>
      </div>
      <AreaIndex counts={counts} />
    </div>
  );
}
