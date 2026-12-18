// What the site's server pages read. They call the same functions the route handlers
// call, not the API over HTTP, and turn errors into page states with the API's own rules
// (lib/api/errors.ts). The search page's loader is in search-data.ts: this module is
// read by the footer on every page, and must not load the search engine, or every
// function would carry transformers.js and the model files (decision 8.5).


import metricsJson from "@/data/metrics.json";
import { cities, type CityView } from "@/lib/api/cities";
import { apiErrorFor } from "@/lib/api/errors";
import { isPlaceKey, keyFromPath, place, type PlaceView } from "@/lib/api/place";
import { ratingSummaries, type RatingSummary } from "@/lib/api/ratings";
import { errorLogLine, getPool, liveVersion } from "@/lib/db";
import type { SearchDeps } from "@/lib/search/search";

import { keyFromSegments, sitePlacePath } from "./paths";

export { PAGE_SIZE } from "./limits";
export type { SiteSearch } from "@/lib/api/vote";
export type { SearchState } from "./search-data";

export type PlaceState =
  | { kind: "place"; place: PlaceView }
  | { kind: "moved"; to: string }
  | { kind: "missing" }
  | { kind: "resting" };

export type Deps = Pick<SearchDeps, "db" | "embed" | "claim">;

/** Resting for an asleep database or an index being built; invalid for bad input. */
export function stateFor(err: unknown): { kind: "resting" } | { kind: "invalid"; message: string } {
  const e = apiErrorFor(err);
  if (e.code === "db_unavailable" || e.code === "index_not_ready") {
    if (e.code === "db_unavailable") console.error("site:", e.code, errorLogLine(err));
    return { kind: "resting" };
  }
  if (e.status === 400 || e.status === 422) return { kind: "invalid", message: e.message };
  throw err;
}

/** The one key the place route is built with (Next needs one). No place has it: every real
 * key starts with its source, such as `overture:`. */
export const BUILD_PLACE_KEY = "not-a-place";

/** A place page's state from its path segments. The page reads it through cachedPlace
 * (cached.ts), which keeps it with the page. */
export async function loadPlace(segments: string[], deps: Pick<Deps, "db"> = {}): Promise<PlaceState> {
  const key = keyFromSegments(segments);
  if (key === BUILD_PLACE_KEY || !isPlaceKey(key)) return { kind: "missing" };
  try {
    const found = await place(deps.db ?? getPool(), key);
    if (!found) return { kind: "missing" };
    if ("redirectTo" in found) return { kind: "moved", to: sitePlacePath(keyFromPath(found.redirectTo)) };
    return { kind: "place", place: found };
  } catch (err) {
    const state = stateFor(err);
    return state.kind === "resting" ? state : { kind: "missing" };
  }
}

/** Each key's visitor rating summary in the live version (decision F.25), or null when they
 * can't be read: a page then shows no rating line rather than a wrong one. The pages read it
 * through cachedRatings (cached.ts), which a new rating expires. */
export async function loadRatings(
  keys: string[],
  deps: Pick<Deps, "db"> = {},
): Promise<Record<string, RatingSummary> | null> {
  if (keys.length === 0) return {};
  try {
    const db = deps.db ?? getPool();
    const live = await liveVersion(db);
    if (!live) return null;
    return Object.fromEntries(await ratingSummaries(db, live.id, keys));
  } catch (err) {
    console.error("site: ratings unreadable:", errorLogLine(err));
    return null;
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
