// The search page's loader, apart from data.ts so that only the routes that search load
// the search engine and the embedding code (decision 8.5).

import { cacheLife } from "next/cache";

import { searchFromQuery } from "@/lib/api/schemas";
import { type SiteSearch, withVoteTokens } from "@/lib/api/vote";
import { getPool } from "@/lib/db";
import { search } from "@/lib/search/search";

import { type Deps, stateFor } from "./data";
import { MAX_PAGES, PAGE_SIZE } from "./limits";
import { featuresFrom } from "./search-path";

export type SearchState =
  | { kind: "blank" }
  | { kind: "results"; res: SiteSearch; page: number; pages: number }
  | { kind: "notice"; res: SiteSearch }
  | { kind: "resting" }
  | { kind: "invalid"; message: string };

type Params = Record<string, string | string[] | undefined>;

/** What a search page asks for. */
type Asked = { q: string; city?: string; has?: string[]; page: number };

/** A search page's state from its URL's q, city, has and page (other params are ignored). The
 * site's pages read results through cachedSearch; tests pass their own database. */
export async function loadSearch(
  params: Params,
  deps: Deps = {},
): Promise<SearchState> {
  const { q, city, has, page } = params;
  if ([q, city, has, page].some(Array.isArray)) {
    return {
      kind: "invalid",
      message: "Each of q, city, has and page can appear once in the address.",
    };
  }
  if (typeof q !== "string" || q.trim() === "") return { kind: "blank" };
  let pageNo = 1;
  if (page !== undefined) {
    if (!/^[1-9]\d*$/.test(page as string) || Number(page) > MAX_PAGES) {
      return {
        kind: "invalid",
        message: `The page must be a whole number from 1 to ${MAX_PAGES}.`,
      };
    }
    pageNo = Number(page);
  }
  const theCity = typeof city === "string" && city !== "" ? city : undefined;
  // Sorted, and each once, so every way to write the same filters is one search in the cache.
  const features = featuresFrom(has as string | undefined);
  return deps.db
    ? (await searchOutcome({ q, city: theCity, has: features, page: pageNo }, deps)).state
    : cachedSearch(q, theCity, features.join(","), pageNo);
}

/** One search, kept in this server's memory for an hour, so the same search again neither
 * runs the model nor counts against the day's budget (docs/PLAN.md 9.0): for 5 minutes
 * when it fell back to keywords, and a minute while the database rests. The default
 * in-memory handler only, never 'use cache: remote' (the Vercel account's other sites
 * share its Runtime Cache). */
export async function cachedSearch(
  q: string,
  city: string | undefined,
  has: string,
  page: number,
): Promise<SearchState> {
  "use cache";
  const outcome = await searchOutcome({ q, city, has: featuresFrom(has), page }, {});
  const life = searchLife(outcome);
  if (life === "seconds") cacheLife("seconds");
  else if (life === "minutes") cacheLife("minutes");
  else cacheLife("hours");
  return outcome.state;
}

/** A search page's state, and whether its answer was keyword-only, whatever the page shows:
 * a keyword answer often ranks fewer places, so "there is no page 2" can be keyword-only too. */
export type SearchOutcome = { state: SearchState; keywordOnly: boolean };

/** How long the search page keeps an answer: a resting database for seconds, a keyword-only
 * answer for minutes (full search is back soon after the budget is), anything else an hour. */
export function searchLife({
  state,
  keywordOnly,
}: SearchOutcome): "seconds" | "minutes" | "hours" {
  if (state.kind === "resting") return "seconds";
  return keywordOnly ? "minutes" : "hours";
}

export async function searchOutcome({ q, city, has = [], page: pageNo }: Asked, deps: Deps): Promise<SearchOutcome> {
  const query = new URLSearchParams({
    q,
    limit: String(PAGE_SIZE),
    offset: String((pageNo - 1) * PAGE_SIZE),
  });
  if (city) query.set("city", city);
  if (has.length > 0) query.set("has", has.join(","));
  let res: SiteSearch;
  try {
    const db = deps.db ?? getPool();
    res = withVoteTokens(
      await search(searchFromQuery(query, false), {
        db,
        embed: deps.embed,
        claim: deps.claim,
      }),
    );
  } catch (err) {
    return { state: stateFor(err), keywordOnly: false };
  }
  const keywordOnly = res.hints.includes("lexical_only");
  if (res.notice) return { state: { kind: "notice", res }, keywordOnly };
  const pages = Math.min(
    MAX_PAGES,
    Math.max(1, Math.ceil(res.total / PAGE_SIZE)),
  );
  if (pageNo > pages) {
    const has = pages === 1 ? "1 page" : `${pages} pages`;
    return {
      state: {
        kind: "invalid",
        message: `There is no page ${pageNo} for this search. It has ${has}.`,
      },
      keywordOnly,
    };
  }
  return { state: { kind: "results", res, page: pageNo, pages }, keywordOnly };
}
