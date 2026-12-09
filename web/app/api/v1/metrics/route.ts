import { connection } from "next/server";

import metrics from "@/data/metrics.json";
import { CDN_DAY } from "@/lib/api/cache";
import { apiJson } from "@/lib/api/errors";

// GET /api/v1/metrics: the eval's latest results per split, from web/data/metrics.json,
// which `engine eval run` writes on the real query set. No database call. It changes only
// with a deploy, so the CDN keeps it for a day.
export async function GET(): Promise<Response> {
  await connection();
  return apiJson(metrics, { cache: CDN_DAY });
}
