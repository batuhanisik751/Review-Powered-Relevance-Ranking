import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createPool } from "../db";
import { CITIES } from "./config";
import { IndexNotReady, search, SearchInputError } from "./search";

// Runs against the seeded rprr_web_test database (tests/global-setup.ts). Offsets are
// from Boston's center (tests/fixtures/search_seed.json).

let db: Pool;
const center = { lat: CITIES[0].center[0], lon: CITIES[0].center[1] };

beforeAll(() => {
  db = createPool(inject("databaseUrl"));
});

afterAll(async () => {
  await db.end();
});

describe("search", () => {
  it("search rejects empty query", async () => {
    for (const q of ["", "   ", "!!!", "the", "near me"]) {
      const res = await search({ q }, { db });
      expect(res.reason, q).toBe("empty_query");
      expect(res.results).toEqual([]);
    }
  });

  it("relevance beats a nearby off-topic place", async () => {
    // The burger place is 3 km from the user, the repair shop 1 km.
    const res = await search({ q: "vegan burger", ...center }, { db });
    const names = res.results.map((r) => r.name);
    expect(names[0]).toBe("Green Patty Burger Bar");
    expect(res.results[0].distanceKm).toBeCloseTo(3, 1);
    const repair = names.indexOf("Quick Fix Auto Repair");
    if (repair !== -1) expect(repair).toBeGreaterThan(0);
    expect(names).not.toContain("Far Field Vegan Burger"); // 30 km out
    expect(res.notices).toEqual([]);
    expect(res.query).toEqual({
      matchText: "vegan burger",
      city: "boston",
      area: null,
      attributes: ["vegan"],
      nearMe: false,
    });
  }, 30_000);

  it("a named area is where the search looks", async () => {
    // Green Patty is in Charlestown, 3 km north of downtown. The user is elsewhere.
    const elsewhere = { lat: 42.25, lon: -71.15 };
    const res = await search({ q: "vegan burger in Charlestown", ...elsewhere }, { db });
    expect(res.query.area).toBe("charlestown");
    expect(res.query.matchText).toBe("vegan burger");
    expect(res.notices).toEqual([]);
    expect(res.results[0].name).toBe("Green Patty Burger Bar");
    expect(res.results[0].distanceKm).toBeLessThan(1); // from Charlestown, not the user
    expect(res.results[0].scoreParts.distance).toBe(1);
    const downtown = await search({ q: "vegan burger in downtown" }, { db });
    expect(downtown.query.area).toBe("downtown");
    const names = downtown.results.map((r) => r.name);
    expect(names).not.toContain("Green Patty Burger Bar"); // outside downtown's box
    expect(names).toContain("Corner Byte Cafe"); // inside it, though not a burger place
  }, 30_000);

  it("the city parameter ignores case", async () => {
    const res = await search({ q: "pizza", city: "BOSTON" }, { db });
    expect(res.query.city).toBe("boston");
    expect(res.results[0].name).toBe("Slice Theory Pizza");
  }, 30_000);

  it("search returns empty with reason", async () => {
    const res = await search({ q: "pizza in san francisco" }, { db });
    expect(res.reason).toBe("unsupported_place");
    expect(res.unsupportedPlace).toBe("san francisco");
    expect(res.results).toEqual([]);
    expect(res.query.city).toBeNull();
    expect(res.supportedCities).toEqual([{ slug: "boston", name: "Boston" }]);
  });

  it("far location falls back to the default city", async () => {
    const res = await search({ q: "pizza", lat: 0, lon: 0 }, { db });
    expect(res.query.city).toBe("boston");
    expect(res.notices).toContain("location_outside_city");
    expect(res.results[0].name).toBe("Slice Theory Pizza");
  }, 30_000);

  it("search without a live version is index_not_ready", async () => {
    const empty = createPool(inject("emptyDatabaseUrl"));
    try {
      await expect(search({ q: "pizza" }, { db: empty })).rejects.toBeInstanceOf(IndexNotReady);
    } finally {
      await empty.end();
    }
  });

  it("query embedded with the version's model", async () => {
    // test_query_embedded_with_the_versions_model
    const made = await db.query(
      "insert into index_version (embed_model, dim, status) values " +
        "('arctic-s', 384, 'experiment'), ('no-such-model', 384, 'experiment') returning id",
    );
    const [arctic, unknown] = made.rows.map((r) => Number(r.id));
    try {
      const calls: [string, string | undefined][] = [];
      const embed = async (text: string, model?: string) => {
        calls.push([text, model]);
        return new Float32Array(384);
      };
      const res = await search({ q: "slice pizza", mode: "dense", indexVersion: arctic }, { db, embed });
      expect(calls).toEqual([["slice pizza", "arctic-s"]]);
      expect(res.indexVersion).toBe(arctic);
      expect(res.embedModel).toBe("arctic-s");
      // A model config/models.json doesn't know: dense can't run, hybrid falls back.
      await expect(
        search({ q: "slice pizza", mode: "dense", indexVersion: unknown }, { db, embed }),
      ).rejects.toBeInstanceOf(IndexNotReady);
      const hybrid = await search({ q: "slice pizza", indexVersion: unknown }, { db, embed });
      expect(hybrid.notices).toContain("lexical_only");
      expect(calls.length).toBe(1);
      // The live version's answer names its model too.
      const live = await db.query("select embed_model from index_version where status = 'live'");
      const lexical = await search({ q: "slice pizza", mode: "lexical" }, { db });
      expect(lexical.embedModel).toBe(live.rows[0].embed_model);
    } finally {
      await db.query("delete from index_version where id = any($1::bigint[])", [[arctic, unknown]]);
    }
  });

  it("embedding failure falls back to lexical", async () => {
    const embed = () => Promise.reject(new Error("model files missing"));
    const res = await search({ q: "slice pizza" }, { db, embed });
    expect(res.notices).toContain("lexical_only");
    expect(res.results[0].name).toBe("Slice Theory Pizza");
  });

  it("wikivoyage evidence carries attribution", async () => {
    const res = await search({ q: "whiskey cocktail bar" }, { db });
    const bar = res.results.find((r) => r.name === "Lantern Room");
    expect(bar).toBeDefined();
    const described = bar!.evidence.find((e) => e.attribution !== null);
    expect(described?.attribution).toEqual({
      sourceId: "wikivoyage",
      url: "https://en.wikivoyage.org/wiki/Test/Page",
      license: "CC BY-SA 4.0",
      licenseUrl: "https://en.wikivoyage.org/wiki/Wikivoyage:Copyleft",
    });
    expect(described!.highlights.length).toBeGreaterThan(0);
    // Profile chunks are our own text from the place's fields: no per-snippet credit.
    const burger = await search({ q: "burger" }, { db });
    expect(burger.results[0].evidence.every((e) => e.attribution === null)).toBe(true);
  }, 30_000);

  it("near me without a location asks for one", async () => {
    const res = await search({ q: "pizza near me" }, { db });
    expect(res.query.nearMe).toBe(true);
    expect(res.notices).toContain("location_needed");
    expect(res.results.length).toBeGreaterThan(0);
  }, 30_000);

  it("bad parameters are input errors", async () => {
    const bad = [
      { q: "pizza", lat: 42.3 },
      { q: "pizza", lat: 91, lon: 0 },
      { q: "pizza", lat: Number.NaN, lon: 0 },
      { q: "pizza", limit: 0 },
      { q: "pizza", limit: 51 },
      { q: "pizza", limit: 2.5 },
      { q: "pizza", city: "atlantis" },
      { q: "pizza", weights: { rel: -1 } },
    ];
    for (const req of bad) {
      await expect(search(req, { db }), JSON.stringify(req)).rejects.toBeInstanceOf(SearchInputError);
    }
  });

  it("limit caps the results", async () => {
    const res = await search({ q: "food restaurant cafe bar", limit: 2 }, { db });
    expect(res.results.length).toBeLessThanOrEqual(2);
  }, 30_000);
});
