import { VOCABULARY, type Vocabulary } from "./config";
import { normalize } from "./normalize";
import type { City, ParsedQuery } from "./types";

// Rule-based query understanding (no LLM): the city or neighborhood, "near me", and
// attribute words. See docs/PLAN.md Phase 3, task 3.2.

export const MAX_QUERY_CHARS = 300;

const NEAR_ME = ["near me", "nearby", "around me", "close to me", "close by"];
const PLACE_PREPOSITIONS = new Set(["in", "near", "around", "at"]);
const MAX_PLACE_WORDS = 6; // longest place phrase looked at after a preposition

type PlaceMatch = {
  kind: "city" | "area" | "outside";
  city: City | null;
  name: string;
};

function lookupPlace(
  name: string,
  cities: City[],
  vocab: Vocabulary,
): PlaceMatch | null {
  for (const city of cities) {
    const names = vocab.places[city.slug];
    if (!names) continue;
    if (names.aliases.includes(name)) return { kind: "city", city, name };
    if (names.neighborhoods.includes(name) || names.localities.includes(name)) {
      return { kind: "area", city, name };
    }
  }
  return vocab.outside.has(name) ? { kind: "outside", city: null, name } : null;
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
  // Cap by code points, so an emoji is never cut in half.
  const capped = Array.from(text).slice(0, MAX_QUERY_CHARS).join("");
  let words = normalize(capped).split(" ").filter(Boolean);

  let nearMe = false;
  for (const phrase of NEAR_ME) {
    if (hasPhrase(words, phrase)) {
      nearMe = true;
      words = removePhrase(words, phrase);
    }
  }

  // A trailing "in|near|around|at <place>": the longest phrase that names a place wins.
  let city: City | null = null;
  let unsupportedPlace: string | null = null;
  for (
    let i = Math.max(0, words.length - MAX_PLACE_WORDS - 1);
    i < words.length - 1;
    i++
  ) {
    if (!PLACE_PREPOSITIONS.has(words[i])) continue;
    const start = words[i + 1] === "the" ? i + 2 : i + 1;
    const match = lookupPlace(words.slice(start).join(" "), cities, vocab);
    if (!match) continue;
    if (match.kind === "area") {
      // Keep the neighborhood words: they help match addresses and descriptions.
      words = [...words.slice(0, i), ...words.slice(start)];
    } else {
      words = words.slice(0, i);
    }
    city = match.city;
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
    unsupportedPlace,
    attributes,
    nearMe,
  };
}
