import type { Metadata } from "next";

import { HintLines } from "@/components/results/HintLines";
import { Pager } from "@/components/results/Pager";
import { ResultCard } from "@/components/results/ResultCard";
import { ResultsWithMap } from "@/components/results/ResultsWithMap";
import { SearchStates } from "@/components/results/SearchStates";
import { StatusLine } from "@/components/results/StatusLine";
import { Examples } from "@/components/search/Examples";
import { SearchForm } from "@/components/search/SearchForm";
import { UseMyLocation } from "@/components/search/UseMyLocation";
import { cachedRatings } from "@/lib/site/cached";
import { SITE_CITIES } from "@/lib/site/cities";
import { PAGE_SIZE } from "@/lib/site/data";
import { loadSearch } from "@/lib/site/search-data";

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
  const state = await loadSearch(params);
  const q = one(params.q) ?? "";
  const city = one(params.city);
  const first = state.kind === "results" ? (state.page - 1) * PAGE_SIZE + 1 : 1;
  // Read beside the search, not with it: a new rating expires these at once (decision F.25),
  // while the search itself is kept for an hour.
  const ratings = state.kind === "results" ? await cachedRatings(state.res.results.map((r) => r.key)) : null;
  return (
    <div className="space-y-6">
      <h1 className="sr-only">{q.trim() ? `Search results for ${q.trim()}` : "Search"}</h1>
      <SearchForm q={q} city={city} cities={SITE_CITIES} />
      {state.kind === "results" ? (
        <UseMyLocation q={q} city={city} area={state.res.parsed.area}>
          <div className="space-y-6">
            <StatusLine state={state} />
            <HintLines res={state.res} />
            <ResultsWithMap results={state.res.results} first={first}>
              <ol start={first} className="space-y-3">
                {state.res.results.map((r, i) => (
                  <li key={r.key} id={`result-${first + i}`}>
                    <ResultCard
                      result={r}
                      rank={first + i}
                      asked={state.res.parsed.attributes}
                      q={state.res.query}
                      scoring={state.res.scoring}
                      rating={ratings ? (ratings[r.key] ?? null) : null}
                    />
                  </li>
                ))}
              </ol>
              <Pager q={q} city={city} page={state.page} pages={state.pages} />
            </ResultsWithMap>
          </div>
        </UseMyLocation>
      ) : (
        <>
          <StatusLine state={state} />
          {state.kind === "notice" && <HintLines res={state.res} />}
          <SearchStates state={state} />
        </>
      )}
      {state.kind === "blank" && <Examples />}
    </div>
  );
}
