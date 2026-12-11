// The search page's loader, apart from data.ts so that only the routes that search load
// the search engine and the embedding code (decision 8.5).

import { cacheLife } from "next/cache";

import { searchFromQuery } from "@/lib/api/schemas";
import { type SiteSearch, withVoteTokens } from "@/lib/api/vote";
import { getPool } from "@/lib/db";
import { search } from "@/lib/search/search";

import { type Deps, stateFor } from "./data";
import { MAX_PAGES, PAGE_SIZE } from "./limits";

export type SearchState =
  | { kind: "blank" }
  | { kind: "results"; res: SiteSearch; page: number; pages: number }
  | { kind: "notice"; res: SiteSearch }
  | { kind: "resting" }
  | { kind: "invalid"; message: string };

type Params = Record<string, string | string[] | undefined>;

/** A search page's state from its URL's q, city and page (other params are ignored). The
 * site's pages read results through cachedSearch; tests pass their own database. */
export async function loadSearch(params: Params, deps: Deps = {}): Promise<SearchState> {
  const { q, city, page } = params;
  if ([q, city, page].some(Array.isArray)) {
    return { kind: "invalid", message: "Each of q, city and page can appear once in the address." };
  }
  if (typeof q !== "string" || q.trim() === "") return { kind: "blank" };
  let pageNo = 1;
  if (page !== undefined) {
    if (!/^[1-9]\d*$/.test(page as string) || Number(page) > MAX_PAGES) {
      return { kind: "invalid", message: `The page must be a whole number from 1 to ${MAX_PAGES}.` };
    }
    pageNo = Number(page);
  }
  const theCity = typeof city === "string" && city !== "" ? city : undefined;
  return deps.db ? searchState(q, theCity, pageNo, deps) : cachedSearch(q, theCity, pageNo);
}

/** One search, kept in this server's memory for an hour, so the same search again neither
 * runs the model nor counts against the day's budget (docs/PLAN.md 9.0): for 5 minutes
 * when it fell back to keywords, and a minute while the database rests. The default
 * in-memory handler only, never 'use cache: remote' (the Vercel account's other sites
 * share its Runtime Cache). */
export async function cachedSearch(q: string, city: string | undefined, page: number): Promise<SearchState> {
  "use cache";
  const state = await searchState(q, city, page, {});
  const degraded = (state.kind === "results" || state.kind === "notice") && state.res.hints.includes("lexical_only");
  if (state.kind === "resting") cacheLife("seconds");
  else if (degraded) cacheLife("minutes");
  else cacheLife("hours");
  return state;
}

async function searchState(q: string, city: string | undefined, pageNo: number, deps: Deps): Promise<SearchState> {
  const query = new URLSearchParams({ q, limit: String(PAGE_SIZE), offset: String((pageNo - 1) * PAGE_SIZE) });
  if (city) query.set("city", city);
  let res: SiteSearch;
  try {
    res = withVoteTokens(await search(searchFromQuery(query, false), { db: deps.db ?? getPool(), embed: deps.embed }));
  } catch (err) {
    return stateFor(err);
  }
  if (res.notice) return { kind: "notice", res };
  const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(res.total / PAGE_SIZE)));
  if (pageNo > pages) {
    const has = pages === 1 ? "1 page" : `${pages} pages`;
    return { kind: "invalid", message: `There is no page ${pageNo} for this search. It has ${has}.` };
  }
  return { kind: "results", res, page: pageNo, pages };
}
