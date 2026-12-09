import { connection, type NextRequest } from "next/server";

import { CDN_DAY } from "@/lib/api/cache";
import { cities } from "@/lib/api/cities";
import { apiJson, errorResponse, otherMethods } from "@/lib/api/errors";
import { checkParams } from "@/lib/api/schemas";
import { getPool } from "@/lib/db";

// GET /api/v1/cities: the supported cities, with center, box and data dates. The CDN keeps
// a successful answer for a day; errors are never cached.
export async function GET(request: NextRequest): Promise<Response> {
  await connection();
  try {
    checkParams(request.nextUrl.searchParams, [], "GET /cities");
    return apiJson(await cities(getPool()), { cache: CDN_DAY });
  } catch (err) {
    return errorResponse(err);
  }
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { POST, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["GET"]);
