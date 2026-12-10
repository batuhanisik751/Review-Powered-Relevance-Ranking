// The search page's loader, apart from data.ts so that only the routes that search load
// the search engine and the embedding code (decision 8.5).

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

/** A search page's state from its URL's q, city and page (other params are ignored). */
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
  const query = new URLSearchParams({ q, limit: String(PAGE_SIZE), offset: String((pageNo - 1) * PAGE_SIZE) });
  if (typeof city === "string" && city !== "") query.set("city", city);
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
