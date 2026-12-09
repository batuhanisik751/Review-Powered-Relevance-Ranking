import { connection } from "next/server";

import { health } from "@/lib/api/health";
import { apiJson, errorResponse } from "@/lib/api/errors";
import { getPool } from "@/lib/db";

// GET /api/v1/health: the live index version and its data dates, for uptime monitors and
// deploy smoke tests. 503 while the database is down or no version is live. `connection()`
// makes it run on every request instead of being prerendered at build time.
export async function GET(): Promise<Response> {
  await connection();
  try {
    return apiJson(await health(getPool()));
  } catch (err) {
    return errorResponse(err);
  }
}
