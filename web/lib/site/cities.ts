import citiesJson from "../../../config/cities.json";

import type { FormCity } from "@/components/search/SearchForm";

/** The cities search covers, from config/cities.json, as the API's /cities lists them. */
export const SITE_CITIES: FormCity[] = citiesJson.cities.map((c) => ({
  slug: c.slug,
  name: c.name,
  coverage: c.coverage,
}));
