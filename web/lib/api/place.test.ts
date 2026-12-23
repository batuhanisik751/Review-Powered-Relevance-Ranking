import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createPool } from "@/lib/db";

import { GET } from "@/app/api/v1/places/[...key]/route";

import { CDN_HOUR, NO_STORE } from "./cache";
import { place, placePath } from "./place";

import { rolledBack } from "../../tests/rolled-back";

// undefined: the seeded database; null: DATABASE_URL unset.
const state = vi.hoisted(() => ({ db: undefined as Pool | null | undefined }));
vi.mock("@/lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...real,
    getPool: () => {
      if (state.db === null) throw new real.DbUnavailable("DATABASE_URL is not set");
      return state.db ?? seeded;
    },
  };
});

let seeded: Pool;
let empty: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
  empty = createPool(inject("emptyDatabaseUrl"));
});

afterEach(() => {
  state.db = undefined;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await Promise.all([seeded.end(), empty.end()]);
});

/** GET the place route for a path below /api/v1/places/, as a client sends it (encoded). */
async function getPath(encoded: string) {
  const res = await GET(new NextRequest(`http://localhost/api/v1/places/${encoded}`));
  const body = res.status === 308 ? null : await res.json();
  return { status: res.status, cache: res.headers.get("cache-control"), location: res.headers.get("location"), body };
}

describe("place answer's hours (decision F.35)", () => {
  it("are the week it is open and the text they come from, each null when there is none", async () => {
    const hours = async (key: string) => {
      const { body } = await getPath(key);
      return [body.hours, body.openingHours];
    };
    expect(await hours("overture:seed-burger")).toEqual([[[0, 10080]], "24/7"]);
    expect(await hours("overture:seed-noodles")).toEqual([null, '"temporarily closed"']);
    expect(await hours("overture:seed-repair")).toEqual([null, null]);
  });
});

describe("place answer's visitor rating", () => {
  it("a ratings read that fails leaves the place answer whole, with visitorRating null", async () => {
    // Review finding: one failed read (or a deploy before migration 0008) made every place a 500.
    state.db = {
      query: (text: string, params?: unknown[]) =>
        text.includes("place_rating") ? Promise.reject(new Error("no table")) : seeded.query(text, params),
    } as unknown as Pool;
    const a = await getPath("overture:seed-pizza");
    expect(a.status).toBe(200);
    expect(a.body.name).toBe("Slice Theory Pizza");
    expect(a.body.visitorRating).toBeNull();
  });
});

describe("place", () => {
  it("a place by its key", async () => {
    const view = await place(seeded, "overture:seed-pizza");
    expect(view).toMatchObject({
      key: "overture:seed-pizza",
      name: "Slice Theory Pizza",
      lat: 42.358834,
      lon: -71.082144,
      dataAsOf: "2026-12-08",
    });
    if (!view || "redirectTo" in view) throw new Error("expected a place");
    expect(view.sources.map((s) => s.id)).toEqual(["overture"]);
    expect(view.sources[0]).toHaveProperty("license");
    expect(view.evidence.length).toBeGreaterThan(0);
    expect(view.evidence.every((e) => typeof e.text === "string" && e.kind)).toBe(true);

    const a = await getPath("overture:seed-pizza");
    expect(a.status).toBe(200);
    expect(a.cache).toBe(CDN_HOUR);
    // The API adds the visitors' ratings (decision F.25), as of the answer.
    expect(a.body).toEqual({ ...JSON.parse(JSON.stringify(view)), visitorRating: { count: 0, average: null } });
  });

  it("a key with a slash, a space and a #", async () => {
    const key = "wikivoyage:Test/Page#Lantern Room";
    expect(placePath(key)).toBe("/api/v1/places/wikivoyage:Test/Page%23Lantern%20Room");
    const a = await getPath("wikivoyage:Test/Page%23Lantern%20Room");
    expect(a.status).toBe(200);
    expect(a.body.key).toBe(key);
    expect(a.body.name).toBe("Lantern Room");
    expect(a.body.evidence.some((e: { attribution: unknown }) => e.attribution !== null)).toBe(true);
  });

  it("a key with accents finds its place in either Unicode form", async () => {
    // Review finding: "é" typed as e + a combining accent (NFD, as macOS may send it) was 404.
    await rolledBack(seeded, async (db) => {
      const live = await db.query("select id from index_version where status = 'live'");
      const nfc = "overture:accent-caf\u00e9";
      await db.query(
        `insert into place (id, index_version, source_id, source_place_id, name, lat, lon, data_as_of, key)
         overriding system value values (9200001, $1, 'overture', 'accent-caf\u00e9', 'Accent Key Spot', 42.36, -71.06, current_date, $2)`,
        [live.rows[0].id, nfc],
      );
      state.db = db; // the route's getPool()
      const a = await getPath(encodeURIComponent("overture:accent-cafe\u0301").replace(/%3A/gi, ":"));
      expect(a.status).toBe(200);
      expect(a.body.key).toBe(nfc);
    });
  });

  it("an unknown key is 404", async () => {
    for (const path of ["overture:nope", "nope", "osm:node/1"]) {
      const a = await getPath(path);
      expect(a.status, path).toBe(404);
      expect(a.cache, path).toBe(NO_STORE);
      expect(a.body.error.code, path).toBe("not_found");
    }
  });

  it("gives the place's OpenStreetMap record when it has one", async () => {
    await rolledBack(seeded, async (db) => {
      expect(await place(db, "overture:seed-pizza")).toMatchObject({ osm: null });
      const { rows } = await db.query(
        "select p.id, p.index_version from place p join index_version v on v.id = p.index_version " +
          "and v.status = 'live' where p.key = 'overture:seed-pizza'",
      );
      await db.query(
        "insert into place_source (place_id, index_version, source_id, source_place_id) values ($1, $2, 'osm', 'way/9')",
        [rows[0].id, rows[0].index_version],
      );
      expect(await place(db, "overture:seed-pizza")).toMatchObject({ osm: "way/9" });
    });
  });

  it("a merged key redirects to its place", async () => {
    await rolledBack(seeded, async (db) => {
      const { rows } = await db.query(
        "select p.id, p.index_version from place p join index_version v on v.id = p.index_version " +
          "and v.status = 'live' where p.key = 'overture:seed-pizza'",
      );
      await db.query(
        "insert into place_source (place_id, index_version, source_id, source_place_id) values ($1, $2, 'osm', 'node/42')",
        [rows[0].id, rows[0].index_version],
      );
      expect(await place(db, "osm:node/42")).toEqual({ redirectTo: "/api/v1/places/overture:seed-pizza" });
      state.db = db; // the route's getPool()
      const a = await getPath("osm:node/42");
      expect(a.status).toBe(308);
      expect(a.location).toBe("/api/v1/places/overture:seed-pizza");
    });
  });

  it("a bad key is refused, never a 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const path of ["x".repeat(2048), "overture:%00seed", "%E0%A4", "overture:%ZZ"]) {
      const a = await getPath(path);
      expect([400, 422], path.slice(0, 20)).toContain(a.status);
      expect(a.cache).toBe(NO_STORE);
      expect(Object.keys(a.body)).toEqual(["error"]);
    }
  });

  it("place pages need a live version and a database", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.db = empty;
    expect((await getPath("overture:seed-pizza")).body.error.code).toBe("index_not_ready");
    state.db = null;
    const a = await getPath("overture:seed-pizza");
    expect(a.status).toBe(503);
    expect(a.body.error.code).toBe("db_unavailable");
  });
});
