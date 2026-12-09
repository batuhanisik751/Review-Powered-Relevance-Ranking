import { VOCABULARY, type Vocabulary } from "./config";
import { normalize } from "./normalize";
import type { Area, City, ParsedQuery } from "./types";

// Rule-based query understanding (no LLM): the city or neighborhood, "near me", and
// attribute words. See docs/PLAN.md Phase 3, task 3.2, and decision 3.10 for areas.

export const MAX_QUERY_CHARS = 300;

const NEAR_ME = ["near me", "nearby", "around me", "close to me", "close by"];
const PLACE_PREPOSITIONS = new Set(["in", "near", "around", "at"]);
const MAX_PLACE_WORDS = 6; // longest place phrase looked at after a preposition

type PlaceMatch = {
  kind: "city" | "area" | "named" | "outside";
  city: City | null;
  name: string;
  area: Area | null; // set for kind "area": a neighborhood with coordinates
};

function lookupPlace(
  name: string,
  cities: City[],
  vocab: Vocabulary,
): PlaceMatch | null {
  for (const city of cities) {
    const names = vocab.places[city.slug];
    if (!names) continue;
    if (names.aliases.includes(name)) return { kind: "city", city, name, area: null };
    const area = names.areas.get(name);
    if (area) return { kind: "area", city, name, area };
    if (names.neighborhoods.includes(name) || names.localities.includes(name)) {
      return { kind: "named", city, name, area: null };
    }
  }
  return vocab.outside.has(name)
    ? { kind: "outside", city: null, name, area: null }
    : null;
}

/** At most MAX_QUERY_CHARS code points, dropping a word cut in half (unless it is the only
 * one): normalizing can lengthen text (one U+FDFA becomes 18 letters). */
function capText(text: string): string {
  const chars = Array.from(text);
  if (chars.length <= MAX_QUERY_CHARS) return text;
  const cut = chars.slice(0, MAX_QUERY_CHARS).join("");
  const space = cut.lastIndexOf(" ");
  return chars[MAX_QUERY_CHARS] === " " || space === -1 ? cut : cut.slice(0, space);
}

function hasPhrase(words: string[], phrase: string): boolean {
  return ` ${words.join(" ")} `.includes(` ${phrase} `);
}

function removePhrase(words: string[], phrase: string): string[] {
  const target = phrase.split(" ");
  const out: string[] = [];
  for (let i = 0; i < words.length;) {
    if (target.every((w, j) => words[i + j] === w)) {
      i += target.length;
    } else {
      out.push(words[i]);
      i += 1;
    }
  }
  return out;
}

export function parseQuery(
  text: string,
  cities: City[],
  vocab: Vocabulary = VOCABULARY,
): ParsedQuery {
  // Cap by code points, so an emoji is never cut in half; again after normalizing.
  const capped = Array.from(text).slice(0, MAX_QUERY_CHARS).join("");
  let words = capText(normalize(capped)).split(" ").filter(Boolean);

  let nearMe = false;
  for (const phrase of NEAR_ME) {
    if (hasPhrase(words, phrase)) {
      nearMe = true;
      words = removePhrase(words, phrase);
    }
  }

  // A trailing "in|near|around|at [the] <place>": the longest phrase that names a place
  // wins. "the" can be part of the name ("The Port") or not ("the North End").
  let city: City | null = null;
  let area: Area | null = null;
  let unsupportedPlace: string | null = null;
  for (
    let i = Math.max(0, words.length - MAX_PLACE_WORDS - 2);
    i < words.length - 1;
    i++
  ) {
    if (!PLACE_PREPOSITIONS.has(words[i])) continue;
    const starts = words[i + 1] === "the" ? [i + 1, i + 2] : [i + 1];
    let match: PlaceMatch | null = null;
    let start = i + 1;
    for (const s of starts) {
      match = lookupPlace(words.slice(s).join(" "), cities, vocab);
      if (match) {
        start = s;
        break;
      }
    }
    if (!match) continue;
    if (match.kind === "named") {
      // No coordinates: keep the words, they help match addresses and descriptions.
      words = [...words.slice(0, i), ...words.slice(start)];
    } else {
      // A city, an area (searched by location instead) or a place we don't cover.
      words = words.slice(0, i);
    }
    city = match.city;
    area = match.area;
    if (match.kind === "outside") unsupportedPlace = match.name;
    break;
  }

  const attributes = new Set<string>();
  for (const { key, phrases } of vocab.attributes) {
    if (phrases.some((p) => hasPhrase(words, p))) attributes.add(key);
  }

  return {
    matchText: words.join(" "),
    city,
    area,
    unsupportedPlace,
    attributes,
    nearMe,
  };
}
