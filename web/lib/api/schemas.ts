import { z } from "zod";

import { quarterOf } from "@/lib/hours";
import type { Prefer, SearchMode, SearchRequest, WeightOverrides } from "@/lib/search/types";

import { ApiError } from "./errors";

// What a search request may hold (docs/API.md). The schemas check types and formats;
// search() checks ranges and how fields go together, so there is one place for each rule.

export const MAX_Q_CHARS = 200; // counted in characters (code points), after trimming
export const MAX_BODY_BYTES = 4096;

/** Fields that carry a location: only ever in a POST body (decision 6.3). */
const LOCATION_PARAMS = ["lat", "lon", "radius_km"];
/** Other spellings of a location, in any case: refused in a URL like the fields above. */
const LOCATION_LIKE = new Set([...LOCATION_PARAMS, "lng", "long", "latitude", "longitude", "radius"]);
const SEARCH_PARAMS = ["q", "city", "has", "open", "limit", "offset"];
const EVAL_PARAMS = ["mode", "weights", "indexVersion"];
const MAX_NAME_SHOWN = 40;

/**
 * Refuse a URL parameter that isn't `allowed`, or one given twice, so each answer has one
 * URL in the CDN cache (unknown names would each get their own entry).
 */
export function checkParams(params: URLSearchParams, allowed: string[], endpoint: string): void {
  for (const name of new Set(params.keys())) {
    if (!allowed.includes(name)) {
      const shown = JSON.stringify(Array.from(name).slice(0, MAX_NAME_SHOWN).join(""));
      const takes = allowed.length ? `takes ${allowed.join(", ")}` : "takes no parameters";
      throw new ApiError(422, "validation_failed", `Unknown parameter ${shown}: ${endpoint} ${takes}.`);
    }
    if (params.getAll(name).length > 1) {
      throw new ApiError(422, "validation_failed", `${name} appears more than once.`);
    }
  }
}

// C0 and C1 control characters and DEL: never part of a search, and Postgres can't store NUL.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

export const queryText = z
  .string({ error: (issue) => (issue.input === undefined ? "q is required" : "q must be text") })
  .transform((s) => s.replace(CONTROL, " ").trim())
  .refine((s) => s.length > 0, "q must not be blank")
  .refine((s) => [...s].length <= MAX_Q_CHARS, `q must be at most ${MAX_Q_CHARS} characters`);

const text = (name: string) => z.string({ error: `${name} must be text` });
const number = (name: string) => z.number({ error: `${name} must be a number` });
// A sign is allowed, so "-1" reaches search()'s range check and its message ("from 1 to 50").
const wholeText = (name: string) =>
  z.string().regex(/^-?\d+$/, `${name} must be a whole number`).transform(Number);
const openNow = z.literal("now", { error: 'open takes only "now"' });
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
  has: text("has").transform((s) => s.split(",").map((f) => f.trim()).filter(Boolean)).optional(),
  open: openNow.optional(),
  limit: wholeText("limit").optional(),
  offset: wholeText("offset").optional(),
};
const queryEvalFields = {
  mode: text("mode").optional(),
  weights: weightsText.optional(),
  indexVersion: wholeText("indexVersion").optional(),
};
/** An optional body field: null counts as absent, as JSON clients often send it. */
const optional = <T extends z.ZodType>(schema: T) =>
  schema.nullish().transform((v) => v ?? undefined);
const bodyFields = {
  q: queryText,
  city: optional(text("city")),
  has: optional(z.array(text("each feature in has"), { error: "has must be a list of features" })),
  open: optional(openNow),
  lat: optional(number("lat")),
  lon: optional(number("lon")),
  radius_km: optional(number("radius_km")),
  prefer: optional(text("prefer")), // only here: it needs a location
  limit: optional(number("limit")),
  offset: optional(number("offset")),
};
const bodyEvalFields = {
  mode: optional(text("mode")),
  weights: optional(weightsObject),
  indexVersion: optional(number("indexVersion")),
};
const BODY_ERROR = { error: "the body must be a JSON object" };

type Parsed = {
  q: string;
  city?: string;
  has?: string[];
  open?: "now";
  lat?: number;
  lon?: number;
  radius_km?: number;
  prefer?: string;
  limit?: number;
  offset?: number;
  mode?: string;
  weights?: Record<string, unknown>;
  indexVersion?: number;
};

function toRequest(p: Parsed): SearchRequest {
  const req: SearchRequest = { q: p.q };
  if (p.city !== undefined) req.city = p.city;
  if (p.has !== undefined) req.has = p.has; // search() checks the features
  if (p.open !== undefined) req.openAt = quarterOf(new Date());
  if (p.lat !== undefined) req.lat = p.lat;
  if (p.lon !== undefined) req.lon = p.lon;
  if (p.radius_km !== undefined) req.radiusKm = p.radius_km;
  if (p.prefer !== undefined) req.prefer = p.prefer as Prefer; // search() checks the value
  if (p.limit !== undefined) req.limit = p.limit;
  if (p.offset !== undefined) req.offset = p.offset;
  if (p.mode !== undefined) req.mode = p.mode as SearchMode; // search() checks the value
  if (p.weights !== undefined) req.weights = p.weights as WeightOverrides; // and these
  if (p.indexVersion !== undefined) req.indexVersion = p.indexVersion;
  return req;
}

/**
 * A GET search: no location allowed, and no parameter it doesn't know. Blank fields count
 * as absent (a form with nothing filled in); eval fields are taken only in eval mode.
 */
export function searchFromQuery(params: URLSearchParams, evalMode: boolean): SearchRequest {
  // Every value counts: "lat=&lat=42.36" must not slip a location past the first blank one.
  const located = [...params].some(
    ([name, value]) => LOCATION_LIKE.has(name.toLowerCase()) && value.trim(),
  );
  if (located) {
    throw new ApiError(
      422,
      "location_in_url",
      "Send a location (lat, lon, radius_km) in a POST body, not in the URL.",
    );
  }
  const allowed = [...SEARCH_PARAMS, ...(evalMode ? EVAL_PARAMS : [])];
  checkParams(params, [...allowed, ...LOCATION_PARAMS], "GET /search");
  const raw: Record<string, string> = {};
  const q = params.get("q");
  if (q !== null) raw.q = q;
  for (const name of allowed.slice(1)) {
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
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) throw tooLarge;
  let raw: string;
  try {
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ApiError(400, "bad_request", "The body is not valid UTF-8.");
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ApiError(400, "bad_request", "The body is not valid JSON.");
  }
}
