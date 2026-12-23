import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { rolledBack } from "../../tests/rolled-back";

import { createPool } from "@/lib/db";

import { BUILD_PLACE_KEY, loadCities, loadMetrics, loadPlace, loadRatings, PAGE_SIZE } from "./data";
import { loadSearch, searchLife, searchOutcome } from "./search-data";

// The seeded rprr_web_test database (tests/global-setup.ts); `down` is a port nothing
// listens on, so every query fails as an unavailable database does.
let seeded: Pool;
let down: Pool;

beforeAll(() => {
  seeded = createPool(inject("databaseUrl"));
  down = createPool("postgresql://x@127.0.0.1:1/x");
});

afterAll(async () => {
  await Promise.all([seeded.end(), down.end()]);
});

// How long the search page keeps an answer in memory (cachedSearch): a keyword-only answer
// must be gone within minutes of the budget coming back, whatever the page shows, even
// "there is no page 2" when the keyword answer ranked fewer places (final review, Important 2).
describe("how long a search page is kept", () => {
  const spent = { claim: async () => false };

  it("keeps a page past the end of a keyword-only answer for minutes, not hours", async () => {
    const outcome = await searchOutcome({ q: "pizza", page: 2 }, { db: seeded, ...spent });
    expect(outcome).toMatchObject({ state: { kind: "invalid" }, keywordOnly: true });
    expect(searchLife(outcome)).toBe("minutes");
  });

  it("keeps keyword-only results for minutes", async () => {
    const outcome = await searchOutcome({ q: "pizza", page: 1 }, { db: seeded, ...spent });
    expect(outcome).toMatchObject({ state: { kind: "results" }, keywordOnly: true });
    expect(searchLife(outcome)).toBe("minutes");
  });

  it("keeps full results, and a page past their end, for hours", async () => {
    for (const page of [1, 2]) {
      const outcome = await searchOutcome({ q: "pizza", page }, { db: seeded, claim: async () => true });
      expect(outcome.keywordOnly, `page ${page}`).toBe(false);
      expect(searchLife(outcome), `page ${page}`).toBe("hours");
    }
  });

  it("keeps a resting database for seconds", async () => {
    const outcome = await searchOutcome({ q: "pizza", page: 1 }, { db: down });
    expect(outcome.state).toEqual({ kind: "resting" });
    expect(searchLife(outcome)).toBe("seconds");
  });
});

describe("loadSearch", () => {
  it("is blank without q", async () => {
    expect(await loadSearch({}, { db: seeded })).toEqual({ kind: "blank" });
    expect(await loadSearch({ q: "   " }, { db: seeded })).toEqual({ kind: "blank" });
  });

  it("returns results with vote tokens", async () => {
    const state = await loadSearch({ q: "pizza" }, { db: seeded });
    if (state.kind !== "results") throw new Error(`expected results, got ${state.kind}`);
    expect(state.page).toBe(1);
    expect(state.pages).toBeGreaterThanOrEqual(1);
    expect(state.res.results.length).toBeGreaterThan(0);
    expect(state.res.results.length).toBeLessThanOrEqual(PAGE_SIZE);
    expect(state.res.results[0].voteToken).toMatch(/^[\w-]{22}$/);
  });

  it("gives a notice for an uncovered city", async () => {
    const state = await loadSearch({ q: "pizza in providence" }, { db: seeded });
    if (state.kind !== "notice") throw new Error(`expected a notice, got ${state.kind}`);
    expect(state.res.notice?.code).toBe("city_not_covered");
  });

  it("refuses pages that don't exist", async () => {
    for (const page of ["0", "1.5", "abc", "-1", "6", "99"]) {
      const state = await loadSearch({ q: "pizza", page }, { db: seeded });
      expect(state.kind, page).toBe("invalid");
      if (page !== "6" && page !== "99") continue;
      expect(state).toMatchObject({ message: "The page must be a whole number from 1 to 5." });
    }
    // The seed has fewer than 20 pizza places, so page 2 is past the end.
    const two = await loadSearch({ q: "pizza", page: "2" }, { db: seeded });
    expect(two).toMatchObject({ kind: "invalid", message: expect.stringContaining("page 2") });
  });

  it("refuses a parameter given twice", async () => {
    const state = await loadSearch({ q: ["pizza", "tacos"] }, { db: seeded });
    expect(state.kind).toBe("invalid");
  });

  it("keeps only places with the features in has, each address of them the same search (decision F.30)", async () => {
    for (const has of ["wifi,outdoor_seating", "outdoor_seating, wifi,wifi"]) {
      const state = await loadSearch({ q: "cafe or pizza", has }, { db: seeded });
      if (state.kind !== "results") throw new Error(`expected results, got ${state.kind}`);
      expect(state.res.filters).toEqual(["outdoor_seating", "wifi"]);
      expect(state.res.results.map((r) => r.name)).toEqual(["Corner Byte Cafe"]);
    }
    const none = await loadSearch({ q: "pizza", has: "" }, { db: seeded });
    expect(none).toMatchObject({ kind: "results", res: { filters: [] } });
  });

  it("refuses a feature that doesn't exist, or has given twice", async () => {
    expect(await loadSearch({ q: "pizza", has: "parking" }, { db: seeded })).toMatchObject({
      kind: "invalid",
      message: expect.stringContaining('unknown feature "parking"'),
    });
    expect(await loadSearch({ q: "pizza", has: ["wifi", "vegan"] }, { db: seeded })).toEqual({
      kind: "invalid",
      message: "Each of q, city, has, open and page can appear once in the address.",
    });
  });

  it("open=now keeps only places known to be open, and nothing else is a time (decision F.36)", async () => {
    // The seed's burger bar never closes; the noodle house's hours aren't understood.
    const state = await loadSearch({ q: "burger or noodles", open: "now" }, { db: seeded });
    if (state.kind !== "results") throw new Error(`expected results, got ${state.kind}`);
    expect(state.res.openAt).toBeTypeOf("number");
    const names = state.res.results.map((r) => r.name);
    expect(names).toContain("Green Patty Burger Bar");
    expect(names).not.toContain("Long Thread Noodle House");
    expect(await loadSearch({ q: "burger", open: "" }, { db: seeded })).toMatchObject({ kind: "results", res: { openAt: null } });
    for (const open of ["tomorrow", "720", "NOW"]) {
      expect(await loadSearch({ q: "burger", open }, { db: seeded }), open).toEqual({
        kind: "invalid",
        message: 'open takes only "now".',
      });
    }
    expect(await loadSearch({ q: "burger", open: ["now", "now"] }, { db: seeded })).toMatchObject({ kind: "invalid" });
  });

  it("a search for places open at a time is for that time, whenever it runs", async () => {
    // Monday 03:00 and Monday 12:00, for the seed's cafe, open from 08:00.
    const at = async (openAt: number) => {
      const outcome = await searchOutcome({ q: "cafe", page: 1, openAt }, { db: seeded });
      if (outcome.state.kind !== "results") throw new Error(`expected results, got ${outcome.state.kind}`);
      expect(outcome.openNow).toBe(true);
      return outcome.state.res.results.map((r) => r.name);
    };
    expect(await at(180)).not.toContain("Corner Byte Cafe");
    expect(await at(720)).toContain("Corner Byte Cafe");
  });

  it("keeps an answer about places open now for minutes, not an hour (decision F.36)", () => {
    const state = { kind: "blank" } as const;
    expect(searchLife({ state, keywordOnly: false, openNow: true })).toBe("minutes");
    expect(searchLife({ state, keywordOnly: false, openNow: false })).toBe("hours");
  });

  it("ignores params other than q, city, has, open and page", async () => {
    const state = await loadSearch({ q: "pizza", utm_source: "newsletter", lat: "42" }, { db: seeded });
    expect(state.kind).toBe("results");
  });

  it("shows an invalid state for a query over 200 characters", async () => {
    const state = await loadSearch({ q: "pizza ".repeat(40) }, { db: seeded });
    expect(state.kind).toBe("invalid");
  });

  it("rests when the database is unavailable", async () => {
    expect(await loadSearch({ q: "pizza" }, { db: down })).toEqual({ kind: "resting" });
  });
});

describe("loadRatings", () => {
  it("gives each key's summary in the live version", async () => {
    await rolledBack(seeded, async (db) => {
      await db.query(
        "insert into place_rating (place_key, source_keys, stars) values ('overture:seed-pizza', '{overture:seed-pizza}', 4)",
      );
      expect(await loadRatings(["overture:seed-pizza", "osm:node/1"], { db })).toEqual({
        "overture:seed-pizza": { count: 1, average: 4 },
        "osm:node/1": { count: 0, average: null },
      });
    });
  });

  it("is null when the database can't be read, so a page shows no rating rather than a wrong one", async () => {
    expect(await loadRatings(["overture:seed-pizza"], { db: down })).toBeNull();
  });

  it("asks nothing for no keys", async () => {
    expect(await loadRatings([], { db: down })).toEqual({});
  });
});

describe("loadPlace", () => {
  it("finds a place", async () => {
    const state = await loadPlace(["overture:seed-pizza"], { db: seeded });
    if (state.kind !== "place") throw new Error(`expected a place, got ${state.kind}`);
    expect(state.place.key).toBe("overture:seed-pizza");
  });

  it("moves a merged key to its place's page", async () => {
    await rolledBack(seeded, async (db) => {
      const { rows } = await db.query(
        "select p.id, p.index_version from place p join index_version v on v.id = p.index_version " +
          "and v.status = 'live' where p.key = 'overture:seed-pizza'",
      );
      await db.query(
        "insert into place_source (place_id, index_version, source_id, source_place_id) values ($1, $2, 'osm', 'node/43')",
        [rows[0].id, rows[0].index_version],
      );
      expect(await loadPlace(["osm:node", "43"], { db })).toEqual({
        kind: "moved",
        to: "/place/overture:seed-pizza",
      });
    });
  });

  it("is missing for an unknown key or one that isn't a key", async () => {
    expect(await loadPlace(["osm:node", "999999999"], { db: seeded })).toEqual({ kind: "missing" });
    expect(await loadPlace(["x".repeat(300)], { db: seeded })).toEqual({ kind: "missing" });
  });

  it("returns resting when the database is unavailable", async () => {
    expect(await loadPlace(["overture:seed-pizza"], { db: down })).toEqual({ kind: "resting" });
  });

  it("answers the build's key without the database, so a build on one with no tables works", async () => {
    const bare = createPool(inject("bareDatabaseUrl"));
    try {
      expect(await loadPlace([BUILD_PLACE_KEY], { db: bare })).toEqual({ kind: "missing" });
    } finally {
      await bare.end();
    }
  });
});

describe("loadCities and loadMetrics", () => {
  it("lists the supported cities with their data dates", async () => {
    const cities = await loadCities({ db: seeded });
    expect(cities?.map((c) => c.slug)).toEqual(["boston"]);
    expect(Object.keys(cities![0].dataAsOf).length).toBeGreaterThan(0);
  });

  it("loadCities returns null when the database is unavailable", async () => {
    expect(await loadCities({ db: down })).toBeNull();
  });

  it("reads the metrics file", () => {
    expect(["pending", "ready"]).toContain(loadMetrics().status);
  });
});
