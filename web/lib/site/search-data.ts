// The search page's loader, apart from data.ts so that only the routes that search load
// the search engine and the embedding code (decision 8.5).

import { cacheLife } from "next/cache";

import { searchFromQuery } from "@/lib/api/schemas";
import { type SiteSearch, withVoteTokens } from "@/lib/api/vote";
import { getPool } from "@/lib/db";
import { quarterOf } from "@/lib/hours";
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

/** What a search page asks for; `openAt`, when only places open then, a quarter hour of the week. */
type Asked = { q: string; city?: string; has?: string[]; openAt?: number; page: number };

/** A search page's state from its URL's q, city, has, open and page (other params are ignored).
 * The site's pages read results through cachedSearch; tests pass their own database. */
export async function loadSearch(
  params: Params,
  deps: Deps = {},
): Promise<SearchState> {
  const { q, city, has, open, page } = params;
  if ([q, city, has, open, page].some(Array.isArray)) {
    return {
      kind: "invalid",
      message: "Each of q, city, has, open and page can appear once in the address.",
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
  if (open && open !== "now") return { kind: "invalid", message: 'open takes only "now".' };
  // The time is part of what is asked, so an answer kept from before is never for another quarter hour.
  const openAt = open ? quarterOf(new Date()) : undefined;
  const theCity = typeof city === "string" && city !== "" ? city : undefined;
  // Sorted, and each once, so every way to write the same filters is one search in the cache.
  const features = featuresFrom(has as string | undefined);
  return deps.db
    ? (await searchOutcome({ q, city: theCity, has: features, openAt, page: pageNo }, deps)).state
    : cachedSearch(q, theCity, features.join(","), openAt, pageNo);
}

/** One search, kept in this server's memory for an hour, so the same search again neither
 * runs the model nor counts against the day's budget (docs/PLAN.md 9.0): for 5 minutes
 * when it fell back to keywords or was for places open now, and a minute while the database
 * rests. The default in-memory handler only, never 'use cache: remote' (the Vercel account's other sites
 * share its Runtime Cache). */
export async function cachedSearch(
  q: string,
  city: string | undefined,
  has: string,
  openAt: number | undefined,
  page: number,
): Promise<SearchState> {
  "use cache";
  const outcome = await searchOutcome({ q, city, has: featuresFrom(has), openAt, page }, {});
  const life = searchLife(outcome);
  if (life === "seconds") cacheLife("seconds");
  else if (life === "minutes") cacheLife("minutes");
  else cacheLife("hours");
  return outcome.state;
}

/** A search page's state, and whether its answer was keyword-only or for places open now, whatever
 * the page shows: a keyword answer often ranks fewer places, so "there is no page 2" can be
 * keyword-only too. */
export type SearchOutcome = { state: SearchState; keywordOnly: boolean; openNow?: boolean };

/** How long the search page keeps an answer: a resting database for seconds, a keyword-only
 * answer for minutes (full search is back soon after the budget is), one for places open now for
 * minutes too (nobody asks for a past quarter hour), anything else an hour. */
export function searchLife({
  state,
  keywordOnly,
  openNow,
}: SearchOutcome): "seconds" | "minutes" | "hours" {
  if (state.kind === "resting") return "seconds";
  return keywordOnly || openNow ? "minutes" : "hours";
}

export async function searchOutcome({ q, city, has = [], openAt, page: pageNo }: Asked, deps: Deps): Promise<SearchOutcome> {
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
      await search({ ...searchFromQuery(query, false), openAt }, {
        db,
        embed: deps.embed,
        claim: deps.claim,
      }),
    );
  } catch (err) {
    return { state: stateFor(err), keywordOnly: false };
  }
  const keywordOnly = res.hints.includes("lexical_only");
  const openNow = res.openAt !== null;
  if (res.notice) return { state: { kind: "notice", res }, keywordOnly, openNow };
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
      openNow,
    };
  }
  return { state: { kind: "results", res, page: pageNo, pages }, keywordOnly, openNow };
}
