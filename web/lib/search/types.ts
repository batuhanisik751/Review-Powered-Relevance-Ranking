// Search types (docs/PLAN.md Phase 3 interfaces, plus the request and response shapes).

import type { Week } from "../hours";

export type LatLon = { lat: number; lon: number };

export type City = {
  slug: string;
  name: string;
  bbox: [number, number, number, number]; // min lon, min lat, max lon, max lat
  center: [number, number]; // lat, lon
  aliases: string[];
  regionWords: string[]; // its state, normalized, as a query may add it ("boston ma")
};

/** A line of the T: "Red Line" and its color. */
export type Line = { name: string; color: string };

/** A named neighborhood or square (config/gazetteer.json areas), or a T stop (config/stations.json). */
export type Area = {
  name: string;
  lat: number;
  lon: number;
  radiusKm: number | null; // null for a point
  station?: { name: string; lines: Line[] }; // set for a T stop: its name as written
};

export type ParsedQuery = {
  matchText: string;
  city: City | null;
  area: Area | null; // where to search, when the query names one
  unsupportedPlace: string | null;
  attributes: Set<string>;
  nearMe: boolean;
};

export type PlaceFacts = {
  name: string;
  lat: number;
  lon: number;
  attributes: Record<string, string | boolean>;
  rating: number | null;
};

export type Candidate = {
  placeId: number;
  source: "lexical" | "dense";
  rank: number; // 1 = best
  score: number;
  bestChunkId: number;
  allWords?: boolean; // lexical only: its best chunk has every word searched for
  place: PlaceFacts; // what the rerank needs, read with the candidate
};

export type Attribution = {
  sourceId: string;
  url: string; // the source record (a Wikivoyage article) or the source's credits page
  license: string;
  licenseUrl: string;
};

export type Snippet = {
  chunkId: number;
  text: string;
  highlights: [number, number][]; // [start, end) offsets into text
  attribution: Attribution | null; // set when the text is from a source that requires credit
};

export type ScoreParts = {
  relevance: number;
  distance: number;
  rating: number;
  attributes: number;
};

export type Result = {
  placeId: number;
  score: number;
  scoreParts: ScoreParts;
  distanceKm: number | null; // from the named area's center, else from the user
  evidence: Snippet[];
};

/** Why a place doesn't count as having an attribute (decision F.28): its data says no, or says only
 *  in part (wheelchair "limited"), or says nothing, which is not a no. */
export type MissingStatus = "no" | "limited" | "unknown";

/** A result as the API sends it: distanceKm only when there is a place to measure from. */
export type ResultView = Omit<Result, "distanceKm"> & {
  distanceKm?: number;
  key: string;
  name: string;
  categories: string[];
  address: string | null;
  lat: number;
  lon: number;
  attributes: string[]; // the place's attributes that are true (or "yes"), sorted
  // Of the attributes asked for, those it doesn't have, but for ones its name, kinds or texts name.
  missing: Record<string, MissingStatus>;
  hours: Week | null; // when it is open, or null when that isn't known (decision F.35)
  sources: string[];
};

export type ChunkAggregation = "best" | "mean3";
export type DecayShape = "exp" | "linear" | "gauss";

/** How a named area shapes the search (decision 3.10). */
export type AreaWeights = {
  marginKm: number; // the search box: the area's radius plus this
  pointRadiusKm: number; // the smallest radius an area gets
  decayPerKm: number; // the distance part's fall beyond the area's radius
  dist: number; // the distance weight, in place of Weights.dist
};

export type Weights = {
  rel: number;
  dist: number;
  rating: number;
  attr: number;
  freeRadiusKm: number;
  decayPerKm: number;
  rrfK: number; // reciprocal rank fusion's k
  chunkAggregation: ChunkAggregation; // dense: a place's best chunk, or the mean of its best 3
  decayShape: DecayShape; // the distance part's fall beyond freeRadiusKm
  area: AreaWeights;
};

/** How much being close to the visitor matters beside the best match (decision F.39); neither is the
 *  usual ranking. */
export type Prefer = "balanced" | "closest";
export type PreferRule = Pick<Weights, "dist" | "freeRadiusKm" | "decayPerKm"> & {
  radiusKm: number; // the best matches this near join the candidates (farther where places are few)
};

/** Eval-mode overrides: any weight, and any of the area's. */
export type WeightOverrides = Partial<Omit<Weights, "area">> & { area?: Partial<AreaWeights> };

export type SearchMode = "lexical" | "dense" | "hybrid";

export type SearchRequest = {
  q: string;
  city?: string;
  lat?: number;
  lon?: number;
  limit?: number;
  offset?: number; // into the ranked places; offset + limit <= MAX_WINDOW
  radiusKm?: number; // drop places farther than this from lat, lon
  has?: string[]; // only places known to have every one of these features (decision F.30)
  openAt?: number; // only places known to be open then: a quarter hour's start, in minutes of the week (F.36)
  prefer?: Prefer; // how much being close to lat, lon matters; none: the usual ranking (F.39)
  mode?: SearchMode; // eval mode only
  weights?: WeightOverrides; // eval mode only
  indexVersion?: number; // eval mode only: a live, building or experiment version
};

/** Why a search has no results, in words the page can show. */
export type NoticeCode = "city_not_covered" | "empty_query" | "no_matches";
export type SearchNotice = { code: NoticeCode; message: string };
/** How the answer was made, when that matters to show. */
export type Hint =
  | "lexical_only"
  | "location_needed"
  | "location_outside_city"
  | "loose_matches";

/** How a search's scores compare (decision F.24): the best score a place could get in it, and
 *  whether distance and features can be earned in it at all. */
export type Scoring = {
  max: number;
  distance: boolean; // there is a place to measure from: a named area or the visitor
  features: boolean; // the query asks for features
};

export type SearchResponse = {
  query: string; // as asked
  parsed: {
    matchText: string;
    city: string | null;
    area: string | null;
    station: { name: string; lines: Line[] } | null; // the area, when it is a T stop
    attributes: string[];
    nearMe: boolean;
  };
  filters: string[]; // the features asked for with `has`, sorted, each once
  openAt: number | null; // with only places open now asked for, the quarter hour it was, as a minute of the week
  prefer: Prefer | null; // what they were ranked with; null too when one was asked for and did nothing
  scoring: Scoring;
  results: ResultView[];
  total: number; // ranked places, at most MAX_WINDOW; results is the page of them asked for
  notice?: SearchNotice;
  hints: Hint[];
  indexVersion: number;
  embedModel: string; // the version's model (config/models.json key)
  dataAsOf: Record<string, string>;
  supportedCities: { slug: string; name: string }[];
};
