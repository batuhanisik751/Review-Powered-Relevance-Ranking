import type { Pool } from "pg";
import { z } from "zod";

import usage from "../../../config/usage.json";

import { errorLogLine, liveVersion } from "@/lib/db";
import { wholeNumber } from "@/lib/search/budget";
import { IndexNotReady } from "@/lib/search/errors";

import { ApiError } from "./errors";
import { isPlaceKey, MAX_KEY_CHARS, resolvePlace } from "./place";

// Visitor ratings (decision F.25): 1 to 5 stars on a place, from anyone, with no account. Only
// the place, the stars and the time are stored, nothing about the person rating, so one person
// can rate more than once; the daily limits bound that, with the firewall's per-address limit.

/** The most new ratings in any 24 hours across the site (config/usage.json). */
export const RATINGS_PER_DAY = wholeNumber("ratingsPerDay", usage.ratingsPerDay);
/** The most new ratings on one place in any 24 hours. */
export const RATINGS_PER_PLACE_PER_DAY = wholeNumber("ratingsPerPlacePerDay", usage.ratingsPerPlacePerDay);
/** The most ratings kept: far below the free database's room. */
export const RATINGS_MAX_ROWS = wholeNumber("ratingsMaxRows", usage.ratingsMaxRows);

export type Stars = 1 | 2 | 3 | 4 | 5;
export type RatingInput = { place: string; stars: Stars };
/** How many visitors rated a place, and their average (null when nobody has). */
export type RatingSummary = { count: number; average: number | null };

export const NO_RATINGS: RatingSummary = { count: 0, average: null };

/** The cache tag a place's rating summary is kept under: a new rating expires it at once
 *  (app/api/v1/ratings/route.ts, web/lib/site/cached.ts). The key is URL-encoded, since Vercel
 *  carries a page's tags in one comma-separated header and a Wikivoyage name can hold a comma. */
export function ratingTag(key: string): string {
  return `rating:${encodeURIComponent(key)}`;
}

const ratingBody = z.object(
  {
    place: z
      .string({ error: "place must be a place key" })
      .refine(isPlaceKey, `place must be a place key of 1 to ${MAX_KEY_CHARS} characters`),
    stars: z
      .number({ error: "stars must be a whole number from 1 to 5" })
      .int("stars must be a whole number from 1 to 5")
      .min(1, "stars must be a whole number from 1 to 5")
      .max(5, "stars must be a whole number from 1 to 5"),
  },
  { error: "the body must be a JSON object" },
);

/** The rating in a POST body; anything else sent along (a location, say) is dropped. */
export function ratingFromBody(body: unknown): RatingInput {
  const { place, stars } = ratingBody.parse(body);
  return { place, stars: stars as Stars };
}

/**
 * Store one rating on a place of the live version (a merged key counts for the place it went
 * into), with the place's key and all its sources' keys, and return that place's new summary
 * (null when it can't be read: the rating is saved all the same). Refused once the table holds
 * `total` ratings, or `perDay` came in across the site in the last 24 hours, or `perPlace` on
 * this place.
 */
export async function recordRating(
  db: Pool,
  input: RatingInput,
  {
    perDay = RATINGS_PER_DAY,
    perPlace = RATINGS_PER_PLACE_PER_DAY,
    total = RATINGS_MAX_ROWS,
  }: { perDay?: number; perPlace?: number; total?: number } = {},
): Promise<{ key: string; summary: RatingSummary | null }> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  const found = await resolvePlace(db, live.id, input.place);
  if (!found) throw new ApiError(422, "unknown_place", "No place has that key.");
  // One statement, so the counts and the insert see the same table (a few ratings sent
  // together may pass a limit together; that's fine).
  const { rows } = await db.query<{ total: string; today: string; place_today: string; added: string }>(
    `with keys as (
       select array_agg(distinct k) as source_keys from (
         select $1::text as k
         union all
         select source_id || ':' || source_place_id from place_source where place_id = $6 and index_version = $7
       ) x
     ), counts as (
       select count(*) as total,
              count(*) filter (where created_at > now() - interval '1 day') as today,
              count(*) filter (where created_at > now() - interval '1 day' and place_key = $1) as place_today
       from place_rating
     ), added as (
       insert into place_rating (place_key, source_keys, stars)
       select $1, (select source_keys from keys), $2 from counts
       where total < $3 and today < $4 and place_today < $5
       returning 1
     )
     select total, today, place_today, (select count(*) from added) as added from counts`,
    [found.key, input.stars, total, perDay, perPlace, found.id, live.id],
  );
  const row = rows[0];
  if (Number(row.added) === 0) {
    let message = "Ratings are full for now.";
    if (Number(row.today) >= perDay) message = "Ratings are paused for today.";
    else if (Number(row.place_today) >= perPlace) message = "This place has had all the ratings it can take today.";
    throw new ApiError(503, "ratings_full", message);
  }
  try {
    return { key: found.key, summary: (await ratingSummaries(db, live.id, [found.key])).get(found.key) ?? NO_RATINGS };
  } catch (err) {
    console.error("api: rating saved, summary unreadable:", errorLogLine(err));
    return { key: found.key, summary: null };
  }
}

/**
 * Each key's summary in the given index version: the ratings that share any key with the place
 * (its own, or one of its sources', as source:id), each counted once, so a place keeps its
 * ratings across refreshes while one of the sources it had when rated remains. A key that isn't
 * a place has none.
 */
export async function ratingSummaries(db: Pool, version: number, keys: string[]): Promise<Map<string, RatingSummary>> {
  const out = new Map<string, RatingSummary>(keys.map((k) => [k, NO_RATINGS]));
  if (keys.length === 0) return out;
  const { rows } = await db.query<{ asked: string; count: number; average: number | null }>(
    `with places as (
       select p.key as asked, p.id from place p where p.index_version = $1 and p.key = any($2)
     ), keys as (
       select pl.asked, array_agg(distinct k.k) as keys
       from places pl
       cross join lateral (
         select pl.asked as k
         union all
         select ps.source_id || ':' || ps.source_place_id
         from place_source ps where ps.place_id = pl.id and ps.index_version = $1
       ) k
       group by pl.asked
     )
     select k.asked, count(r.id)::int as count, avg(r.stars)::float8 as average
     from keys k join place_rating r on r.source_keys && k.keys
     group by k.asked`,
    [version, keys],
  );
  for (const r of rows) out.set(r.asked, { count: r.count, average: r.average });
  return out;
}

/**
 * A search answer with each result's visitor rating summary, as of the answer (decision F.25),
 * so a list the browser renders itself needs no second request naming the places near the
 * visitor. Never fails the answer: when the summaries can't be read, each is null.
 */
export async function withVisitorRatings<T extends { indexVersion: number; results: { key: string }[] }>(
  db: Pool,
  res: T,
): Promise<Omit<T, "results"> & { results: (T["results"][number] & { visitorRating: RatingSummary | null })[] }> {
  let summaries: Map<string, RatingSummary> | null = null;
  try {
    summaries = await ratingSummaries(
      db,
      res.indexVersion,
      res.results.map((r) => r.key),
    );
  } catch (err) {
    console.error("api: ratings unreadable:", errorLogLine(err));
  }
  return {
    ...res,
    results: res.results.map((r) => ({ ...r, visitorRating: summaries ? (summaries.get(r.key) ?? NO_RATINGS) : null })),
  };
}
