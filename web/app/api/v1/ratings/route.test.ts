import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createPool } from "@/lib/db";

import { rolledBack } from "../../../../tests/rolled-back";

import { GET, POST, PUT } from "./route";

// POST /api/v1/ratings rates a place; GET reads summaries (decision F.25). Every test runs in a
// rolled-back transaction, so no rating outlives it.

const state = vi.hoisted(() => ({ db: undefined as Pool | undefined }));
vi.mock("@/lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/db")>();
  return { ...real, getPool: () => state.db };
});
const cache = vi.hoisted(() => ({ revalidateTag: vi.fn() }));
vi.mock("next/cache", async (importOriginal) => ({ ...(await importOriginal<object>()), ...cache }));

let seeded: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
});

afterEach(() => {
  cache.revalidateTag.mockClear();
});

afterAll(async () => {
  await seeded.end();
});

const PIZZA = "overture:seed-pizza";

async function rate(body: unknown) {
  const res = await POST(
    new NextRequest("http://localhost/api/v1/ratings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
}

async function read(query: string) {
  const res = await GET(new NextRequest(`http://localhost/api/v1/ratings?${query}`));
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
}

/** Runs fn with the routes reading and writing inside one rolled-back transaction. */
async function inTransaction(fn: (db: Pool) => Promise<void>) {
  await rolledBack(seeded, async (db) => {
    state.db = db;
    try {
      await fn(db);
    } finally {
      state.db = undefined;
    }
  });
}

describe("POST /api/v1/ratings", () => {
  it("rates a place and answers with its new summary, never cached", async () => {
    await inTransaction(async () => {
      const a = await rate({ place: PIZZA, stars: 4 });
      expect(a.status).toBe(200);
      expect(a.cache).toBe("no-store");
      expect(a.body).toEqual({ place: PIZZA, visitorRating: { count: 1, average: 4 } });
    });
  });

  it("expires the place's rating tag at once, so pages showing it recompute their summary", async () => {
    await inTransaction(async () => {
      await rate({ place: PIZZA, stars: 5 });
      expect(cache.revalidateTag).toHaveBeenCalledWith(`rating:${PIZZA}`, { expire: 0 });
    });
  });

  it("stores nothing else sent along, such as a location", async () => {
    await inTransaction(async (db) => {
      expect((await rate({ place: PIZZA, stars: 3, lat: 42.36, lon: -71.06, note: "hi" })).status).toBe(200);
      const { rows } = await db.query("select * from place_rating");
      expect(Object.keys(rows[0]).sort()).toEqual(["created_at", "id", "place_key", "stars"]);
    });
  });

  it("refuses bad stars and unknown places with 422, and expires nothing", async () => {
    await inTransaction(async () => {
      expect((await rate({ place: PIZZA, stars: 0 })).body.error.code).toBe("validation_failed");
      expect((await rate({ place: PIZZA })).status).toBe(422);
      const unknown = await rate({ place: "osm:node/1", stars: 3 });
      expect(unknown.status).toBe(422);
      expect(unknown.body.error.code).toBe("unknown_place");
      expect(cache.revalidateTag).not.toHaveBeenCalled();
    });
  });

  it("other methods are 405", async () => {
    expect((await PUT()).status).toBe(405);
  });
});

describe("GET /api/v1/ratings", () => {
  it("answers each place's summary, cached by the CDN for a minute", async () => {
    await inTransaction(async () => {
      await rate({ place: PIZZA, stars: 2 });
      const a = await read(`place=${encodeURIComponent(PIZZA)}&place=${encodeURIComponent("osm:node/1")}`);
      expect(a.status).toBe(200);
      expect(a.cache).toBe("public, s-maxage=60");
      expect(a.body).toEqual({
        ratings: { [PIZZA]: { count: 1, average: 2 }, "osm:node/1": { count: 0, average: null } },
      });
    });
  });

  it("takes 1 to 20 places and no other parameter", async () => {
    expect((await read("")).status).toBe(422);
    const many = Array.from({ length: 21 }, (_, i) => `place=osm:node/${i}`).join("&");
    expect((await read(many)).status).toBe(422);
    expect((await read(`place=${PIZZA}&q=pizza`)).body.error.code).toBe("validation_failed");
    expect((await read("place=")).status).toBe(422);
  });
});
