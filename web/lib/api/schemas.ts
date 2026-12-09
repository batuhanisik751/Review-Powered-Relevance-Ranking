import { z } from "zod";

import type { SearchMode, SearchRequest, WeightOverrides } from "@/lib/search/types";

import { ApiError } from "./errors";

// What a search request may hold (docs/API.md). The schemas check types and formats;
// search() checks ranges and how fields go together, so there is one place for each rule.

export const MAX_Q_CHARS = 200; // counted in characters (code points), after trimming
export const MAX_BODY_BYTES = 4096;

/** Fields that carry a location: only ever in a POST body (decision 6.3). */
const LOCATION_PARAMS = ["lat", "lon", "radius_km"];
const EVAL_PARAMS = ["mode", "weights", "indexVersion"];

// C0 and C1 control characters and DEL: never part of a search, and Postgres can't store NUL.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

export const queryText = z
  .string({ error: (issue) => (issue.input === undefined ? "q is required" : "q must be text") })
  .transform((s) => s.replace(CONTROL, " ").trim())
  .refine((s) => s.length > 0, "q must not be blank")
  .refine((s) => [...s].length <= MAX_Q_CHARS, `q must be at most ${MAX_Q_CHARS} characters`);

const text = (name: string) => z.string({ error: `${name} must be text` });
const number = (name: string) => z.number({ error: `${name} must be a number` });
const wholeText = (name: string) =>
  z.string().regex(/^\d+$/, `${name} must be a whole number`).transform(Number);
const weightsObject = z.record(z.string(), z.unknown(), { error: "weights must be a JSON object" });
const weightsText = z
  .string()
  .transform((raw, ctx) => {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      ctx.addIssue({ code: "custom", message: "weights must be a JSON object" });
      return z.NEVER;
    }
  })
  .pipe(weightsObject);

const queryFields = {
  q: queryText,
  city: text("city").optional(),
  limit: wholeText("limit").optional(),
  offset: wholeText("offset").optional(),
};
const queryEvalFields = {
  mode: text("mode").optional(),
  weights: weightsText.optional(),
  indexVersion: wholeText("indexVersion").optional(),
};
const bodyFields = {
  q: queryText,
  city: text("city").optional(),
  lat: number("lat").optional(),
  lon: number("lon").optional(),
  radius_km: number("radius_km").optional(),
  limit: number("limit").optional(),
  offset: number("offset").optional(),
};
const bodyEvalFields = {
  mode: text("mode").optional(),
  weights: weightsObject.optional(),
  indexVersion: number("indexVersion").optional(),
};
const BODY_ERROR = { error: "the body must be a JSON object" };

type Parsed = {
  q: string;
  city?: string;
  lat?: number;
  lon?: number;
  radius_km?: number;
  limit?: number;
  offset?: number;
  mode?: string;
  weights?: Record<string, unknown>;
  indexVersion?: number;
};

function toRequest(p: Parsed): SearchRequest {
  const req: SearchRequest = { q: p.q };
  if (p.city !== undefined) req.city = p.city;
  if (p.lat !== undefined) req.lat = p.lat;
  if (p.lon !== undefined) req.lon = p.lon;
  if (p.radius_km !== undefined) req.radiusKm = p.radius_km;
  if (p.limit !== undefined) req.limit = p.limit;
  if (p.offset !== undefined) req.offset = p.offset;
  if (p.mode !== undefined) req.mode = p.mode as SearchMode; // search() checks the value
  if (p.weights !== undefined) req.weights = p.weights as WeightOverrides; // and these
  if (p.indexVersion !== undefined) req.indexVersion = p.indexVersion;
  return req;
}

/**
 * A GET search: no location allowed. Blank fields count as absent (a form with nothing
 * filled in); eval fields are read only in eval mode and ignored otherwise.
 */
export function searchFromQuery(params: URLSearchParams, evalMode: boolean): SearchRequest {
  // Every value counts: "lat=&lat=42.36" must not slip a location past the first blank one.
  if (LOCATION_PARAMS.some((name) => params.getAll(name).some((value) => value.trim()))) {
    throw new ApiError(
      422,
      "location_in_url",
      "Send a location (lat, lon, radius_km) in a POST body, not in the URL.",
    );
  }
  const raw: Record<string, string> = {};
  const q = params.get("q");
  if (q !== null) raw.q = q;
  for (const name of ["city", "limit", "offset", ...(evalMode ? EVAL_PARAMS : [])]) {
    const value = params.get(name)?.trim();
    if (value) raw[name] = value;
  }
  const schema = z.object(evalMode ? { ...queryFields, ...queryEvalFields } : queryFields);
  return toRequest(schema.parse(raw));
}

/** A POST search: the JSON body, which may carry a location. */
export function searchFromBody(body: unknown, evalMode: boolean): SearchRequest {
  const schema = z.object(evalMode ? { ...bodyFields, ...bodyEvalFields } : bodyFields, BODY_ERROR);
  return toRequest(schema.parse(body));
}

/** The request's JSON body, at most MAX_BODY_BYTES, sent as application/json. */
export async function readJson(request: Request): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(type)) {
    throw new ApiError(400, "bad_request", "Send a JSON body with Content-Type: application/json.");
  }
  const tooLarge = new ApiError(400, "bad_request", `The body must be at most ${MAX_BODY_BYTES} bytes.`);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) throw tooLarge;
  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) throw tooLarge;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ApiError(400, "bad_request", "The body is not valid JSON.");
  }
}
