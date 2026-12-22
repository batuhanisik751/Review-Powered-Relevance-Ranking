import { SiteLink } from "@/components/site/SiteLink";
import type { ReactNode } from "react";

import type { SearchState } from "@/lib/site/data";
import { formatList } from "@/lib/site/format";

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-labelledby="search-state" className="space-y-2 border-l-2 border-accent py-1 pl-4">
      <h2 id="search-state" className="text-lg">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The panel for a search that has no results to list: notices, bad addresses, resting. */
export function SearchStates({ state }: { state: SearchState }) {
  switch (state.kind) {
    case "blank":
    case "results":
      return null;
    case "resting":
      return (
        <Panel title="Search is resting">
          <p>Search can&apos;t answer right now. Try again in a moment.</p>
        </Panel>
      );
    case "invalid":
      return (
        <Panel title="This search address doesn't work">
          <p>{state.message}</p>
          <p>
            <SiteLink href="/">Start a new search</SiteLink>
          </p>
        </Panel>
      );
    case "notice": {
      const { notice, supportedCities, filters = [] } = state.res; // an older answer has no filters
      if (notice?.code === "city_not_covered") {
        return (
          <Panel title="Not covered yet">
            <p>{notice.message}</p>
            <p className="text-muted">Cities search covers: {formatList(supportedCities.map((c) => c.name))}.</p>
          </Panel>
        );
      }
      if (notice?.code === "no_matches") {
        return (
          <Panel title="No matches">
            <p>{notice.message}</p>
            {filters.length === 0 && (
              <p className="text-muted">Try fewer words, or name a dish or a kind of place.</p>
            )}
          </Panel>
        );
      }
      return (
        <Panel title="Add a word">
          <p>{notice?.message}</p>
        </Panel>
      );
    }
  }
}
