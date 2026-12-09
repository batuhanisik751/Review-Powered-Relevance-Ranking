import type { NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/cache";
import { errorResponse, otherMethods } from "@/lib/api/errors";
import { feedbackFromBody, recordFeedback } from "@/lib/api/feedback";
import { readJson } from "@/lib/api/schemas";
import { getPool } from "@/lib/db";

// POST /api/v1/feedback {q, place, vote: "up" | "down"} -> 204. Anonymous: only the
// query, the place key, the vote and the time are stored (decision 6.1).
export async function POST(request: NextRequest): Promise<Response> {
  try {
    await recordFeedback(getPool(), feedbackFromBody(await readJson(request)));
    return new Response(null, { status: 204, headers: { "Cache-Control": NO_STORE } });
  } catch (err) {
    return errorResponse(err);
  }
}

// Other methods: a JSON 405 (lib/api/errors.ts).
export const { GET, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["POST"]);
