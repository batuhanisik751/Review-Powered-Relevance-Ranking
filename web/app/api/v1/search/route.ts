import type { NextRequest } from "next/server";

import { CDN_HOUR, NO_STORE } from "@/lib/api/cache";
import { apiJson, errorResponse, otherMethods } from "@/lib/api/errors";
import { readJson, searchFromBody, searchFromQuery } from "@/lib/api/schemas";
import { voteToken } from "@/lib/api/vote";
import { search } from "@/lib/search/search";
import type { SearchResponse } from "@/lib/search/types";

// GET  /api/v1/search?q=&city=&limit=&offset=          a search without a location
// POST /api/v1/search {q, city?, lat?, lon?, radius_km?, limit?, offset?}
// A location only ever comes in a POST body, so it never sits in a URL, a log or a cache
// (decision 6.3). With EVAL_MODE=1 (the eval harness only) both also take mode, weights
// and indexVersion (a live, building or experiment version id). docs/API.md has the rest.

const evalMode = () => process.env.EVAL_MODE === "1";

/** GET answers are cached by the CDN, except eval-mode and degraded (keyword-only) ones. */
function cacheFor(res: SearchResponse): string {
  return evalMode() || res.hints.includes("lexical_only") ? NO_STORE : CDN_HOUR;
}

/** Each result with the token a vote on it must send back (POST /feedback). */
function withVoteTokens(res: SearchResponse) {
  return { ...res, results: res.results.map((r) => ({ ...r, voteToken: voteToken(res.query, r.key) })) };
}

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const res = await search(searchFromQuery(request.nextUrl.searchParams, evalMode()));
    return apiJson(withVoteTokens(res), { cache: cacheFor(res) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    return apiJson(withVoteTokens(await search(searchFromBody(await readJson(request), evalMode()))));
  } catch (err) {
    return errorResponse(err);
  }
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { PUT, PATCH, DELETE, OPTIONS } = otherMethods(["GET", "POST"]);
