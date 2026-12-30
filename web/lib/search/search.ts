import type { Pool } from "pg";

import { errorLogLine, getPool, liveVersion, versionInfo } from "../db";
import { QUARTER, WEEK, weekFrom } from "../hours";
import { attributionFor } from "./attribution";
import { EmbedUnavailable, embedQuery, modelSpec } from "../embed";
import { claimSearch, utcDay } from "./budget";
import { DEFAULT_K, denseCandidates, lexicalCandidates, type Near, reachKm } from "./candidates";
import { areaRadiusKm, CITIES, COVERAGE, DEFAULT_CITY, PREFER, PREFER_MIN_MATCH, WEIGHTS } from "./config";
import { IndexNotReady, SearchInputError } from "./errors";
import { haversineKm, inBox, widenedBox } from "./geo";
import { DEFAULT_LIMIT, MAX_LIMIT, MAX_WINDOW, RADIUS_KM } from "./limits";
import { parseQuery } from "./parse";
import { FEATURES, listedAs, namedFeatures } from "./features";
import { mergeLists, onlyMatches, rerank, scoringFor, type RankedPlace } from "./rank";
import { highlightSnippet } from "./snippets";
import { STOPWORDS } from "./stopwords";
import type {
  Candidate,
  City,
  Hint,
  LatLon,
  MissingStatus,
  ResultView,
  SearchMode,
  SearchNotice,
  SearchRequest,
  SearchResponse,
  WeightOverrides,
  Weights,
} from "./types";
import { type QueryVectors, queryVectors } from "./vectors";

export { attributionFor } from "./attribution";
export { DEFAULT_LIMIT, MAX_LIMIT } from "./limits";
const SNIPPETS_PER_RESULT = 2;
const MODES: SearchMode[] = ["lexical", "dense", "hybrid"];
const CHUNK_AGGREGATIONS = ["best", "mean3"];
const DECAY_SHAPES = ["exp", "linear", "gauss"];

export { IndexNotReady, SearchInputError } from "./errors";

export type SearchDeps = {
  db?: Pool;
  /** The query's vector from the given model (a config/models.json key). */
  embed?: (text: string, modelKey: string) => Promise<Float32Array>;
  /** Whether this search may use the model: claims a unit of the day's budget. */
  claim?: () => Promise<boolean>;
  /** Where query vectors are kept: this server's memory, but none beside an `embed` of your own. */
  vectors?: QueryVectors;
};

/** The day's budget, except for the eval harness (EVAL_MODE=1), which never claims. */
async function defaultClaim(db: Pool): Promise<boolean> {
  if (process.env.EVAL_MODE === "1") return true;
  return (await claimSearch(db, utcDay(new Date()))).full;
}

function checkRequest(req: SearchRequest): {
  user: LatLon | null;
  limit: number;
  offset: number;
  radiusKm: number | undefined;
  citySlug: string | undefined;
  filters: string[];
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
  const offset = req.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new SearchInputError("offset must be a whole number, 0 or more");
  }
  if (offset + limit > MAX_WINDOW) {
    throw new SearchInputError(`offset + limit must be at most ${MAX_WINDOW}`);
  }
  const { radiusKm } = req;
  if (radiusKm !== undefined) {
    if (!user) throw new SearchInputError("radius_km needs lat and lon");
    if (!Number.isFinite(radiusKm) || radiusKm < RADIUS_KM.min || radiusKm > RADIUS_KM.max) {
      throw new SearchInputError(`radius_km must be from ${RADIUS_KM.min} to ${RADIUS_KM.max}`);
    }
  }
  const { openAt } = req;
  if (openAt !== undefined && !(openAt >= 0 && openAt < WEEK && openAt % QUARTER === 0)) {
    throw new SearchInputError("openAt must be the start of a quarter hour, in minutes of the week");
  }
  if (req.prefer !== undefined) {
    if (!Object.hasOwn(PREFER, req.prefer)) {
      throw new SearchInputError(`prefer must be one of ${Object.keys(PREFER).join(", ")}`);
    }
    if (!user) throw new SearchInputError("prefer needs lat and lon");
  }
  if (req.mode !== undefined && !MODES.includes(req.mode)) {
    throw new SearchInputError(`mode must be one of ${MODES.join(", ")}`);
  }
  const citySlug = req.city?.toLowerCase(); // "Boston" works as well as "boston"
  if (citySlug !== undefined && !CITIES.some((c) => c.slug === citySlug)) {
    throw new SearchInputError(`unknown city; supported: ${CITIES.map((c) => c.slug).join(", ")}`);
  }
  checkWeights(req.weights);
  return { user, limit, offset, radiusKm, citySlug, filters: checkFeatures(req.has) };
}

/** The features to filter by (decision F.30), sorted and each once. */
function checkFeatures(has: string[] = []): string[] {
  for (const feature of has) {
    if (!FEATURES.includes(feature)) {
      const shown = JSON.stringify(Array.from(feature).slice(0, 40).join(""));
      throw new SearchInputError(`unknown feature ${shown}; has takes any of: ${[...FEATURES].sort().join(", ")}`);
    }
  }
  return [...new Set(has)].sort();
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

/** The covered city around a location, its edge widened as searches widen it. */
const cityAround = (user: LatLon, w: Weights) => CITIES.find((c) => inBox(user, widenedBox(c, w.freeRadiusKm)));

/**
 * Which city to search: the explicit city, then the query's, then the one around the
 * user, then the default (with a hint when the user is somewhere else).
 */
function resolveCity(
  explicit: string | undefined,
  fromQuery: City | null,
  user: LatLon | null,
  w: Weights,
): { city: City; hints: Hint[] } {
  const named = explicit ? CITIES.find((c) => c.slug === explicit) : fromQuery;
  if (named) return { city: named, hints: [] };
  if (user) {
    const around = cityAround(user, w);
    if (around) return { city: around, hints: [] };
    return { city: DEFAULT_CITY, hints: ["location_outside_city"] };
  }
  return { city: DEFAULT_CITY, hints: [] };
}

async function views(
  db: Pool,
  ranked: RankedPlace[],
  matchText: string,
  asked: Set<string>,
): Promise<ResultView[]> {
  if (ranked.length === 0) return [];
  const placeIds = ranked.map((r) => r.placeId);
  const chunkIds = ranked.flatMap((r) => r.chunkIds.slice(0, SNIPPETS_PER_RESULT));
  const [places, chunks, texts] = await Promise.all([
    db.query(
      `select p.id, p.key, p.name, p.categories, p.address, p.lat, p.lon, p.attributes,
              p.open_minutes::text as open_minutes,
              array(select distinct ps.source_id from place_source ps
                    where ps.place_id = p.id order by 1) as sources
       from place p where p.id = any($1::bigint[])`,
      [placeIds],
    ),
    db.query(
      "select id, text, source_id, source_ref from chunk where id = any($1::bigint[])",
      [chunkIds],
    ),
    // Every text of the places, only when the query asks for features (missingAttributes).
    asked.size === 0
      ? { rows: [] }
      : db.query("select place_id, text from chunk where place_id = any($1::bigint[])", [placeIds]),
  ]);
  const placeById = new Map(places.rows.map((row) => [Number(row.id), row]));
  const textsOf = new Map<number, string[]>();
  for (const { place_id, text } of texts.rows) {
    textsOf.set(Number(place_id), [...(textsOf.get(Number(place_id)) ?? []), text]);
  }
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
      ...(r.distanceKm === null ? {} : { distanceKm: r.distanceKm }),
      evidence,
      key: place.key,
      name: place.name,
      categories: place.categories,
      address: place.address,
      lat: place.lat,
      lon: place.lon,
      attributes: trueAttributes(place.attributes),
      missing: missingAttributes(place.attributes, asked, [
        place.name,
        ...place.categories,
        ...(textsOf.get(r.placeId) ?? []),
      ]),
      hours: weekFrom(place.open_minutes),
      sources: place.sources,
    });
  }
  return out;
}

const has = (v: unknown) => v === true || v === "yes"; // "yes" as OSM's wheelchair tag says it

/** The attributes a place has, sorted. */
function trueAttributes(attributes: Record<string, unknown> | null): string[] {
  return Object.entries(attributes ?? {})
    .filter(([, v]) => has(v))
    .map(([k]) => k)
    .sort();
}

/** Of the attributes asked for, those the place doesn't have, sorted, and why (decision F.28).
 *  Data that says nothing is "unknown", never "no", and left out when the place's own `texts` name
 *  the feature: "not listed" would be wrong, and "has it" more than a word can prove. */
function missingAttributes(
  attributes: Record<string, unknown> | null,
  asked: Set<string>,
  texts: string[],
): Record<string, MissingStatus> {
  if (asked.size === 0) return {};
  const named = namedFeatures([...texts, ...trueAttributes(attributes)]);
  const status = (v: unknown): MissingStatus =>
    v === false || v === "no" ? "no" : v === "limited" ? "limited" : "unknown";
  return Object.fromEntries(
    [...asked]
      .sort()
      .filter((k) => !has(attributes?.[k]))
      .map((k): [string, MissingStatus] => [k, status(attributes?.[k])])
      .filter(([k, why]) => why !== "unknown" || !named.has(k)),
  );
}

export async function search(req: SearchRequest, deps: SearchDeps = {}): Promise<SearchResponse> {
  const { user, limit, offset, radiusKm, citySlug, filters } = checkRequest(req);
  const db = deps.db ?? getPool();
  const embed = deps.embed ?? embedQuery;
  const claim = deps.claim ?? (() => defaultClaim(db));
  // None for the eval harness, whose latency check times the model.
  const vectors = process.env.EVAL_MODE === "1" ? undefined : (deps.vectors ?? (deps.embed ? undefined : queryVectors));
  const { indexVersion, openAt } = req;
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
  // A preference stands down when the query names an area, as distance from there has its own rule
  // (decision 3.10), and when the visitor is outside every covered city: nothing is close to them.
  const covered = user !== null && cityAround(user, w) !== undefined;
  const nothingToRank = parsed.unsupportedPlace !== null || !parsed.matchText.split(" ").some((t) => t && !STOPWORDS.has(t));
  const prefer = parsed.area || !covered || nothingToRank ? undefined : req.prefer;
  const { radiusKm: preferKm, ...closer } = prefer ? PREFER[prefer] : {};
  const ranking: Weights = { ...w, ...closer }; // only for the ranking: `w` says how far to look
  const answer = (city: string | null, hints: Hint[] = [], notice?: SearchNotice) => ({
    query: req.q,
    parsed: {
      matchText: parsed.matchText,
      city,
      area: parsed.area?.name ?? null,
      station: parsed.area?.station ?? null,
      attributes: [...parsed.attributes].sort(),
      nearMe: parsed.nearMe,
    },
    filters,
    openAt: openAt ?? null,
    prefer: prefer ?? null,
    scoring: scoringFor(parsed, user, ranking),
    results: [] as ResultView[],
    total: 0,
    ...(notice ? { notice } : {}),
    hints,
    indexVersion: live.id,
    embedModel: live.embedModel,
    dataAsOf: live.dataAsOf,
    supportedCities: CITIES.map((c) => ({ slug: c.slug, name: c.name })),
  });

  if (parsed.unsupportedPlace) {
    return answer(null, [], {
      code: "city_not_covered",
      message: `"${parsed.unsupportedPlace}" isn't covered yet. Search covers ${COVERAGE}.`,
    });
  }
  const { city, hints } = resolveCity(citySlug, parsed.city, user, w);
  if (req.prefer && !covered && !parsed.area && hints.length === 0) hints.push("location_outside_city"); // a city was named
  const pq = { ...parsed, city };
  if (parsed.nearMe && !user && !parsed.area) hints.push("location_needed");
  if (nothingToRank) {
    return answer(city.slug, hints, {
      code: "empty_query",
      message: "Add a word about what you're looking for.",
    });
  }

  const mode = req.mode ?? "hybrid";
  const k = DEFAULT_K; // candidates per list, at least MAX_WINDOW
  const keep = { has: filters, openAt };
  const wordsOnly = () => {
    if (!hints.includes("lexical_only")) hints.push("lexical_only");
    return null;
  };
  // A claim that fails counts as a spent budget: the model never runs unclaimed.
  const full = async (): Promise<boolean> => {
    try {
      return await claim();
    } catch (err) {
      console.error("search budget claim failed, using full-text only:", errorLogLine(err));
      return false;
    }
  };
  // The query is embedded with the version's own model, so its vectors compare. Words this
  // server embedded lately need no model run, so they claim nothing (decision F.31).
  const queryVector = async (): Promise<Float32Array | null> => {
    if (mode === "lexical") return null;
    if (!modelSpec(live.embedModel)) {
      // The index was built with a model this app doesn't know: no query vector compares.
      if (mode === "dense") throw new IndexNotReady(`index uses ${live.embedModel}`);
      return wordsOnly();
    }
    const kept = vectors?.get(live.embedModel, pq.matchText);
    if (kept) return kept;
    if (!(await full())) {
      if (mode === "dense") throw new IndexNotReady("the day's search budget is spent");
      return wordsOnly();
    }
    const vector = await embed(pq.matchText, live.embedModel);
    vectors?.set(live.embedModel, pq.matchText, vector);
    return vector;
  };
  // Where to look: a radius search takes its candidates from inside the radius (measured from the
  // user's location, even when the query names an area). A preference for close places looks near
  // the user as well as everywhere, so that better matches elsewhere don't crowd the near ones out.
  const within = (km: number): Near => ({ point: user!, radiusKm: km });
  const stop = parsed.area?.station && parsed.area; // a T stop (F.42): a circle around it
  const around = stop ? { point: stop, radiusKm: areaRadiusKm(stop, w.area.pointRadiusKm) + w.area.marginKm } : undefined;
  const nears: Promise<(Near | undefined)[]> =
    radiusKm !== undefined
      ? Promise.resolve([within(radiusKm)])
      : preferKm !== undefined
        ? reachKm(db, live.id, user!, preferKm).then((km) => [undefined, within(km)])
        : Promise.resolve([around]);
  // The candidate box is a square around the radius: drop its corners.
  const inside = (list: Candidate[], near?: Near) =>
    near ? list.filter((c) => haversineKm(near.point, c.place) <= near.radiusKm) : list;
  const everywhere = async (find: (near?: Near) => Promise<Candidate[]>): Promise<Candidate[]> => {
    const found = await Promise.all((await nears).map(async (near) => inside(await find(near), near)));
    return found.length === 1 ? found[0] : mergeLists(found[0], found[1]);
  };
  const dense = async (): Promise<Candidate[] | null> => {
    try {
      const vector = await queryVector();
      return vector && (await everywhere((near) => denseCandidates(db, vector, pq, live.id, k, w, near, keep)));
    } catch (err) {
      if (mode === "dense") throw err instanceof EmbedUnavailable ? new IndexNotReady(err.message) : err;
      console.error("dense search failed, using full-text only:", errorLogLine(err));
      return wordsOnly();
    }
  };
  const [lexicalList, denseList] = await Promise.all([
    mode === "dense" ? null : everywhere((near) => lexicalCandidates(db, pq, live.id, k, w, near, keep)),
    dense(),
  ]);
  // Near places that don't really match must not pass for the closest ones that do.
  const searched = prefer ? onlyMatches(lexicalList, denseList, PREFER_MIN_MATCH) : [lexicalList, denseList];
  const lists = searched.filter((l): l is Candidate[] => l !== null);
  // Distance counts from the nearest match on: where none is near, the nearest ones still come first.
  if (prefer) {
    const nearest = Math.min(...lists.flat().map((c) => haversineKm(user!, c.place)));
    if (Number.isFinite(nearest)) ranking.freeRadiusKm = Math.max(ranking.freeRadiusKm, nearest);
  }
  const ranked = rerank(lists, pq, user, ranking);
  const total = Math.min(ranked.length, MAX_WINDOW);
  // Full-text found nothing: every result came from meaning alone ("xylophone zzz").
  if (lexicalList?.length === 0 && total > 0) hints.push("loose_matches");
  const results = await views(db, ranked.slice(offset, offset + limit), pq.matchText, pq.attributes);
  if (total === 0) {
    let message = "Nothing matched. Try other words.";
    if (radiusKm !== undefined && hints.includes("location_outside_city")) {
      message = `Your location is outside the area search covers, so nothing is within ${radiusKm} km. Search covers ${COVERAGE}.`;
    } else if (filters.length > 0 || openAt !== undefined) {
      const [within, or] = radiusKm === undefined ? ["", "other words"] : [` within ${radiusKm} km`, "a wider radius"];
      message = `Nothing ${listedAs(filters, openAt ?? null)} matched${within}. Take off a filter, or try ${or}.`;
    } else if (radiusKm !== undefined) {
      message = `Nothing matched within ${radiusKm} km. Try a wider radius or other words.`;
    }
    return answer(city.slug, hints, { code: "no_matches", message });
  }
  return { ...answer(city.slug, hints), results, total };
}
