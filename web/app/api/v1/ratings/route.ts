import { revalidateTag } from "next/cache";
import type { NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/cache";
import { apiJson, errorResponse, otherMethods } from "@/lib/api/errors";
import { ratingFromBody, ratingTag, recordRating } from "@/lib/api/ratings";
import { readJson } from "@/lib/api/schemas";
import { getPool } from "@/lib/db";

// Visitor ratings (decision F.25). Only the place, its sources' keys, the stars and the time are
// stored. Summaries come with places and with search results, not from a GET here: a GET naming
// the places near a visitor would put a sign of their location in a URL (decisions 6.2 and 6.3).

// POST /api/v1/ratings {place, stars: 1 to 5} -> 200 {place, visitorRating} (null when the new
// summary can't be read; the rating is saved). The place's summary is expired at once (Next's
// route-handler form, from the 16.5.1 docs), so pages showing it recompute it on their next view.
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const { key, summary } = await recordRating(getPool(), ratingFromBody(await readJson(request)));
    revalidateTag(ratingTag(key), { expire: 0 });
    return apiJson({ place: key, visitorRating: summary }, { cache: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { GET, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["POST"]);
