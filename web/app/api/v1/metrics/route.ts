import { connection, type NextRequest } from "next/server";

import metrics from "@/data/metrics.json";
import { CDN_DAY } from "@/lib/api/cache";
import { apiJson, errorResponse, otherMethods } from "@/lib/api/errors";
import { checkParams } from "@/lib/api/schemas";

// GET /api/v1/metrics: the eval's latest results per split, from web/data/metrics.json,
// which `engine eval run` writes on the real query set. No database call. It changes only
// with a deploy, so the CDN keeps it for a day.
export async function GET(request: NextRequest): Promise<Response> {
  await connection();
  try {
    checkParams(request.nextUrl.searchParams, [], "GET /metrics");
  } catch (err) {
    return errorResponse(err);
  }
  return apiJson(metrics, { cache: CDN_DAY });
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { POST, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["GET"]);
