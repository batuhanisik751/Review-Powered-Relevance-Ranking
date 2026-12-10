// Words the search pages show for the API's hints (docs/API.md, "hints").

import type { Hint } from "@/lib/search/types";

export const HINT_COPY: Record<Exclude<Hint, "location_outside_city">, string> = {
  loose_matches: "No place matched every word, so these match some of them.",
  lexical_only: "Showing keyword matches only right now.",
  location_needed: "Share your location or name an area to sort by distance.",
};

/** location_outside_city: the location is outside every covered city, so `city` was searched. */
export function outsideCityCopy(city: string): string {
  return `Your location is outside every city search covers, so this searched ${city}.`;
}
