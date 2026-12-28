import type { NextRequest } from "next/server";

import { CDN_FIVE_MIN, CDN_HOUR, CDN_MINUTE, NO_STORE } from "@/lib/api/cache";
import { apiJson, errorResponse, otherMethods } from "@/lib/api/errors";
import { withVisitorRatings } from "@/lib/api/ratings";
import { readJson, searchFromBody, searchFromQuery } from "@/lib/api/schemas";
import { withVoteTokens } from "@/lib/api/vote";
import { getPool } from "@/lib/db";
import { search } from "@/lib/search/search";
import type { SearchResponse } from "@/lib/search/types";

// GET  /api/v1/search?q=&city=&has=&open=now&limit=&offset=          a search without a location
// POST /api/v1/search {q, city?, has?, open?, lat?, lon?, radius_km?, prefer?, limit?, offset?}
// A location only ever comes in a POST body, so it never sits in a URL, a log or a cache
// (decision 6.3). With EVAL_MODE=1 (the eval harness only) both also take mode, weights
// and indexVersion (a live, building or experiment version id). docs/API.md has the rest.

const evalMode = () => process.env.EVAL_MODE === "1";

/** GET answers are cached by the CDN for an hour; keyword-only ones for 5 minutes; ones about places
 * open now for a minute; eval-mode ones never. */
function cacheFor(res: SearchResponse): string {
  if (evalMode()) return NO_STORE;
  if (res.openAt !== null) return CDN_MINUTE;
  return res.hints.includes("lexical_only") ? CDN_FIVE_MIN : CDN_HOUR;
}

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const res = await search(searchFromQuery(request.nextUrl.searchParams, evalMode()));
    return apiJson(await withVisitorRatings(getPool(), withVoteTokens(res)), { cache: cacheFor(res) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const res = await search(searchFromBody(await readJson(request), evalMode()));
    // Each result's visitor rating comes with the answer (decision F.25), so the browser needn't
    // ask again with a URL naming the places near the visitor.
    return apiJson(await withVisitorRatings(getPool(), withVoteTokens(res)));
  } catch (err) {
    return errorResponse(err);
  }
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { PUT, PATCH, DELETE, OPTIONS } = otherMethods(["GET", "POST"]);
