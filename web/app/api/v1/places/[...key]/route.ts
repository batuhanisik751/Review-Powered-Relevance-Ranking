import type { NextRequest } from "next/server";

import { CDN_HOUR, NO_STORE } from "@/lib/api/cache";
import { ApiError, apiJson, errorResponse, otherMethods } from "@/lib/api/errors";
import { keyFromPath, place } from "@/lib/api/place";
import { checkParams } from "@/lib/api/schemas";
import { getPool } from "@/lib/db";

// GET /api/v1/places/{key}, for example /api/v1/places/osm:node/123. Keys are stable
// across refreshes (ids are not). A key merged into another place redirects to it.
export async function GET(request: NextRequest): Promise<Response> {
  try {
    checkParams(request.nextUrl.searchParams, [], "GET /places/{key}");
    const found = await place(getPool(), keyFromPath(request.nextUrl.pathname));
    if (!found) throw new ApiError(404, "not_found", "No place has that key.");
    if ("redirectTo" in found) {
      return new Response(null, {
        status: 308,
        headers: { Location: found.redirectTo, "Cache-Control": NO_STORE },
      });
    }
    return apiJson(found, { cache: CDN_HOUR });
  } catch (err) {
    return errorResponse(err);
  }
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { POST, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["GET"]);
