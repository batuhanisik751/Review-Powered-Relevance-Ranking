import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { createPool } from "@/lib/db";

import { rolledBack } from "../../../../tests/rolled-back";

import { GET, POST, PUT } from "./route";

// POST /api/v1/ratings rates a place (decision F.25). Every test runs in a rolled-back
// transaction, so no rating outlives it.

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
      expect(cache.revalidateTag).toHaveBeenCalledWith(`rating:${encodeURIComponent(PIZZA)}`, { expire: 0 });
    });
  });

  it("stores nothing else sent along, such as a location", async () => {
    await inTransaction(async (db) => {
      expect((await rate({ place: PIZZA, stars: 3, lat: 42.36, lon: -71.06, note: "hi" })).status).toBe(200);
      const { rows } = await db.query("select * from place_rating");
      expect(Object.keys(rows[0]).sort()).toEqual(["created_at", "id", "place_key", "source_keys", "stars"]);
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

  it("answers 200 with no summary, and still expires the tag, when the summary can't be read after saving", async () => {
    await inTransaction(async (db) => {
      state.db = {
        query: (text: string, params?: unknown[]) =>
          text.includes("with places as") ? Promise.reject(new Error("read failed")) : db.query(text, params),
      } as unknown as Pool;
      const a = await rate({ place: PIZZA, stars: 4 });
      expect(a.status).toBe(200);
      expect(a.body).toEqual({ place: PIZZA, visitorRating: null });
      expect(cache.revalidateTag).toHaveBeenCalledWith(`rating:${encodeURIComponent(PIZZA)}`, { expire: 0 });
    });
  });

  it("other methods are 405, GET included: summaries come with places and searches", async () => {
    // Review finding: a GET listing the places near a visitor would put a sign of their location
    // in a URL, where Vercel's request log keeps it (decisions 6.2 and 6.3).
    expect((await PUT()).status).toBe(405);
    expect((await GET()).status).toBe(405);
  });
});
