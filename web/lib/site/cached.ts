// What the pages read, cached by Next with the page itself, so home, About, How search works,
// the neighborhoods and each place page are served without running a function (docs/PLAN.md 9.0). The
// default in-memory handler and the prerender only: never 'use cache: remote', whose
// Runtime Cache the Vercel account's other sites share. Kept for an hour (Next's "hours"
// profile), so after a refresh or a rollback no page shows the old live version for more
// than about an hour (docs/RUNBOOK.md, "Rolling back"); a failed read is kept for minutes,
// so an asleep database isn't remembered. No search engine here: the footer is on every
// page (decision 8.5).

import { cacheLife, cacheTag } from "next/cache";

import { ratingTag, type RatingSummary } from "@/lib/api/ratings";

import { type AreaListState, type AreaState, loadArea, loadAreaCounts, loadAreaList } from "./area-data";
import { loadCities, loadPlace, loadRatings, type PlaceState } from "./data";
import { loadSimilar, type SimilarPlace } from "./similar-data";

/** The live index's data dates for the footer, or null when they can't be read. */
export async function footerDates(): Promise<Record<string, string> | null> {
  "use cache";
  cacheTag("live-version");
  const cities = await loadCities();
  if (cities) cacheLife("hours");
  else cacheLife("minutes");
  return cities?.[0]?.dataAsOf ?? null;
}

/** A place page's state, kept with the page for an hour (minutes while the database rests). */
export async function cachedPlace(segments: string[]): Promise<PlaceState> {
  "use cache";
  cacheTag("live-version");
  const state = await loadPlace(segments);
  if (state.kind === "resting") cacheLife("minutes");
  else cacheLife("hours");
  return state;
}

/** The places most like this one (decision F.40), or null. */
export async function cachedSimilar(key: string): Promise<SimilarPlace[] | null> {
  "use cache";
  cacheTag("live-version");
  const places = await loadSimilar(key);
  if (places) cacheLife("hours");
  else cacheLife("minutes");
  return places;
}

/** How many places each neighborhood and town has (decision F.32), or null. */
export async function cachedAreaCounts(): Promise<Record<string, number> | null> {
  "use cache";
  cacheTag("live-version");
  const counts = await loadAreaCounts();
  if (counts) cacheLife("hours");
  else cacheLife("minutes");
  return counts;
}

/** A neighborhood's page, kept as a place's is. */
export async function cachedArea(slug: string): Promise<AreaState> {
  "use cache";
  cacheTag("live-version");
  const state = await loadArea(slug);
  if (state.kind === "resting") cacheLife("minutes");
  else cacheLife("hours");
  return state;
}

/** A page of one of a neighborhood's lists. */
export async function cachedAreaList(slug: string, list: string, page: number): Promise<AreaListState> {
  "use cache";
  cacheTag("live-version");
  const state = await loadAreaList(slug, list, page);
  if (state.kind === "resting") cacheLife("minutes");
  else cacheLife("hours");
  return state;
}

/**
 * How long rating summaries are kept (seconds). Next's own cache tracks tags on each server
 * separately (the shipped 16.5.1 docs, "Distributed Tag Coordination"), so a rating's expired tag
 * reaches only the server that took it; others catch up once this runs out: re-read in the
 * background after a minute, and never served more than five minutes old.
 */
export const RATINGS_CACHE_LIFE = { stale: 30, revalidate: 60, expire: 300 };

/**
 * Visitor rating summaries for these places (decision F.25), under one tag per place, which a new
 * rating on it expires at once on the server that took it (app/api/v1/ratings/route.ts); others
 * show it within about a minute (RATINGS_CACHE_LIFE). Null when they can't be read, kept for
 * minutes.
 */
export async function cachedRatings(keys: string[]): Promise<Record<string, RatingSummary> | null> {
  "use cache";
  cacheTag("live-version", ...keys.map(ratingTag));
  const ratings = await loadRatings(keys);
  if (ratings) cacheLife(RATINGS_CACHE_LIFE);
  else cacheLife("minutes");
  return ratings;
}
