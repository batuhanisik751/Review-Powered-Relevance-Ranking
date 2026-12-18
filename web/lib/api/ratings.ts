import type { Pool } from "pg";
import { z } from "zod";

import usage from "../../../config/usage.json";

import { liveVersion } from "@/lib/db";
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
 *  (app/api/v1/ratings/route.ts, web/lib/site/cached.ts). Tags hold at most 256 characters, and
 *  a key at most 200. */
export function ratingTag(key: string): string {
  return `rating:${key}`;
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
 * into) and return that place's new summary. Refused once the table holds `total` ratings, or
 * `perDay` came in across the site in the last 24 hours, or `perPlace` on this place.
 */
export async function recordRating(
  db: Pool,
  input: RatingInput,
  {
    perDay = RATINGS_PER_DAY,
    perPlace = RATINGS_PER_PLACE_PER_DAY,
    total = RATINGS_MAX_ROWS,
  }: { perDay?: number; perPlace?: number; total?: number } = {},
): Promise<{ key: string; summary: RatingSummary }> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  const found = await resolvePlace(db, live.id, input.place);
  if (!found) throw new ApiError(422, "unknown_place", "No place has that key.");
  // One statement, so the counts and the insert see the same table (a few ratings sent
  // together may pass a limit together; that's fine).
  const { rows } = await db.query<{ total: string; today: string; place_today: string; added: string }>(
    `with counts as (
       select count(*) as total,
              count(*) filter (where created_at > now() - interval '1 day') as today,
              count(*) filter (where created_at > now() - interval '1 day' and place_key = $1) as place_today
       from place_rating
     ), added as (
       insert into place_rating (place_key, stars)
       select $1, $2 from counts where total < $3 and today < $4 and place_today < $5
       returning 1
     )
     select total, today, place_today, (select count(*) from added) as added from counts`,
    [found.key, input.stars, total, perDay, perPlace],
  );
  const row = rows[0];
  if (Number(row.added) === 0) {
    let message = "Ratings are full for now.";
    if (Number(row.today) >= perDay) message = "Ratings are paused for today.";
    else if (Number(row.place_today) >= perPlace) message = "This place has had all the ratings it can take today.";
    throw new ApiError(503, "ratings_full", message);
  }
  const summary = (await ratingSummaries(db, live.id, [found.key])).get(found.key) ?? NO_RATINGS;
  return { key: found.key, summary };
}

/**
 * Each key's summary in the given index version: the ratings stored under the place's own key
 * or any of its sources' keys (source:id), each counted once, so a place keeps its ratings
 * across refreshes while one of its sources remains. A key that isn't a place has none.
 */
export async function ratingSummaries(db: Pool, version: number, keys: string[]): Promise<Map<string, RatingSummary>> {
  const out = new Map<string, RatingSummary>(keys.map((k) => [k, NO_RATINGS]));
  if (keys.length === 0) return out;
  const { rows } = await db.query<{ asked: string; count: number; average: number | null }>(
    `with places as (
       select p.key as asked, p.id from place p where p.index_version = $1 and p.key = any($2)
     ), keys as (
       select asked, asked as k from places
       union
       select pl.asked, ps.source_id || ':' || ps.source_place_id
       from places pl join place_source ps on ps.place_id = pl.id and ps.index_version = $1
     )
     select k.asked, count(r.id)::int as count, avg(r.stars)::float8 as average
     from keys k join place_rating r on r.place_key = k.k
     group by k.asked`,
    [version, keys],
  );
  for (const r of rows) out.set(r.asked, { count: r.count, average: r.average });
  return out;
}
