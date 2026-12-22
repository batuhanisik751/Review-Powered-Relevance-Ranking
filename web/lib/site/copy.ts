// Words the search pages show for the API's hints (docs/API.md, "hints").

import type { Hint } from "@/lib/search/types";

export const HINT_COPY: Record<Exclude<Hint, "location_outside_city">, string> = {
  loose_matches: "None of these listings mention your words. They are the closest in meaning.",
  lexical_only: "Showing keyword matches only right now.",
  location_needed: "Share your location or name an area to sort by distance.",
};

/** location_outside_city: the location is outside every covered city, so `city` was searched. */
export function outsideCityCopy(city: string): string {
  return `Your location is outside every city search covers, so this searched ${city}.`;
}

/** The words for an asleep database or an index being built (db_unavailable, index_not_ready). */
export const RESTING = "Search is resting. Try again in a moment.";

/** When the browser gives no location: the server's results stay. */
export const LOCATION_OFF = "Location is off, so these results are for the whole city. Distances are hidden.";
/** The same when the query named an area: those results, with distances from it, stay. */
export const LOCATION_OFF_AREA = "Location is off, so these results stay around the area you named.";

/** Said next to the location button (decision 6.3). */
export const LOCATION_PRIVACY = "Your location is used for this search only. It is never stored or logged.";
