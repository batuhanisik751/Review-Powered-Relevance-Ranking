import type { Metadata } from "next";

import { HintLines } from "@/components/results/HintLines";
import { Pager } from "@/components/results/Pager";
import { ResultCard } from "@/components/results/ResultCard";
import { SearchStates } from "@/components/results/SearchStates";
import { StatusLine } from "@/components/results/StatusLine";
import { Examples } from "@/components/search/Examples";
import { SearchForm } from "@/components/search/SearchForm";
import { SITE_CITIES } from "@/lib/site/cities";
import { loadSearch, PAGE_SIZE } from "@/lib/site/data";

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
  return (
    <div className="space-y-6">
      <h1 className="sr-only">{q.trim() ? `Search results for ${q.trim()}` : "Search"}</h1>
      <SearchForm q={q} city={city} cities={SITE_CITIES} />
      <StatusLine state={state} />
      {(state.kind === "results" || state.kind === "notice") && <HintLines res={state.res} />}
      {state.kind === "results" ? (
        <>
          <ol start={first} className="divide-y divide-rule">
            {state.res.results.map((r, i) => (
              <li key={r.key} className="py-6">
                <ResultCard result={r} rank={first + i} asked={state.res.parsed.attributes} />
              </li>
            ))}
          </ol>
          <Pager q={q} city={city} page={state.page} pages={state.pages} />
        </>
      ) : (
        <SearchStates state={state} />
      )}
      {state.kind === "blank" && <Examples />}
    </div>
  );
}
