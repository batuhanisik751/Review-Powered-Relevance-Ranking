import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { ZodError } from "zod";

import { createPool, liveVersion } from "@/lib/db";

import { ApiError, errorResponse } from "./errors";
import {
  RATINGS_MAX_ROWS,
  RATINGS_PER_DAY,
  RATINGS_PER_PLACE_PER_DAY,
  ratingFromBody,
  ratingSummaries,
  recordRating,
} from "./ratings";

import { rolledBack } from "../../tests/rolled-back";

// Visitor ratings (decision F.25), against the seeded rprr_web_test database. Every test runs in
// a transaction that is rolled back, so the files running beside it never see its ratings.

let seeded: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
});

afterAll(async () => {
  await seeded.end();
});

const PIZZA = "overture:seed-pizza";

/** Adds an OSM record to the seeded pizza place, as a refresh that merged one would. */
async function mergeOsm(db: Pool, nodeId: string): Promise<void> {
  const { rows } = await db.query(
    "select p.id, p.index_version from place p join index_version v on v.id = p.index_version " +
      "and v.status = 'live' where p.key = $1",
    [PIZZA],
  );
  await db.query(
    "insert into place_source (place_id, index_version, source_id, source_place_id) values ($1, $2, 'osm', $3)",
    [rows[0].id, rows[0].index_version, nodeId],
  );
}

const count = async (db: Pool) => (await db.query("select count(*)::int as n from place_rating")).rows[0].n;

describe("ratingFromBody", () => {
  it("takes a place key and 1 to 5 stars, and drops anything else sent along", () => {
    expect(ratingFromBody({ place: PIZZA, stars: 4, lat: 42.3, ip: "x" })).toEqual({ place: PIZZA, stars: 4 });
  });

  it.each([0, 6, 3.5, "4", null])("refuses %j stars", (stars) => {
    expect(() => ratingFromBody({ place: PIZZA, stars })).toThrow(ZodError);
  });

  it("refuses a body with no place key, or one that isn't a key", () => {
    expect(() => ratingFromBody({ stars: 4 })).toThrow(ZodError);
    expect(() => ratingFromBody({ place: "", stars: 4 })).toThrow(ZodError);
    expect(() => ratingFromBody([])).toThrow(ZodError);
  });
});

describe("recordRating", () => {
  it("has the limits config/usage.json sets", () => {
    expect([RATINGS_PER_DAY, RATINGS_PER_PLACE_PER_DAY, RATINGS_MAX_ROWS]).toEqual([300, 10, 100_000]);
  });

  it("stores the live key, the stars and the time, and nothing else", async () => {
    await rolledBack(seeded, async (db) => {
      await recordRating(db, { place: PIZZA, stars: 4 });
      const { rows } = await db.query("select * from place_rating");
      expect(rows).toHaveLength(1);
      expect(Object.keys(rows[0]).sort()).toEqual(["created_at", "id", "place_key", "stars"]);
      expect(rows[0]).toMatchObject({ place_key: PIZZA, stars: 4 });
    });
  });

  it("returns the place's new summary, the saved rating counted", async () => {
    await rolledBack(seeded, async (db) => {
      await recordRating(db, { place: PIZZA, stars: 5 });
      const saved = await recordRating(db, { place: PIZZA, stars: 2 });
      expect(saved).toEqual({ key: PIZZA, summary: { count: 2, average: 3.5 } });
    });
  });

  it("a merged or old key counts for the place it went into", async () => {
    await rolledBack(seeded, async (db) => {
      await mergeOsm(db, "node/4242");
      const saved = await recordRating(db, { place: "osm:node/4242", stars: 3 });
      expect(saved.key).toBe(PIZZA);
      expect((await db.query("select place_key from place_rating")).rows).toEqual([{ place_key: PIZZA }]);
    });
  });

  it("refuses a key that isn't a place, storing nothing", async () => {
    await rolledBack(seeded, async (db) => {
      const err = await recordRating(db, { place: "osm:node/1", stars: 3 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(422);
      expect((err as ApiError).code).toBe("unknown_place");
      expect(await count(db)).toBe(0);
    });
  });

  it.each([
    ["the day's site-wide limit", { perDay: 2 }],
    ["the place's daily limit", { perPlace: 2 }],
    ["the table's limit", { total: 2 }],
  ])("stops at %s with 503 ratings_full", async (_, limits) => {
    await rolledBack(seeded, async (db) => {
      await recordRating(db, { place: PIZZA, stars: 5 }, limits);
      await recordRating(db, { place: PIZZA, stars: 5 }, limits);
      const full = await recordRating(db, { place: PIZZA, stars: 5 }, limits).catch((e: unknown) => e);
      expect(full).toBeInstanceOf(ApiError);
      const res = errorResponse(full);
      expect(res.status).toBe(503);
      expect((await res.json()).error.code).toBe("ratings_full");
      expect(await count(db)).toBe(2);
    });
  });

  it("the daily limits count the last 24 hours only", async () => {
    await rolledBack(seeded, async (db) => {
      await recordRating(db, { place: PIZZA, stars: 1 }, { perPlace: 1 });
      await db.query("update place_rating set created_at = now() - interval '25 hours'");
      await recordRating(db, { place: PIZZA, stars: 1 }, { perPlace: 1 });
      expect(await count(db)).toBe(2);
    });
  });
});

describe("ratingSummaries", () => {
  it("a place with no ratings has count 0 and no average; so does a key that isn't a place", async () => {
    await rolledBack(seeded, async (db) => {
      const live = (await liveVersion(db))!;
      const got = await ratingSummaries(db, live.id, [PIZZA, "osm:node/1"]);
      expect(got.get(PIZZA)).toEqual({ count: 0, average: null });
      expect(got.get("osm:node/1")).toEqual({ count: 0, average: null });
    });
  });

  it("counts ratings stored under any of the place's source keys, each once", async () => {
    await rolledBack(seeded, async (db) => {
      await mergeOsm(db, "node/4243");
      await db.query(
        `insert into place_rating (place_key, stars) values ('${PIZZA}', 4), ('osm:node/4243', 2), ('osm:node/9', 5)`,
      );
      const live = (await liveVersion(db))!;
      expect((await ratingSummaries(db, live.id, [PIZZA])).get(PIZZA)).toEqual({ count: 2, average: 3 });
    });
  });

  it("answers for no keys without asking the database", async () => {
    expect((await ratingSummaries({} as Pool, 1, [])).size).toBe(0);
  });
});
