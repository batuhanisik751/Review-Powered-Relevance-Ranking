// What the site's server pages read. They call the same functions the route handlers
// call, not the API over HTTP, and turn errors into page states with the API's own rules
// (lib/api/errors.ts).

import { cache } from "react";

import metricsJson from "@/data/metrics.json";
import { cities, type CityView } from "@/lib/api/cities";
import { apiErrorFor } from "@/lib/api/errors";
import { isPlaceKey, keyFromPath, place, type PlaceView } from "@/lib/api/place";
import { searchFromQuery } from "@/lib/api/schemas";
import { type SiteSearch, withVoteTokens } from "@/lib/api/vote";
import { errorLogLine, getPool } from "@/lib/db";
import { search, type SearchDeps } from "@/lib/search/search";

import { MAX_PAGES, PAGE_SIZE } from "./limits";
import { keyFromSegments, sitePlacePath } from "./paths";

export { PAGE_SIZE } from "./limits";
export type { SiteSearch } from "@/lib/api/vote";

export type SearchState =
  | { kind: "blank" }
  | { kind: "results"; res: SiteSearch; page: number; pages: number }
  | { kind: "notice"; res: SiteSearch }
  | { kind: "resting" }
  | { kind: "invalid"; message: string };

export type PlaceState =
  | { kind: "place"; place: PlaceView }
  | { kind: "moved"; to: string }
  | { kind: "missing" }
  | { kind: "resting" };

type Params = Record<string, string | string[] | undefined>;
type Deps = Pick<SearchDeps, "db" | "embed">;

/** Resting for an asleep database or an index being built; invalid for bad input. */
function stateFor(err: unknown): { kind: "resting" } | { kind: "invalid"; message: string } {
  const e = apiErrorFor(err);
  if (e.code === "db_unavailable" || e.code === "index_not_ready") {
    if (e.code === "db_unavailable") console.error("site:", e.code, errorLogLine(err));
    return { kind: "resting" };
  }
  if (e.status === 400 || e.status === 422) return { kind: "invalid", message: e.message };
  throw err;
}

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

// One lookup per request: the page and its metadata both ask.
const livePlace = cache((key: string) => place(getPool(), key));

/** A place page's state from its path segments. */
export async function loadPlace(segments: string[], deps: Pick<Deps, "db"> = {}): Promise<PlaceState> {
  const key = keyFromSegments(segments);
  if (!isPlaceKey(key)) return { kind: "missing" };
  try {
    const found = deps.db ? await place(deps.db, key) : await livePlace(key);
    if (!found) return { kind: "missing" };
    if ("redirectTo" in found) return { kind: "moved", to: sitePlacePath(keyFromPath(found.redirectTo)) };
    return { kind: "place", place: found };
  } catch (err) {
    const state = stateFor(err);
    return state.kind === "resting" ? state : { kind: "missing" };
  }
}

/** The supported cities, or null when they can't be read; the footer and form do without. */
export async function loadCities(deps: Pick<Deps, "db"> = {}): Promise<CityView[] | null> {
  try {
    return (await cities(deps.db ?? getPool())).cities;
  } catch (err) {
    const e = apiErrorFor(err);
    console.error("site:", e.code, errorLogLine(err));
    return null;
  }
}

export type MetricValue = { mean: number | null; ciLow: number | null; ciHigh: number | null; n: number };
export type SplitMetrics = {
  split: string;
  createdAt: string | null;
  gitSha: string;
  indexVersion: number | null;
  queries: number;
  baseline: string;
  systems: { system: string; metrics: Record<string, MetricValue> }[];
  byIntent?: { intent: string; queries: number; systems: Record<string, number | null> }[];
  worst?: { queryId: string; text: string; ndcg10: number }[];
};
export type Metrics = { status: "pending" } | { status: "ready"; splits: Record<string, SplitMetrics> };

/** The eval's results (web/data/metrics.json, written by `engine eval run`). */
export function loadMetrics(): Metrics {
  return metricsJson as unknown as Metrics;
}
