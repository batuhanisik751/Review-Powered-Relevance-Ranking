import type { NextRequest } from "next/server";

import { CDN_HOUR, NO_STORE } from "@/lib/api/cache";
import { ApiError, apiJson, errorResponse, otherMethods } from "@/lib/api/errors";
import { keyFromPath, place } from "@/lib/api/place";
import { NO_RATINGS, ratingSummaries, type RatingSummary } from "@/lib/api/ratings";
import { checkParams } from "@/lib/api/schemas";
import { errorLogLine, getPool } from "@/lib/db";

// GET /api/v1/places/{key}, for example /api/v1/places/osm:node/123. Keys are stable
// across refreshes (ids are not). A key merged into another place redirects to it.
export async function GET(request: NextRequest): Promise<Response> {
  try {
    checkParams(request.nextUrl.searchParams, [], "GET /places/{key}");
    const db = getPool();
    const found = await place(db, keyFromPath(request.nextUrl.pathname));
    if (!found) throw new ApiError(404, "not_found", "No place has that key.");
    if ("redirectTo" in found) {
      return new Response(null, {
        status: 308,
        headers: { Location: found.redirectTo, "Cache-Control": NO_STORE },
      });
    }
    // The visitors' ratings (decision F.25), as of this answer, which the CDN keeps for an hour;
    // null when they can't be read, rather than failing the whole place.
    let visitorRating: RatingSummary | null = null;
    try {
      visitorRating = (await ratingSummaries(db, found.indexVersion, [found.key])).get(found.key) ?? NO_RATINGS;
    } catch (err) {
      console.error("api: ratings unreadable:", errorLogLine(err));
    }
    return apiJson({ ...found, visitorRating }, { cache: CDN_HOUR });
  } catch (err) {
    return errorResponse(err);
  }
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { POST, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["GET"]);
