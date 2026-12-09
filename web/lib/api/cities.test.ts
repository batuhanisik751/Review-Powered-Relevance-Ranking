import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import citiesJson from "../../../config/cities.json";

import { createPool } from "@/lib/db";

import { GET } from "@/app/api/v1/cities/route";

import { CDN_DAY } from "./cache";
import { cities } from "./cities";

const state = vi.hoisted(() => ({ db: null as Pool | null }));
// connection() needs a Next request scope; outside one (here) it only has to resolve.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("@/lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...real,
    getPool: () => {
      if (!state.db) throw new real.DbUnavailable("DATABASE_URL is not set");
      return state.db;
    },
  };
});

let seeded: Pool;
let empty: Pool;
let down: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
  empty = createPool(inject("emptyDatabaseUrl"));
  down = createPool("postgresql://x@127.0.0.1:1/x");
});

afterEach(() => {
  state.db = null;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await Promise.all([seeded.end(), empty.end(), down.end()]);
});

describe("cities", () => {
  it("cities lists Boston with its center and box", async () => {
    const { rows } = await seeded.query(
      "select sources -> 'data_as_of' as d from index_version where status = 'live'",
    );
    const boston = citiesJson.cities[0];
    const expected = {
      cities: [
        {
          slug: "boston",
          name: boston.name,
          coverage: "the Boston area: Boston and parts of the towns around it",
          region: boston.region,
          country: boston.country,
          center: { lat: boston.center.lat, lon: boston.center.lon },
          bbox: {
            minLon: boston.bbox.min_lon,
            minLat: boston.bbox.min_lat,
            maxLon: boston.bbox.max_lon,
            maxLat: boston.bbox.max_lat,
          },
          dataAsOf: rows[0].d,
        },
      ],
    };
    expect(await cities(seeded)).toEqual(expected);

    state.db = seeded;
    const res = await GET(new NextRequest("http://localhost/api/v1/cities"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(CDN_DAY);
    expect(await res.json()).toEqual(expected);
  });

  it("cities with the database down is 503 and not cached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const db of [down, null, empty]) {
      state.db = db;
      const res = await GET(new NextRequest("http://localhost/api/v1/cities"));
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const { error } = await res.json();
      expect(error.code).toBe(db === empty ? "index_not_ready" : "db_unavailable");
    }
  });
});
