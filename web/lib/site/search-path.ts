// The results page's address: /search?q=&city=&has=&open=now&page=. The features to filter by
// (decision F.30) are one comma-separated parameter, always sorted, so a search has one address.

/** The filters on: features a place must have (decision F.30), and open now (F.36). */
export type FiltersOn = { has: string[]; open: boolean };
export type SearchAddress = { q: string; city?: string; page?: number } & Partial<FiltersOn>;

export function searchPath({ q, city, has = [], open = false, page = 1 }: SearchAddress): string {
  const params = new URLSearchParams({ q });
  if (city) params.set("city", city);
  if (has.length > 0) params.set("has", [...has].sort().join(","));
  if (open) params.set("open", "now");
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
