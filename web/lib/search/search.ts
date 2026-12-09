import type { Pool } from "pg";

import sourcesJson from "../../../config/sources.json";
import { getPool, liveVersion, versionInfo } from "../db";
import { EmbedUnavailable, embedQuery, modelSpec } from "../embed";
import { DEFAULT_K, denseCandidates, lexicalCandidates } from "./candidates";
import { CITIES, DEFAULT_CITY, WEIGHTS } from "./config";
import { inBox, widenedBox } from "./geo";
import { parseQuery } from "./parse";
import { rerank, type RankedPlace } from "./rank";
import { highlightSnippet } from "./snippets";
import { STOPWORDS } from "./stopwords";
import type {
  Attribution,
  Candidate,
  City,
  LatLon,
  Notice,
  ResultView,
  SearchMode,
  SearchRequest,
  SearchResponse,
  WeightOverrides,
  Weights,
} from "./types";

export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 50;
const SNIPPETS_PER_RESULT = 2;
const MODES: SearchMode[] = ["lexical", "dense", "hybrid"];
const CHUNK_AGGREGATIONS = ["best", "mean3"];
const DECAY_SHAPES = ["exp", "linear", "gauss"];
const WIKIVOYAGE_ARTICLE = "https://en.wikivoyage.org/wiki/";

/** There is no live index version yet (the API answers 503). */
export class IndexNotReady extends Error {}

/** The request is invalid (the API answers 400). */
export class SearchInputError extends Error {}

export type SearchDeps = {
  db?: Pool;
  /** The query's vector from the given model (a config/models.json key). */
  embed?: (text: string, modelKey: string) => Promise<Float32Array>;
};

function checkRequest(req: SearchRequest): {
  user: LatLon | null;
  limit: number;
  citySlug: string | undefined;
} {
  if (typeof req.q !== "string") throw new SearchInputError("q must be a string");
  const hasLat = req.lat !== undefined;
  const hasLon = req.lon !== undefined;
  if (hasLat !== hasLon) throw new SearchInputError("lat and lon go together");
  let user: LatLon | null = null;
  if (hasLat && hasLon) {
    const { lat, lon } = req as { lat: number; lon: number };
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new SearchInputError("lat must be a number from -90 to 90");
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new SearchInputError("lon must be a number from -180 to 180");
    }
    user = { lat, lon };
  }
  const limit = req.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new SearchInputError(`limit must be a whole number from 1 to ${MAX_LIMIT}`);
  }
  if (req.mode !== undefined && !MODES.includes(req.mode)) {
    throw new SearchInputError(`mode must be one of ${MODES.join(", ")}`);
  }
  const citySlug = req.city?.toLowerCase(); // "Boston" works as well as "boston"
  if (citySlug !== undefined && !CITIES.some((c) => c.slug === citySlug)) {
    throw new SearchInputError(`unknown city; supported: ${CITIES.map((c) => c.slug).join(", ")}`);
  }
  checkWeights(req.weights);
  return { user, limit, citySlug };
}

const nonNegative = (value: unknown) => Number.isFinite(value) && (value as number) >= 0;

/** Eval-mode weight overrides: known keys only, each with a value of its kind. */
function checkWeights(weights: WeightOverrides | undefined): void {
  for (const [key, value] of Object.entries(weights ?? {}) as [string, unknown][]) {
    if (key === "rrfK") {
      if (!Number.isSafeInteger(value) || (value as number) < 1) {
        throw new SearchInputError("weights.rrfK must be a whole number >= 1");
      }
    } else if (key === "chunkAggregation") {
      if (!CHUNK_AGGREGATIONS.includes(value as string)) {
        throw new SearchInputError(`weights.chunkAggregation must be one of ${CHUNK_AGGREGATIONS.join(", ")}`);
      }
    } else if (key === "decayShape") {
      if (!DECAY_SHAPES.includes(value as string)) {
        throw new SearchInputError(`weights.decayShape must be one of ${DECAY_SHAPES.join(", ")}`);
      }
    } else if (key === "area") {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new SearchInputError("weights.area must be an object");
      }
      for (const [areaKey, areaValue] of Object.entries(value)) {
        if (!Object.hasOwn(WEIGHTS.area, areaKey) || !nonNegative(areaValue)) {
          throw new SearchInputError(`weights.area.${areaKey} must be a known area weight, a number >= 0`);
        }
      }
    } else if (!Object.hasOwn(WEIGHTS, key) || typeof WEIGHTS[key as keyof Weights] !== "number" || !nonNegative(value)) {
      throw new SearchInputError(`weights.${key} must be a known weight, a number >= 0`);
    }
  }
}

/**
 * Which city to search: the explicit city, then the query's, then the one around the
 * user, then the default (with a notice when the user is somewhere else).
 */
function resolveCity(
  explicit: string | undefined,
  fromQuery: City | null,
  user: LatLon | null,
  w: Weights,
): { city: City; notices: Notice[] } {
  const named = explicit ? CITIES.find((c) => c.slug === explicit) : fromQuery;
  if (named) return { city: named, notices: [] };
  if (user) {
    const around = CITIES.find((c) => inBox(user, widenedBox(c, w.freeRadiusKm)));
    if (around) return { city: around, notices: [] };
    return { city: DEFAULT_CITY, notices: ["location_outside_city"] };
  }
  return { city: DEFAULT_CITY, notices: [] };
}

function articleUrl(title: string): string {
  // As engine/sources/wikivoyage.py article_url: quote(title with _, safe="/(),-").
  const quoted = encodeURIComponent(title.replaceAll(" ", "_"))
    .replace(/%2F/g, "/")
    .replace(/%2C/g, ",")
    .replace(/[!'*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return WIKIVOYAGE_ARTICLE + quoted;
}

export function attributionFor(sourceId: string | null, sourceRef: string | null): Attribution | null {
  if (!sourceId) return null;
  const source = sourcesJson.sources.find((s) => s.id === sourceId);
  if (!source) return null;
  if (sourceId === "wikivoyage" && sourceRef) {
    const url = articleUrl(sourceRef.split("#")[0]);
    return { sourceId, url, license: source.license, licenseUrl: source.url };
  }
  return { sourceId, url: source.url, license: source.license, licenseUrl: source.url };
}

async function views(
  db: Pool,
  ranked: RankedPlace[],
  matchText: string,
): Promise<ResultView[]> {
  if (ranked.length === 0) return [];
  const placeIds = ranked.map((r) => r.placeId);
  const chunkIds = ranked.flatMap((r) => r.chunkIds.slice(0, SNIPPETS_PER_RESULT));
  const [places, chunks] = await Promise.all([
    db.query(
      `select p.id, p.key, p.name, p.categories, p.address, p.lat, p.lon,
              array(select distinct ps.source_id from place_source ps
                    where ps.place_id = p.id order by 1) as sources
       from place p where p.id = any($1::bigint[])`,
      [placeIds],
    ),
    db.query(
      "select id, text, source_id, source_ref from chunk where id = any($1::bigint[])",
      [chunkIds],
    ),
  ]);
  const placeById = new Map(places.rows.map((row) => [Number(row.id), row]));
  const chunkById = new Map(chunks.rows.map((row) => [Number(row.id), row]));
  const out: ResultView[] = [];
  for (const r of ranked) {
    const place = placeById.get(r.placeId);
    if (!place) continue; // its version was retired mid-request
    const evidence = r.chunkIds
      .slice(0, SNIPPETS_PER_RESULT)
      .map((id) => chunkById.get(id))
      .filter((c) => c !== undefined)
      .map((c) => ({
        chunkId: Number(c.id),
        ...highlightSnippet(c.text, matchText),
        attribution: attributionFor(c.source_id, c.source_ref),
      }));
    out.push({
      placeId: r.placeId,
      score: r.score,
      scoreParts: r.scoreParts,
      distanceKm: r.distanceKm,
      evidence,
      key: place.key,
      name: place.name,
      categories: place.categories,
      address: place.address,
      lat: place.lat,
      lon: place.lon,
      sources: place.sources,
    });
  }
  return out;
}

export async function search(req: SearchRequest, deps: SearchDeps = {}): Promise<SearchResponse> {
  const { user, limit, citySlug } = checkRequest(req);
  const db = deps.db ?? getPool();
  const embed = deps.embed ?? embedQuery;
  const { indexVersion } = req;
  if (indexVersion !== undefined && !(Number.isSafeInteger(indexVersion) && indexVersion > 0)) {
    throw new SearchInputError("indexVersion must be a positive whole number");
  }
  const live = indexVersion === undefined ? await liveVersion(db) : await versionInfo(db, indexVersion);
  if (!live) {
    if (indexVersion !== undefined) {
      throw new SearchInputError(`no live, building or experiment index version ${indexVersion}`);
    }
    throw new IndexNotReady("no live index version yet");
  }

  const parsed = parseQuery(req.q, CITIES);
  const w: Weights = {
    ...WEIGHTS,
    ...req.weights,
    area: { ...WEIGHTS.area, ...req.weights?.area },
  };
  const answer = (city: string | null, notices: Notice[] = []) => ({
    query: {
      matchText: parsed.matchText,
      city,
      area: parsed.area?.name ?? null,
      attributes: [...parsed.attributes].sort(),
      nearMe: parsed.nearMe,
    },
    results: [] as ResultView[],
    notices,
    indexVersion: live.id,
    embedModel: live.embedModel,
    dataAsOf: live.dataAsOf,
    supportedCities: CITIES.map((c) => ({ slug: c.slug, name: c.name })),
  });

  if (parsed.unsupportedPlace) {
    return {
      ...answer(null),
      reason: "unsupported_place",
      unsupportedPlace: parsed.unsupportedPlace,
    };
  }
  const { city, notices } = resolveCity(citySlug, parsed.city, user, w);
  const pq = { ...parsed, city };
  if (parsed.nearMe && !user && !parsed.area) notices.push("location_needed");
  if (!pq.matchText.split(" ").some((t) => t && !STOPWORDS.has(t))) {
    return { ...answer(city.slug, notices), reason: "empty_query" };
  }

  const mode = req.mode ?? "hybrid";
  const k = DEFAULT_K; // candidates per list, more than MAX_LIMIT
  const lexical = mode === "dense" ? null : lexicalCandidates(db, pq, live.id, k, w);
  let dense: Promise<Candidate[] | null> = Promise.resolve(null);
  if (mode !== "lexical") {
    if (!modelSpec(live.embedModel)) {
      // The index was built with a model this app doesn't know: no query vector compares.
      if (mode === "dense") throw new IndexNotReady(`index uses ${live.embedModel}`);
      notices.push("lexical_only");
    } else {
      // The query is embedded with the version's own model, so its vectors compare.
      dense = (async () =>
        denseCandidates(db, await embed(pq.matchText, live.embedModel), pq, live.id, k, w))();
      if (mode === "dense") {
        dense = dense.catch((err) => {
          if (err instanceof EmbedUnavailable) throw new IndexNotReady(err.message);
          throw err;
        });
      }
      if (mode === "hybrid") {
        dense = dense.catch((err) => {
          console.error("dense search failed, using full-text only:", (err as Error).message);
          notices.push("lexical_only");
          return null;
        });
      }
    }
  }
  const lists = (await Promise.all([lexical, dense])).filter((l): l is Candidate[] => l !== null);
  const ranked = rerank(lists, pq, user, w).slice(0, limit);
  const results = await views(db, ranked, pq.matchText);
  return {
    ...answer(city.slug, notices),
    results,
    ...(results.length === 0 ? { reason: "no_matches" as const } : {}),
  };
}
