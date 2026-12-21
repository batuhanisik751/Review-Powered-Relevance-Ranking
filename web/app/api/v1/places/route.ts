import type { NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/cache";
import { apiJson, errorResponse, otherMethods } from "@/lib/api/errors";
import { keysFromBody, placesByKeys } from "@/lib/api/places";
import { readJson } from "@/lib/api/schemas";
import { getPool } from "@/lib/db";

// POST /api/v1/places {keys: [1 to 30 place keys]} -> 200 {places, missing}: a shared list's
// places (decision F.27). A POST though it only reads: the keys are someone's list, and in a URL
// they would sit in Vercel's request log (decision 6.2). One place is at GET /places/{key}.
export async function POST(request: NextRequest): Promise<Response> {
  try {
    return apiJson(await placesByKeys(getPool(), keysFromBody(await readJson(request))), { cache: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { GET, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["POST"]);
