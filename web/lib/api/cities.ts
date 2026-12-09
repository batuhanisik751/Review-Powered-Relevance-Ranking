import type { Pool } from "pg";

import citiesJson from "../../../config/cities.json";

import { liveVersion } from "@/lib/db";
import { IndexNotReady } from "@/lib/search/errors";

export type CityView = {
  slug: string;
  name: string;
  coverage: string; // what search covers, for the site to show (decision C.5)
  region: string;
  country: string;
  center: { lat: number; lon: number };
  bbox: { minLon: number; minLat: number; maxLon: number; maxLat: number };
  dataAsOf: Record<string, string>;
};

/** The supported cities (config/cities.json) with the live version's data dates. */
export async function cities(db: Pool): Promise<{ cities: CityView[] }> {
  const live = await liveVersion(db);
  if (!live) throw new IndexNotReady("no live index version yet");
  return {
    cities: citiesJson.cities.map((c) => ({
      slug: c.slug,
      name: c.name,
      coverage: c.coverage,
      region: c.region,
      country: c.country,
      center: { lat: c.center.lat, lon: c.center.lon },
      bbox: { minLon: c.bbox.min_lon, minLat: c.bbox.min_lat, maxLon: c.bbox.max_lon, maxLat: c.bbox.max_lat },
      dataAsOf: live.dataAsOf,
    })),
  };
}
