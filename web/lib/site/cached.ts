// What the pages read, cached by Next with the page itself, so home, About, How search works
// and each place page are served without running a function (docs/PLAN.md 9.0). The
// default in-memory handler and the prerender only: never 'use cache: remote', whose
// Runtime Cache the Vercel account's other sites share. Kept for an hour (Next's "hours"
// profile), so after a refresh or a rollback no page shows the old live version for more
// than about an hour (docs/RUNBOOK.md, "Rolling back"); a failed read is kept for minutes,
// so an asleep database isn't remembered. No search engine here: the footer is on every
// page (decision 8.5).

import { cacheLife, cacheTag } from "next/cache";

import { ratingTag, type RatingSummary } from "@/lib/api/ratings";

import { loadCities, loadPlace, loadRatings, type PlaceState } from "./data";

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

/**
 * Visitor rating summaries for these places (decision F.25), kept for an hour under one tag per
 * place, which a new rating on it expires at once (app/api/v1/ratings/route.ts), so the place
 * page and any search page listing it show the new count on their next view. Null when they
 * can't be read, kept for minutes.
 */
export async function cachedRatings(keys: string[]): Promise<Record<string, RatingSummary> | null> {
  "use cache";
  cacheTag("live-version", ...keys.map(ratingTag));
  const ratings = await loadRatings(keys);
  if (ratings) cacheLife("hours");
  else cacheLife("minutes");
  return ratings;
}
