import attributesJson from "../../../config/attributes.json";
import citiesJson from "../../../config/cities.json";
import gazetteerJson from "../../../config/gazetteer.json";
import weightsJson from "../../../config/weights.json";

import { normalize } from "./normalize";
import type { City, Weights } from "./types";

// The shared config/*.json files, typed for the search code. Static imports, so they are
// bundled into the server build and need no file reads at runtime.

export const CITIES: City[] = citiesJson.cities.map((c) => ({
  slug: c.slug,
  name: c.name,
  bbox: [c.bbox.min_lon, c.bbox.min_lat, c.bbox.max_lon, c.bbox.max_lat],
  center: [c.center.lat, c.center.lon],
  aliases: c.aliases,
}));

export const DEFAULT_CITY: City = CITIES[0];

export type PlaceNames = {
  aliases: string[];
  neighborhoods: string[];
  localities: string[];
};

export type Vocabulary = {
  places: Record<string, PlaceNames>; // by city slug
  outside: Set<string>;
  attributes: { key: string; phrases: string[] }[];
};

export const VOCABULARY: Vocabulary = {
  places: gazetteerJson.cities,
  outside: new Set(gazetteerJson.outside),
  attributes: attributesJson.attributes.map((a) => ({
    key: a.key,
    phrases: a.query_words.map(normalize),
  })),
};

export const WEIGHTS: Weights = {
  rel: weightsJson.rel,
  dist: weightsJson.dist,
  rating: weightsJson.rating,
  attr: weightsJson.attr,
  freeRadiusKm: weightsJson.freeRadiusKm,
  decayPerKm: weightsJson.decayPerKm,
};
