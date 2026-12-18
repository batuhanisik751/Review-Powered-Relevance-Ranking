import { revalidateTag } from "next/cache";
import type { NextRequest } from "next/server";

import { CDN_MINUTE, NO_STORE } from "@/lib/api/cache";
import { ApiError, apiJson, errorResponse, otherMethods } from "@/lib/api/errors";
import { isPlaceKey } from "@/lib/api/place";
import { ratingFromBody, ratingSummaries, ratingTag, recordRating } from "@/lib/api/ratings";
import { readJson } from "@/lib/api/schemas";
import { getPool, liveVersion } from "@/lib/db";
import { IndexNotReady } from "@/lib/search/errors";

// Visitor ratings (decision F.25). Only the place, the stars and the time are stored.

/** The most places one GET asks about: a page of search results. */
const MAX_PLACES = 20;

// POST /api/v1/ratings {place, stars: 1 to 5} -> 200 {place, visitorRating}. The place's summary
// is expired at once (Next's route-handler form, from the 16.5.1 docs), so the place page and
// any search page showing it recompute it on their next view.
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const { key, summary } = await recordRating(getPool(), ratingFromBody(await readJson(request)));
    revalidateTag(ratingTag(key), { expire: 0 });
    return apiJson({ place: key, visitorRating: summary }, { cache: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}

// GET /api/v1/ratings?place=KEY&place=KEY... (1 to 20) -> {ratings: {KEY: {count, average}}},
// cached by the CDN for a minute. A key that isn't a place of the live version has no ratings.
export async function GET(request: NextRequest): Promise<Response> {
  try {
    const params = request.nextUrl.searchParams;
    for (const name of new Set(params.keys())) {
      if (name !== "place") {
        throw new ApiError(422, "validation_failed", "Unknown parameter: GET /ratings takes place.");
      }
    }
    const keys = [...new Set(params.getAll("place"))];
    if (keys.length === 0 || keys.length > MAX_PLACES) {
      throw new ApiError(422, "validation_failed", `place: give 1 to ${MAX_PLACES} place keys.`);
    }
    if (!keys.every(isPlaceKey)) throw new ApiError(422, "validation_failed", "place must be a place key.");
    const db = getPool();
    const live = await liveVersion(db);
    if (!live) throw new IndexNotReady("no live index version yet");
    const summaries = await ratingSummaries(db, live.id, keys);
    return apiJson({ ratings: Object.fromEntries(summaries) }, { cache: CDN_MINUTE });
  } catch (err) {
    return errorResponse(err);
  }
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { PUT, PATCH, DELETE, OPTIONS } = otherMethods(["GET", "POST"]);
