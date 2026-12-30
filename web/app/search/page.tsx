import type { Metadata } from "next";
import { io } from "next/cache";

import { HintLines } from "@/components/results/HintLines";
import { NearStation } from "@/components/results/NearStation";
import { Pager } from "@/components/results/Pager";
import { ResultCard } from "@/components/results/ResultCard";
import { ResultsWithMap } from "@/components/results/ResultsWithMap";
import { SearchStates } from "@/components/results/SearchStates";
import { StatusLine } from "@/components/results/StatusLine";
import { Examples } from "@/components/search/Examples";
import { FilterBar } from "@/components/search/FilterBar";
import { SearchForm } from "@/components/search/SearchForm";
import { UseMyLocation } from "@/components/search/UseMyLocation";
import { holidayAt } from "@/lib/hours";
import { askedAttributes, FEATURES } from "@/lib/search/features";
import { cachedRatings } from "@/lib/site/cached";
import { SITE_CITIES } from "@/lib/site/cities";
import { PAGE_SIZE } from "@/lib/site/data";
import { loadSearch } from "@/lib/site/search-data";
import { featuresFrom, searchPath } from "@/lib/site/search-path";

// Results render per request and the page arrives whole: a loading boundary would stream
// them in behind a placeholder that only scripts swap out, so without JavaScript the
// visitor would see "Searching…" for ever. The form's button shows the pending search.
export const instant = false;

function one(v: string | string[] | undefined): string | undefined {
  return typeof v === "string" ? v : undefined;
}

export async function generateMetadata({ searchParams }: PageProps<"/search">): Promise<Metadata> {
  const q = one((await searchParams).q)?.trim();
  // Result pages stay out of search engines: there is one per query, and each costs a search.
  return { title: q ? `“${q}”` : "Search", robots: { index: false } };
}

export default async function SearchPage({ searchParams }: PageProps<"/search">) {
  const params = await searchParams;
  await io(); // what follows reads the clock, which Next allows only while answering a request
  const state = await loadSearch(params);
  const q = one(params.q) ?? "";
  const city = one(params.city);
  const filters = {
    has: featuresFrom(one(params.has)).filter((f) => FEATURES.includes(f)),
    open: one(params.open) === "now",
  };
  const holiday = holidayAt(new Date());
  // Names the search form for FilterBar's hidden field, and tells UseMyLocation a new search from
  // the same one: Next keeps the page's client state when only the address's parameters change.
  const address = searchPath({ q, city, ...filters, page: state.kind === "results" ? state.page : 1 });
  const first = state.kind === "results" ? (state.page - 1) * PAGE_SIZE + 1 : 1;
  // Read beside the search, not with it: a new rating expires these at once (decision F.25),
  // while the search itself is kept for an hour.
  const ratings = state.kind === "results" ? await cachedRatings(state.res.results.map((r) => r.key)) : null;
  return (
    <div className="space-y-6">
      <h1 className="sr-only">{q.trim() ? `Search results for ${q.trim()}` : "Search"}</h1>
      <SearchForm q={q} city={city} cities={SITE_CITIES} id={address} />
      {state.kind === "results" ? (
        <UseMyLocation
          q={q}
          city={city}
          filters={filters}
          openAt={state.res.openAt}
          holiday={holiday}
          address={address}
          area={state.res.parsed.area}
        >
          <div className="space-y-6">
            <StatusLine state={state} />
            <NearStation station={state.res.parsed.station} />
            <HintLines res={state.res} />
            <ResultsWithMap results={state.res.results} first={first}>
              <ol start={first} className="space-y-3">
                {state.res.results.map((r, i) => (
                  <li key={r.key} id={`result-${first + i}`}>
                    <ResultCard
                      result={r}
                      rank={first + i}
                      asked={askedAttributes(state.res)}
                      q={state.res.query}
                      scoring={state.res.scoring}
                      rating={ratings ? (ratings[r.key] ?? null) : null}
                      from={state.res.parsed.station?.name}
                    />
                  </li>
                ))}
              </ol>
              <Pager q={q} city={city} {...filters} page={state.page} pages={state.pages} />
            </ResultsWithMap>
          </div>
        </UseMyLocation>
      ) : (
        <>
          {/* So a filter that left nothing can be taken off. */}
          {(filters.open || filters.has.length > 0) && (state.kind === "notice" || state.kind === "resting") && (
            <FilterBar
              q={q}
              city={city}
              on={filters}
              formId={address}
              openAt={state.kind === "notice" ? state.res.openAt : null}
              holiday={holiday}
            />
          )}
          <StatusLine state={state} />
          {state.kind === "notice" && <HintLines res={state.res} />}
          <SearchStates state={state} />
        </>
      )}
      {state.kind === "blank" && <Examples />}
    </div>
  );
}
