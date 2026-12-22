// The results page's address: /search?q=&city=&has=&page=. Filters (decision F.30) are one
// comma-separated parameter, always sorted, so a search has one address.

export type SearchAddress = { q: string; city?: string; has?: string[]; page?: number };

export function searchPath({ q, city, has = [], page = 1 }: SearchAddress): string {
  const params = new URLSearchParams({ q });
  if (city) params.set("city", city);
  if (has.length > 0) params.set("has", [...has].sort().join(","));
  if (page > 1) params.set("page", String(page));
  return `/search?${params}`;
}

/** The filters an address holds, sorted and each once; whether they exist is the search's to say. */
export function featuresFrom(has: string | undefined): string[] {
  return [...new Set((has ?? "").split(",").map((f) => f.trim()).filter(Boolean))].sort();
}

/** The filters with this one taken off if it is on, else put on. */
export function toggled(on: string[], feature: string): string[] {
  return on.includes(feature) ? on.filter((f) => f !== feature) : [...on, feature].sort();
}
