// "See on Google Maps" (decision F.20): a Maps URLs search link, which needs no key, account or
// payment (https://developers.google.com/maps/documentation/urls/get-started, read 2026-12-17).
// api=1 is required, and query is the place's name and address. The link only opens Google
// Maps; the site sends Google nothing itself.

import citiesJson from "../../../config/cities.json";

const SEARCH = "https://www.google.com/maps/search/";
const CITY = citiesJson.cities[0];
const FALLBACK = `${CITY.name}, ${CITY.region}`;

/** Google Maps' search for this place: its name and address, or the city without one. */
export function googleMapsUrl(name: string, address: string | null | undefined): string {
  const params = new URLSearchParams({ api: "1", query: `${name}, ${address || FALLBACK}` });
  return `${SEARCH}?${params}`;
}
