import type { NextRequest } from "next/server";

import { IndexNotReady, search, SearchInputError } from "@/lib/search/search";
import type { SearchMode, SearchRequest, Weights } from "@/lib/search/types";

// GET /api/v1/search?q=&city=&lat=&lon=&limit=
// With EVAL_MODE=1 (the eval harness only) it also takes mode=, weights= (JSON) and
// indexVersion= (a live, building or experiment version id: the refresh gate, Phase 5).
// Reading the request makes this run on every request; caching is Phase 6.

export const MAX_Q_CHARS = 1000;
const HEADERS = { "Cache-Control": "no-store" };
const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

class BadParam extends Error {}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: HEADERS });
}

/** An optional number parameter: absent or blank is undefined. */
function decimal(params: URLSearchParams, name: string, pattern = DECIMAL): number | undefined {
  const raw = params.get(name)?.trim();
  if (!raw) return undefined;
  if (!pattern.test(raw)) throw new BadParam(`${name} must be a number`);
  return Number(raw);
}

type EvalParams = Pick<SearchRequest, "mode" | "weights" | "indexVersion">;

function evalParams(params: URLSearchParams): EvalParams {
  const out: EvalParams = {};
  const mode = params.get("mode");
  if (mode) out.mode = mode as SearchMode; // search() checks the value
  const weights = params.get("weights");
  if (weights) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(weights);
    } catch {
      throw new BadParam("weights must be a JSON object");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new BadParam("weights must be a JSON object");
    }
    out.weights = parsed as Partial<Weights>; // search() checks keys and values
  }
  const indexVersion = decimal(params, "indexVersion", /^\d+$/);
  if (indexVersion !== undefined) out.indexVersion = indexVersion; // search() checks it
  return out;
}

export async function GET(request: NextRequest): Promise<Response> {
  const params = request.nextUrl.searchParams;
  let req: SearchRequest;
  try {
    const q = params.get("q");
    if (q === null) throw new BadParam("q is required");
    if (q.length > MAX_Q_CHARS) throw new BadParam(`q is over ${MAX_Q_CHARS} characters`);
    req = {
      q,
      city: params.get("city")?.trim() || undefined,
      lat: decimal(params, "lat"),
      lon: decimal(params, "lon"),
      limit: decimal(params, "limit", /^\d+$/),
      ...(process.env.EVAL_MODE === "1" ? evalParams(params) : {}),
    };
  } catch (err) {
    if (err instanceof BadParam) return json({ error: "bad_request", detail: err.message }, 400);
    throw err;
  }

  try {
    return json(await search(req));
  } catch (err) {
    if (err instanceof SearchInputError) {
      return json({ error: "bad_request", detail: err.message }, 400);
    }
    if (err instanceof IndexNotReady) return json({ error: "index_not_ready" }, 503);
    // Database errors never include the connection string; log the message only.
    console.error("search failed:", err instanceof Error ? err.message : String(err));
    return json({ error: "internal" }, 500);
  }
}
