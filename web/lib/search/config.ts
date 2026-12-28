import attributesJson from "../../../config/attributes.json";
import citiesJson from "../../../config/cities.json";
import gazetteerJson from "../../../config/gazetteer.json";
import preferJson from "../../../config/prefer.json";
import queryWordsJson from "../../../config/query_words.json";
import weightsJson from "../../../config/weights.json";

import { normalize } from "./normalize";
import type { Area, AreaWeights, ChunkAggregation, City, DecayShape, Prefer, PreferRule, Weights } from "./types";

// The shared config/*.json files, typed for the search code. Static imports, so they are
// bundled into the server build and need no file reads at runtime.

export const CITIES: City[] = citiesJson.cities.map((c) => ({
  slug: c.slug,
  name: c.name,
  bbox: [c.bbox.min_lon, c.bbox.min_lat, c.bbox.max_lon, c.bbox.max_lat],
  center: [c.center.lat, c.center.lon],
  aliases: c.aliases,
  regionWords: [c.region, ...c.region_short].map(normalize),
}));

export const DEFAULT_CITY: City = CITIES[0];

/** What search covers, for messages: each city's area as it is ("the Boston area: …"), since
 * a city's box takes in parts of the towns around it (decision C.5). */
export const COVERAGE: string = citiesJson.cities.map((c) => c.coverage).join("; ");

/** Phrases that ask for results near the user (config/query_words.json, shared with the eval). */
export const NEAR_ME: string[] = queryWordsJson.near_me.map(normalize);

export type PlaceNames = {
  aliases: string[];
  areas: Map<string, Area>; // by normalized name
  neighborhoods: string[]; // named in Wikivoyage, with no coordinates
  localities: string[];
};

export type Vocabulary = {
  places: Record<string, PlaceNames>; // by city slug
  outside: Set<string>;
  outsideAfterIn: Set<string>; // big cities local places are named after: outside only after "in"
  attributes: { key: string; phrases: string[] }[];
};

export const VOCABULARY: Vocabulary = {
  places: Object.fromEntries(
    Object.entries(gazetteerJson.cities).map(([slug, names]) => [
      slug,
      {
        aliases: names.aliases,
        areas: new Map(
          names.areas.map((a) => [
            a.name,
            { name: a.name, lat: a.lat, lon: a.lon, radiusKm: a.radius_km },
          ]),
        ),
        neighborhoods: names.neighborhoods,
        localities: names.localities,
      },
    ]),
  ),
  outside: new Set(gazetteerJson.outside),
  outsideAfterIn: new Set(gazetteerJson.outside_after_in),
  attributes: attributesJson.attributes.map((a) => ({
    key: a.key,
    phrases: a.query_words.map(normalize),
  })),
};

/** How a named area shapes the search (decision 3.10); eval requests may override it. */
export const AREA: AreaWeights = {
  marginKm: weightsJson.area.marginKm,
  pointRadiusKm: weightsJson.area.pointRadiusKm,
  decayPerKm: weightsJson.area.decayPerKm,
  dist: weightsJson.area.dist, // the distance weight, in place of Weights.dist
};

export const WEIGHTS: Weights = {
  rel: weightsJson.rel,
  dist: weightsJson.dist,
  rating: weightsJson.rating,
  attr: weightsJson.attr,
  freeRadiusKm: weightsJson.freeRadiusKm,
  decayPerKm: weightsJson.decayPerKm,
  rrfK: weightsJson.rrfK,
  chunkAggregation: weightsJson.chunkAggregation as ChunkAggregation,
  decayShape: weightsJson.decayShape as DecayShape,
  area: { ...AREA },
};

/** What preferring close places changes (decision F.39): config/prefer.json. */
export const PREFER: Record<Prefer, PreferRule> = { balanced: preferJson.balanced, closest: preferJson.closest };
/** With a preference, the share of the best meaning score a place needs to count as a match. */
export const PREFER_MIN_MATCH: number = preferJson.minMatch;

/** The area's radius, at least pointRadiusKm (a named point's): many named squares are
 * outlines a few meters wide. */
export function areaRadiusKm(area: Area, pointRadiusKm = AREA.pointRadiusKm): number {
  return Math.max(area.radiusKm ?? 0, pointRadiusKm);
}
