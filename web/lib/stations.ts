// The T's stations (decision F.42): config/stations.json, written by `engine stations build` from
// OpenStreetMap. The query parser looks names up here, and a place's page asks for the nearest.

import queryWordsJson from "../../config/query_words.json";
import stationsJson from "../../config/stations.json";

import { haversineKm } from "./search/geo";
import { normalize } from "./search/normalize";
import type { LatLon, Line } from "./search/types";

export type Station = LatLon & {
  name: string;
  lines: string[]; // keys of the city's lines
  names: string[]; // what people type, normalized
  needs_word: string[]; // those that mean it only with "station" or "stop" after them
};
type CityStations = { lines: Record<string, Line>; stations: Station[] };
export type NearStation = { name: string; km: number; lines: Line[]; train: boolean };

const CITIES = stationsJson.cities as Record<string, CityStations>;
const TRAIN = "commuter-rail";
/** Farther than this isn't a walk, so a place's page doesn't mention the station. */
const WALK_KM = 3;

// Written short, so that "Park St" and "Park Street" are one name.
const SHORT: Record<string, string> = {
  street: "st",
  saint: "st",
  avenue: "ave",
  square: "sq",
  massachusetts: "mass",
};
const short = (name: string) =>
  name
    .split(" ")
    .map((w) => SHORT[w] ?? w)
    .join(" ");

/** "t stop", "station" and the rest (config/query_words.json), the longest first. */
const STATION_WORDS = queryWordsJson.station_words.map(normalize).sort((a, b) => b.length - a.length);

type Names = { all: Map<string, Station>; alone: Map<string, Station> };
const NAMES = new Map<string, Names>(
  Object.entries(CITIES).map(([slug, { stations }]) => {
    const pairs = (wanted: (s: Station) => string[]) =>
      new Map(stations.flatMap((s) => wanted(s).map((n): [string, Station] => [short(n), s])));
    return [
      slug,
      { all: pairs((s) => s.names), alone: pairs((s) => s.names.filter((n) => !s.needs_word.includes(n))) },
    ];
  }),
);

/** The only station with a name that starts with these words ("hynes"), if there is just one. */
function startingWith(words: string, names: Names): Station | null {
  const found = new Set([...names.all].filter(([n]) => n.startsWith(`${words} `)).map(([, s]) => s));
  return found.size === 1 ? [...found][0] : null;
}

/** The station normalized words name, and whether they say it is one: "copley" may mean something
 *  else to someone, "copley station" can't. */
export function stationNamed(city: string, text: string): { station: Station; said: boolean } | null {
  const names = NAMES.get(city);
  if (!names) return null;
  const word = STATION_WORDS.find((w) => text.endsWith(` ${w}`));
  if (word) {
    const name = short(text.slice(0, -word.length - 1));
    const station =
      names.all.get(short(text)) ?? // "South Station" is the whole name
      names.all.get(name) ??
      names.all.get(name.replace(/ sq$/, "")) ?? // "Harvard Square station" is Harvard
      startingWith(name, names);
    return station ? { station, said: true } : null;
  }
  const station = names.alone.get(short(text));
  return station ? { station, said: false } : null;
}

export function lineLabels(city: string, keys: string[]): Line[] {
  return keys.map((key) => CITIES[city].lines[key]);
}

/** The T stop nearest a point, and before it a commuter rail station when that is nearer still;
 *  none when neither is within a walk. Distances are straight lines, as in a search. */
export function nearestStations(p: LatLon, city = "boston"): NearStation[] {
  const near = CITIES[city].stations
    .map((s) => ({ s, km: haversineKm(p, s) }))
    .filter(({ km }) => km <= WALK_KM)
    .sort((a, b) => a.km - b.km);
  const stop = near.find(({ s }) => s.lines.some((key) => key !== TRAIN));
  const first = near.at(0);
  const shown = [...new Set([first, stop])].filter((x) => x !== undefined);
  return shown.map(({ s, km }) => ({
    name: s.name,
    km,
    lines: lineLabels(city, s.lines),
    train: s.lines.every((key) => key === TRAIN),
  }));
}
