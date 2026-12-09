import { connection } from "next/server";

import { CDN_DAY } from "@/lib/api/cache";
import { cities } from "@/lib/api/cities";
import { apiJson, errorResponse } from "@/lib/api/errors";
import { getPool } from "@/lib/db";

// GET /api/v1/cities: the supported cities, with center, box and data dates. The CDN keeps
// a successful answer for a day; errors are never cached.
export async function GET(): Promise<Response> {
  await connection();
  try {
    return apiJson(await cities(getPool()), { cache: CDN_DAY });
  } catch (err) {
    return errorResponse(err);
  }
}
