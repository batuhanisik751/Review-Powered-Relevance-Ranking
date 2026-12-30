import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { rolledBack } from "../../tests/rolled-back";
import { createPool } from "../db";
import { budgetToday } from "./budget";
import { CITIES, PREFER } from "./config";
import { DEFAULT_K } from "./candidates";
import { MAX_WINDOW } from "./limits";
import { IndexNotReady, search, SearchInputError } from "./search";
import type { SearchMode, SearchRequest } from "./types";
import { QueryVectors } from "./vectors";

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

// Every mode's results for these queries with the default weights, captured from the
// Phase 4 code (CAPTURE_RANKING=1 npx vitest run lib/search/search.test.ts rewrites it;
// do that only when a ranking change is meant, such as the Phase 5 freeze).
const RANKING = fileURLToPath(new URL("../../../tests/fixtures/search_ranking.json", import.meta.url));
const RANKING_QUERIES: SearchRequest[] = [
  { q: "vegan burger", lat: center.lat, lon: center.lon },
  { q: "pizza" },
  { q: "vegan burger in downtown" },
  { q: "whiskey cocktail bar" },
  { q: "cafe with wifi and outdoor seating", lat: center.lat, lon: center.lon },
  { q: "food restaurant cafe bar", lat: center.lat - 0.05, lon: center.lon - 0.05 },
  { q: "noodles", lat: center.lat + 0.02, lon: center.lon },
];
type RankingCase = {
  request: SearchRequest;
  reason: string | null;
  notices: string[];
  results: {
    key: string;
    score: number;
    scoreParts: Record<string, number>;
    distanceKm: number | null;
  }[];
};

async function rankingNow(): Promise<RankingCase[]> {
  const out: RankingCase[] = [];
  for (const mode of ["hybrid", "lexical", "dense"] as SearchMode[]) {
    for (const query of RANKING_QUERIES) {
      const request = { ...query, mode };
      const res = await search(request, { db });
      out.push({
        request,
        reason: res.notice?.code ?? null, // the fixture's names: notice.code and hints
        notices: res.hints,
        results: res.results.map((r) => ({
          key: r.key,
          score: r.score,
          scoreParts: r.scoreParts,
          distanceKm: r.distanceKm ?? null,
        })),
      });
    }
  }
  return out;
}

describe("search", () => {
  it("defaults reproduce the Phase 4 ranking", async () => {
    const now = await rankingNow();
    if (process.env.CAPTURE_RANKING === "1") {
      const note =
        "Search results with config/weights.json for each query and mode, from the Phase 4 " +
        "ranking code (web/lib/search/search.test.ts). New settings at their defaults must " +
        "reproduce them to 1e-9.";
      writeFileSync(RANKING, JSON.stringify({ note, cases: now }, null, 1) + "\n");
    }
    const saved = (JSON.parse(readFileSync(RANKING, "utf8")) as { cases: RankingCase[] }).cases;
    expect(now.map((c) => c.request)).toEqual(saved.map((c) => c.request));
    const close = (a: number | null, b: number | null) =>
      a === null || b === null ? a === b : Math.abs(a - b) < 1e-9;
    for (const [i, c] of now.entries()) {
      const want = saved[i];
      const label = JSON.stringify(c.request);
      expect(c.results.map((r) => r.key), label).toEqual(want.results.map((r) => r.key));
      expect([c.reason, c.notices], label).toEqual([want.reason, want.notices]);
      for (const [j, r] of c.results.entries()) {
        const w = want.results[j];
        expect(close(r.score, w.score), `${label} ${r.key} score`).toBe(true);
        expect(close(r.distanceKm, w.distanceKm), `${label} ${r.key} distance`).toBe(true);
        for (const [part, value] of Object.entries(r.scoreParts)) {
          expect(close(value, w.scoreParts[part]), `${label} ${r.key} ${part}`).toBe(true);
        }
      }
    }
    expect(now.some((c) => c.results.length > 1)).toBe(true);
  }, 60_000);

  it("search rejects empty query", async () => {
    for (const q of ["", "   ", "!!!", "the", "near me"]) {
      const res = await search({ q }, { db });
      expect(res.notice?.code, q).toBe("empty_query");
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
    expect(res.hints).toEqual([]);
    expect(res.parsed).toEqual({
      matchText: "vegan burger",
      city: "boston",
      area: null,
      station: null,
      attributes: ["vegan"],
      nearMe: false,
    });
  }, 30_000);

  it("a named area is where the search looks", async () => {
    // Green Patty is in Charlestown, 3 km north of downtown. The user is elsewhere.
    const elsewhere = { lat: 42.25, lon: -71.15 };
    const res = await search({ q: "vegan burger in Charlestown", ...elsewhere }, { db });
    expect(res.parsed.area).toBe("charlestown");
    expect(res.parsed.matchText).toBe("vegan burger");
    expect(res.hints).toEqual([]);
    expect(res.results[0].name).toBe("Green Patty Burger Bar");
    expect(res.results[0].distanceKm).toBeLessThan(1); // from Charlestown, not the user
    expect(res.results[0].scoreParts.distance).toBe(1);
    const downtown = await search({ q: "vegan burger in downtown" }, { db });
    expect(downtown.parsed.area).toBe("downtown");
    const names = downtown.results.map((r) => r.name);
    expect(names).not.toContain("Green Patty Burger Bar"); // outside downtown's box
    expect(names).toContain("Corner Byte Cafe"); // inside it, though not a burger place
  }, 30_000);

  it("a T stop is where the search looks, up to 1.5 km from it (decision F.42)", async () => {
    const elsewhere = { lat: 42.25, lon: -71.15 };
    const res = await search({ q: "corner cafe near Chinatown T stop", ...elsewhere }, { db });
    expect(res.parsed).toMatchObject({ matchText: "corner cafe", area: "chinatown station" });
    expect(res.parsed.station?.name).toBe("Chinatown");
    expect(res.parsed.station?.lines.map((l) => l.name)).toEqual(["Orange Line", "Silver Line"]);
    expect(res.hints).toEqual([]);
    expect(res.results[0].name).toBe("Corner Byte Cafe");
    expect(res.results[0].distanceKm).toBeCloseTo(0.46, 2); // from the stop, not the user
    // 1.57 km from it: in the corner of the square around the circle.
    expect(res.results.map((r) => r.name)).not.toContain("Quick Fix Auto Repair");
  }, 30_000);

  it("the city parameter ignores case", async () => {
    const res = await search({ q: "pizza", city: "BOSTON" }, { db });
    expect(res.parsed.city).toBe("boston");
    expect(res.results[0].name).toBe("Slice Theory Pizza");
  }, 30_000);

  it("search returns empty with reason", async () => {
    const res = await search({ q: "pizza in san francisco" }, { db });
    expect(res.notice?.code).toBe("city_not_covered");
    expect(res.notice?.message).toBe(
      '"san francisco" isn\'t covered yet. Search covers the Boston area: Boston and parts of the towns around it.',
    );
    expect(res.results).toEqual([]);
    expect(res.parsed.city).toBeNull();
    expect(res.supportedCities).toEqual([{ slug: "boston", name: "Boston" }]);
  });

  it("far location falls back to the default city", async () => {
    const res = await search({ q: "pizza", lat: 0, lon: 0 }, { db });
    expect(res.parsed.city).toBe("boston");
    expect(res.hints).toContain("location_outside_city");
    expect(res.results[0].name).toBe("Slice Theory Pizza");
  }, 30_000);

  it("a radius search from outside the city says the location is outside", async () => {
    const res = await search({ q: "pizza", lat: 0, lon: 0, radiusKm: 5 }, { db });
    expect(res.results).toEqual([]);
    expect(res.hints).toContain("location_outside_city");
    expect(res.notice?.code).toBe("no_matches");
    expect(res.notice?.message).toContain("Your location is outside the area search covers");
    expect(res.notice?.message).not.toContain("wider radius");
  });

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
      expect(hybrid.hints).toContain("lexical_only");
      expect(calls.length).toBe(1);
      // The live version's answer names its model too.
      const live = await db.query("select embed_model from index_version where status = 'live'");
      const lexical = await search({ q: "slice pizza", mode: "lexical" }, { db });
      expect(lexical.embedModel).toBe(live.rows[0].embed_model);
    } finally {
      await db.query("delete from index_version where id = any($1::bigint[])", [[arctic, unknown]]);
    }
  });

  it("radius_km finds nearby places past the city-wide top K", async () => {
    // Review finding: the radius filter ran on the city-wide top K, so nearby matches
    // ranked past K were never seen. Far places here outrank the near ones in every list.
    const point = { lat: 42.33, lon: -71.09 }; // about 4 km from the far places
    const far = DEFAULT_K + 20;
    const made = await db.query(
      "insert into index_version (embed_model, dim, status) values ('minilm', 384, 'experiment') returning id",
    );
    const v = Number(made.rows[0].id);
    const unit = (a: number, b: number) => `[${[a, b, ...new Array(382).fill(0)].join(",")}]`;
    try {
      await db.query(
        `insert into place (id, index_version, source_id, source_place_id, name, lat, lon, data_as_of, key)
         overriding system value
         select 9000000 + i, $1::bigint, 'overture', 'radius-far-' || i, 'Far Coffee ' || i,
                $2::float8 + i * 0.0001, $3::float8, current_date, 'overture:radius-far-' || i
         from generate_series(1, $4::int) i
         union all
         select 9100000 + j, $1::bigint, 'overture', 'radius-near-' || j, 'Near Coffee ' || j,
                $5::float8 + j * 0.001, $6::float8, current_date, 'overture:radius-near-' || j
         from generate_series(1, 3) j`,
        [v, center.lat, center.lon, far, point.lat, point.lon],
      );
      // Far places: three chunks each, all "coffee" and the query's own vector. Near
      // places: one weaker chunk each, further from the query vector.
      await db.query(
        `insert into chunk (id, place_id, index_version, kind, text, embedding)
         overriding system value
         select 9000000 + 10 * p.i + n, 9000000 + p.i, $1::bigint, 'profile', 'coffee coffee coffee', $2::vector
         from generate_series(1, $4::int) p(i), generate_series(0, 2) n
         union all
         select 9100000 + j, 9100000 + j, $1::bigint, 'profile', x.t, $3::vector
         from generate_series(1, 3) j,
              (select 'A quiet reading room that also pours coffee'::text as t) x`,
        [v, unit(1, 0), unit(0.6, 0.8), far],
      );
      const embed = async () => Float32Array.from([1, 0, ...new Array(382).fill(0)]);
      for (const mode of ["lexical", "dense", "hybrid"] as SearchMode[]) {
        const res = await search(
          { q: "coffee", lat: point.lat, lon: point.lon, radiusKm: 0.5, mode, indexVersion: v, limit: 50 },
          { db, embed },
        );
        expect(res.results.map((r) => r.name).sort(), mode).toEqual([
          "Near Coffee 1",
          "Near Coffee 2",
          "Near Coffee 3",
        ]);
        expect(res.total, mode).toBe(3);
      }
    } finally {
      await db.query("delete from chunk where index_version = $1", [v]);
      await db.query("delete from place where index_version = $1", [v]);
      await db.query("delete from index_version where id = $1", [v]);
    }
  }, 30_000);

  it("a failed dense search logs only the database error code", async () => {
    // The dense query carries the (coarsened) radius box, so its errors are logged the
    // way the API logs database errors: by SQLSTATE, never by message.
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const embed = async () => new Float32Array(3).fill(1); // the wrong size: pgvector refuses it
      const res = await search({ q: "slice pizza" }, { db, embed });
      expect(res.hints).toContain("lexical_only");
      const lines = spy.mock.calls.map((call) => call.join(" "));
      expect(lines).toEqual([expect.stringContaining("database error 22000")]);
    } finally {
      spy.mockRestore();
    }
  });

  it("results that share no word with the query are flagged as loose matches", async () => {
    const loose = await search({ q: "xylophone zzz" }, { db });
    expect(loose.total).toBeGreaterThan(0);
    expect(loose.hints).toContain("loose_matches");
    const close = await search({ q: "slice pizza" }, { db });
    expect(close.hints).not.toContain("loose_matches");
  });

  it("embedding failure falls back to lexical", async () => {
    const embed = () => Promise.reject(new Error("model files missing"));
    const res = await search({ q: "slice pizza" }, { db, embed });
    expect(res.hints).toContain("lexical_only");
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
    expect(res.parsed.nearMe).toBe(true);
    expect(res.hints).toContain("location_needed");
    expect(res.results.length).toBeGreaterThan(0);
  }, 30_000);

  it("the paging window fits in the candidates gathered", () => {
    expect(DEFAULT_K).toBeGreaterThanOrEqual(MAX_WINDOW);
  });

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
      { q: "pizza", offset: -1 },
      { q: "pizza", offset: 1.5 },
      { q: "pizza", limit: 50, offset: 51 },
      { q: "pizza", radiusKm: 2 },
      { q: "pizza", lat: 42.3, lon: -71, radiusKm: 0.4 },
      { q: "pizza", lat: 42.3, lon: -71, radiusKm: 51 },
      { q: "pizza", prefer: "closest" as const },
      { q: "pizza", lat: 42.3, lon: -71, prefer: "nearest" as "closest" },
    ];
    for (const req of bad) {
      await expect(search(req, { db }), JSON.stringify(req)).rejects.toBeInstanceOf(SearchInputError);
    }
  });

  it("the new settings are accepted and checked", async () => {
    const weights = {
      rrfK: 10,
      chunkAggregation: "mean3" as const,
      decayShape: "gauss" as const,
      area: { dist: 1 },
    };
    const res = await search({ q: "slice pizza", weights }, { db });
    expect(res.results[0].name).toBe("Slice Theory Pizza");
    const bad: unknown[] = [
      { rrfK: 0 },
      { rrfK: 2.5 },
      { rrfK: "60" },
      { chunkAggregation: "max" },
      { decayShape: "cubic" },
      { decayShape: 1 },
      { area: { dist: -1 } },
      { area: { nope: 1 } },
      { area: 1 },
      { area: null },
      { note: "x" },
      { dist: "1" },
    ];
    for (const w of bad) {
      await expect(
        search({ q: "pizza", weights: w as SearchRequest["weights"] }, { db }),
        JSON.stringify(w),
      ).rejects.toBeInstanceOf(SearchInputError);
    }
  });

  it("limit caps the results", async () => {
    const res = await search({ q: "food restaurant cafe bar", limit: 2 }, { db });
    expect(res.results.length).toBeLessThanOrEqual(2);
  }, 30_000);

  it("results carry the place's true attributes, sorted", async () => {
    const res = await search({ q: "cafe with wifi and outdoor seating" }, { db });
    const cafe = res.results.find((r) => r.name === "Corner Byte Cafe");
    expect(cafe?.attributes).toEqual(["outdoor_seating", "wifi"]);
    const pizza = (await search({ q: "pizza" }, { db })).results.find((r) => r.name === "Slice Theory Pizza");
    expect(pizza?.attributes).toEqual(["takeout"]);
    const none = (await search({ q: "noodles" }, { db })).results.find((r) => r.name === "Long Thread Noodle House");
    expect(none?.attributes).toEqual([]);
  }, 30_000);

  it("results say what they lack of the features asked for, and never call an unlisted one absent (decision F.28)", async () => {
    await rolledBack(db, async (tx) => {
      const set = (name: string, attributes: object) =>
        tx.query("update place set attributes = $1 where name = $2", [JSON.stringify(attributes), name]);
      await set("Corner Byte Cafe", { wifi: true, outdoor_seating: false, wheelchair: "limited" });
      const ask = async (q: string) =>
        (await search({ q }, { db: tx, claim: async () => false })).results.find((r) => r.name === "Corner Byte Cafe")
          ?.missing;
      expect(await ask("cafe with wifi, outdoor seating, wheelchair accessible, delivery")).toEqual({
        delivery: "unknown",
        outdoor_seating: "no",
        wheelchair: "limited",
      });
      await set("Corner Byte Cafe", { wheelchair: "no" });
      expect(await ask("wheelchair accessible cafe")).toEqual({ wheelchair: "no" });
      await set("Corner Byte Cafe", { wheelchair: "yes", vegan: false });
      expect(await ask("wheelchair accessible cafe")).toEqual({});
      expect(await ask("cafe")).toEqual({}); // nothing asked for, so nothing is missing
    });
  }, 30_000);
});

describe("a feature the place's own words name isn't missing (decision F.28)", () => {
  // Review finding: "Wifi not listed" on a cafe whose description says "Free wifi connections
  // available", even when the card shows another of its texts, and "Vegan options not listed" on
  // O2 Vegan Cafe.
  const missing = (change: string, params: unknown[], q: string) =>
    rolledBack(db, async (tx) => {
      await tx.query("update place set attributes = '{}' where name = 'Corner Byte Cafe'");
      await tx.query(change, params);
      const res = await search({ q }, { db: tx, claim: async () => false });
      return res.results.find((r) => r.key === "overture:seed-cafe")?.missing;
    });
  const CAFE = "where name = 'Corner Byte Cafe'";
  const DESCRIBE = `insert into chunk (place_id, index_version, kind, text)
    select id, index_version, 'description', $1 from place ${CAFE}`;

  it("in any of its texts, shown on the card or not", async () => {
    expect(await missing(DESCRIBE, ["Free Wi-Fi connections available."], "cafe with wifi and delivery")).toEqual({
      delivery: "unknown",
    });
  });

  it("in its name or its kinds, vegan counting for vegetarian too", async () => {
    const asked = "vegan and vegetarian cafe with takeout";
    expect(await missing(`update place set name = $1 ${CAFE}`, ["O2 Vegan Cafe"], asked)).toEqual({ takeout: "unknown" });
    const kinds = `update place set categories = $1 ${CAFE}`;
    expect(await missing(kinds, [["cafe", "vegan_restaurant"]], asked)).toEqual({ takeout: "unknown" });
    const has = `update place set attributes = $1 ${CAFE}`;
    expect(await missing(has, [JSON.stringify({ vegan: true })], asked)).toEqual({ takeout: "unknown" });
  });

  it("but a known no stays, whatever a text says", async () => {
    const both = `with d as (${DESCRIBE}) update place set attributes = '{"wifi": false}' ${CAFE}`;
    expect(await missing(both, ["Ask about the wifi."], "cafe with wifi")).toEqual({ wifi: "no" });
  });
});

describe("the daily search budget", () => {
  // The embedder must never run once the claim says no: it throws if it does.
  const noEmbed = vi.fn(async (): Promise<Float32Array> => {
    throw new Error("the model was used past the budget");
  });

  it("every answer says how its scores compare, keyword-only and empty ones included (decision F.24)", async () => {
    const keywordOnly = await search({ q: "slice pizza" }, { db, embed: noEmbed, claim: async () => false });
    expect(keywordOnly.scoring).toEqual({ max: 1, distance: false, features: false });
    for (const r of keywordOnly.results) expect(r.score).toBeLessThanOrEqual(keywordOnly.scoring.max + 1e-12);
    const empty = await search({ q: "the" }, { db, embed: noEmbed, claim: async () => false });
    expect(empty.notice?.code).toBe("empty_query");
    expect(empty.scoring).toEqual({ max: 1, distance: false, features: false });
    const near = await search({ q: "slice pizza", ...center }, { db, embed: noEmbed, claim: async () => false });
    expect(near.scoring.distance).toBe(true);
    for (const r of near.results) expect(r.score).toBeLessThanOrEqual(near.scoring.max + 1e-12);
  });

  it("past the budget, search is keyword-only and never uses the model", async () => {
    noEmbed.mockClear();
    const res = await search({ q: "slice pizza" }, { db, embed: noEmbed, claim: async () => false });
    expect(res.hints).toContain("lexical_only");
    expect(res.results[0].name).toBe("Slice Theory Pizza");
    expect(noEmbed).not.toHaveBeenCalled();
  });

  it("a claim that fails is keyword-only too, and says why in the log", async () => {
    noEmbed.mockClear();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const claim = () => Promise.reject(Object.assign(new Error("relation does not exist"), { code: "42P01" }));
      const res = await search({ q: "slice pizza" }, { db, embed: noEmbed, claim });
      expect(res.hints).toContain("lexical_only");
      expect(noEmbed).not.toHaveBeenCalled();
      expect(spy.mock.calls.map((c) => c.join(" "))).toEqual([
        expect.stringContaining("search budget claim failed, using full-text only: database error 42P01"),
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it("dense mode past the budget is index_not_ready", async () => {
    await expect(
      search({ q: "slice pizza", mode: "dense" }, { db, embed: noEmbed, claim: async () => false }),
    ).rejects.toBeInstanceOf(IndexNotReady);
  });

  it("only a search that would use the model claims", async () => {
    const claim = vi.fn(async () => true);
    await search({ q: "slice pizza", mode: "lexical" }, { db, claim });
    await search({ q: "pizza in new york" }, { db, claim }); // city_not_covered
    await search({ q: "the and of" }, { db, claim }); // empty_query
    expect(claim).not.toHaveBeenCalled();
    const embed = async () => Promise.reject(new Error("no model here"));
    await search({ q: "slice pizza" }, { db, embed, claim });
    expect(claim).toHaveBeenCalledTimes(1);
  });

  // The clock is set to a day no other test uses: every other test file's searches count
  // on the real date, in parallel. The claim is rolled back, and the embedder fails at
  // once, so search never needs a second connection.
  const embed = async () => Promise.reject(new Error("no model here"));
  async function claimedOn(day: string, run: (tx: Pool) => Promise<unknown>): Promise<number> {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${day}T12:00:00Z`));
    try {
      return await rolledBack(db, async (tx) => {
        await run(tx);
        return (await budgetToday(tx, day, 800)).used;
      });
    } finally {
      vi.useRealTimers();
    }
  }

  it("by default a search claims one unit of the day's budget", async () => {
    expect(await claimedOn("2096-05-05", (tx) => search({ q: "slice pizza" }, { db: tx, embed }))).toBe(1);
  });

  it("the eval harness (EVAL_MODE=1) never claims", async () => {
    vi.stubEnv("EVAL_MODE", "1");
    try {
      expect(await claimedOn("2096-05-06", (tx) => search({ q: "slice pizza" }, { db: tx, embed }))).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("filters (decision F.30)", () => {
  const keywordOnly = { claim: async () => false };

  it("keep only places with every feature, in every mode, and the answer names them sorted", async () => {
    for (const mode of ["hybrid", "lexical", "dense"] as SearchMode[]) {
      const res = await search({ q: "cafe or pizza", has: ["wifi", "outdoor_seating", "wifi"], mode }, { db });
      expect(res.results.map((r) => r.name), mode).toEqual(["Corner Byte Cafe"]);
      expect(res.filters, mode).toEqual(["outdoor_seating", "wifi"]);
      expect(res.total, mode).toBe(1);
    }
    expect((await search({ q: "cafe" }, { db, ...keywordOnly })).filters).toEqual([]);
  }, 30_000);

  it("aren't part of the score or of what the words ask for", async () => {
    const res = await search({ q: "cafe", has: ["wifi"] }, { db, ...keywordOnly });
    expect(res.parsed.attributes).toEqual([]);
    expect(res.scoring).toEqual({ max: 1, distance: false, features: false });
    expect(res.results[0]).toMatchObject({ missing: {}, scoreParts: { attributes: 0 } });
  });

  it("work around a named area, within a radius and from a location", async () => {
    const inArea = await search({ q: "burger or cafe in Charlestown", has: ["vegan"] }, { db, ...keywordOnly });
    expect(inArea.results.map((r) => r.name)).toEqual(["Green Patty Burger Bar"]);
    const near = { ...center, radiusKm: 1 };
    const res = await search({ q: "vegan burger or cafe", has: ["vegan"], ...near }, { db, ...keywordOnly });
    expect(res.results).toEqual([]); // the vegan burger is 3 km out
    expect(res.notice?.message).toBe(
      "Nothing listed with vegan options matched within 1 km. Take off a filter, or try a wider radius.",
    );
  }, 30_000);

  it("say so when they leave nothing, and name what was asked for", async () => {
    const res = await search({ q: "pizza", has: ["wifi", "vegan"] }, { db });
    expect(res.notice).toEqual({
      code: "no_matches",
      message: "Nothing listed with vegan options and wifi matched. Take off a filter, or try other words.",
    });
    expect(res.filters).toEqual(["vegan", "wifi"]);
  }, 30_000);

  it("refuse a feature nobody can have, and say which there are", async () => {
    await expect(search({ q: "cafe", has: ["parking"] }, { db })).rejects.toThrow(
      /^unknown feature "parking"; has takes any of: delivery, gluten_free, .*wifi$/,
    );
    await expect(search({ q: "cafe", has: ["constructor"] }, { db })).rejects.toBeInstanceOf(SearchInputError);
    await expect(search({ q: "cafe", has: ["x".repeat(500)] }, { db })).rejects.toThrow(/^unknown feature "x{40}"/);
  });
});

describe("places open now (decision F.36)", () => {
  const keywordOnly = { claim: async () => false };
  const TUESDAY_NOON = 1440 + 12 * 60;
  const SUNDAY_NOON = 6 * 1440 + 12 * 60;

  it("are the only ones left, in every mode, and the answer says it was asked", async () => {
    for (const mode of ["hybrid", "lexical", "dense"] as SearchMode[]) {
      const res = await search({ q: "cafe or pizza or noodles", openAt: TUESDAY_NOON, mode }, { db });
      expect(res.results.map((r) => r.name).sort(), mode).toEqual(
        // Meaning alone also brings the burger bar.
        mode === "lexical" ? ["Corner Byte Cafe"] : ["Corner Byte Cafe", "Green Patty Burger Bar"],
      );
      expect(res.openAt, mode).toBe(TUESDAY_NOON);
    }
    const any = await search({ q: "cafe" }, { db, ...keywordOnly });
    expect(any.openAt).toBeNull();
  }, 30_000);

  it("each result has its week, or null when its hours aren't known", async () => {
    const res = await search({ q: "pizza or noodles or repair or burger", mode: "lexical" }, { db });
    const hours = Object.fromEntries(res.results.map((r) => [r.name, r.hours]));
    expect(hours["Green Patty Burger Bar"]).toEqual([[0, 10080]]);
    expect(hours["Slice Theory Pizza"]).toHaveLength(8); // Sunday's late night is cut by the week's end
    expect(hours["Slice Theory Pizza"]?.[0]).toEqual([0, 120]);
    expect(hours["Long Thread Noodle House"]).toBeNull(); // "temporarily closed": not understood
    expect(hours["Quick Fix Auto Repair"]).toBeNull();
  });

  it("don't change the score", async () => {
    const [all, open] = [
      await search({ q: "cafe" }, { db, ...keywordOnly }),
      await search({ q: "cafe", openAt: TUESDAY_NOON }, { db, ...keywordOnly }),
    ];
    expect(open.results[0]).toEqual(all.results[0]);
    expect(open.scoring).toEqual(all.scoring);
  });

  it("go with features, an area and a radius, and say so when nothing is left", async () => {
    const message = async (req: object) => (await search({ q: "cafe", ...req }, { db, ...keywordOnly })).notice?.message;
    expect(await message({ openAt: TUESDAY_NOON, has: ["wifi"] })).toBeUndefined();
    expect(await message({ openAt: SUNDAY_NOON })).toBe(
      "Nothing listed as open at noon matched. Take off a filter, or try other words.",
    );
    expect(await message({ openAt: SUNDAY_NOON, has: ["wifi"] })).toBe(
      "Nothing listed as open at noon with wifi matched. Take off a filter, or try other words.",
    );
    expect(await message({ openAt: SUNDAY_NOON, ...center, radiusKm: 1 })).toBe(
      "Nothing listed as open at noon matched within 1 km. Take off a filter, or try a wider radius.",
    );
    const inArea = await search({ q: "burger in Charlestown", openAt: SUNDAY_NOON }, { db, ...keywordOnly });
    expect(inArea.results.map((r) => r.name)).toEqual(["Green Patty Burger Bar"]);
  });

  it("refuses a time that isn't the start of a quarter hour of the week", async () => {
    for (const openAt of [-15, 10080, 7, 1.5, NaN]) {
      await expect(search({ q: "cafe", openAt }, { db }), String(openAt)).rejects.toBeInstanceOf(SearchInputError);
    }
  });
});

describe("the query vectors kept in memory (decision F.31)", () => {
  const vector = Float32Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0));
  const deps = () => ({
    db,
    vectors: new QueryVectors(),
    embed: vi.fn(async () => vector),
    claim: vi.fn(async () => true),
  });

  it("the same words again, filtered, paged or from a location, use neither the model nor the budget", async () => {
    const d = deps();
    const first = await search({ q: "cafe" }, d);
    await search({ q: "cafe", has: ["wifi"] }, d);
    await search({ q: "cafe", limit: 1, offset: 1 }, d);
    await search({ q: "Cafe near me", ...center }, d);
    expect(first.hints).not.toContain("lexical_only");
    expect(d.embed).toHaveBeenCalledTimes(1);
    expect(d.claim).toHaveBeenCalledTimes(1);
    await search({ q: "pizza" }, d);
    expect(d.claim).toHaveBeenCalledTimes(2);
  });

  it("other words past the budget are still keyword-only, and nothing is kept of them", async () => {
    const d = deps();
    await search({ q: "cafe" }, d);
    d.claim.mockResolvedValue(false);
    expect((await search({ q: "cafe", has: ["wifi"] }, d)).hints).not.toContain("lexical_only");
    for (let i = 0; i < 2; i++) expect((await search({ q: "pizza" }, d)).hints).toContain("lexical_only");
    expect(d.claim).toHaveBeenCalledTimes(3);
    expect(d.embed).toHaveBeenCalledTimes(1);
  });

  it("a failed embedding isn't kept", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const d = deps();
      d.embed.mockRejectedValueOnce(new Error("no model here"));
      expect((await search({ q: "cafe" }, d)).hints).toContain("lexical_only");
      expect((await search({ q: "cafe" }, d)).hints).not.toContain("lexical_only");
      expect(d.embed).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("the eval harness (EVAL_MODE=1) runs the model every time, so its latency check times it", async () => {
    vi.stubEnv("EVAL_MODE", "1");
    try {
      const d = deps();
      await search({ q: "cafe" }, d);
      await search({ q: "cafe" }, d);
      expect(d.embed).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps the last ones used, by model and words", () => {
    const v = new QueryVectors(2);
    const [a, b, c] = [1, 2, 3].map((n) => Float32Array.of(n));
    v.set("minilm", "cafe", a);
    v.set("minilm", "pizza", b);
    expect(v.get("minilm", "cafe")).toBe(a); // now the last used
    v.set("bge", "cafe", c);
    expect(v.get("minilm", "pizza")).toBeUndefined();
    expect(v.get("minilm", "cafe")).toBe(a);
    expect(v.get("bge", "cafe")).toBe(c);
  });
});

describe("a preference for close places (decision F.39)", () => {
  /** Taco places in the live version: `near` weak matches within 1 km, `far` strong ones 4 km north; and
   *  200 places by the center that match nothing, so that its surroundings count as full of places. */
  const withTacos = <T>(near: number, far: number, fn: (tx: Pool) => Promise<T>) =>
    rolledBack(db, async (tx) => {
      const live = (await tx.query("select id from index_version where status = 'live'")).rows[0].id;
      const add = async (id: number, name: string, text: string, north: number) => {
        await tx.query(
          `insert into place (id, index_version, source_id, source_place_id, name, lat, lon, data_as_of, key)
           overriding system value values ($1, $2, 'overture', $3, $3, $4, $5, current_date, 'overture:' || $3)`,
          [id, live, name, center.lat + north / 111.2, center.lon],
        );
        await tx.query(
          `insert into chunk (id, place_id, index_version, kind, text) overriding system value
           values ($1, $1, $2, 'profile', $3)`,
          [id, live, text],
        );
      };
      await tx.query(
        `insert into place (index_version, source_id, source_place_id, name, lat, lon, data_as_of, key)
         select $1, 'overture', 'filler' || n, 'Filler ' || n, $2, $3, current_date, 'overture:filler' || n
         from generate_series(1, 200) n`,
        [live, center.lat, center.lon],
      );
      for (let i = 1; i <= far; i++) await add(9_000_000 + i, `Far Taco ${i}`, "tacos tacos tacos", 4 + i / 1000);
      for (let i = 1; i <= near; i++) await add(9_100_000 + i, `Near Taco ${i}`, "a quiet room that also has tacos", i / 50);
      return fn(tx);
    });
  const ask = (tx: Pool, req: Partial<SearchRequest>) =>
    search({ q: "tacos", ...center, limit: 50, ...req }, { db: tx, claim: async () => false });
  const vec = (x: number) => `[${[x, Math.sqrt(1 - x * x), ...new Array(382).fill(0)].join(",")}]`; // x: how like the query
  const nearShare = (names: string[]) => names.filter((n) => n.startsWith("Near")).length;

  it("moves a nearer place above a better match, and the answer says so", async () => {
    await withTacos(1, 1, async (tx) => {
      const usual = await ask(tx, {});
      expect(usual.results.map((r) => r.name)).toEqual(["Far Taco 1", "Near Taco 1"]);
      expect(usual.prefer).toBeNull();
      for (const prefer of ["balanced", "closest"] as const) {
        const res = await ask(tx, { prefer });
        expect(res.results.map((r) => r.name), prefer).toEqual(["Near Taco 1", "Far Taco 1"]);
        expect(res.prefer, prefer).toBe(prefer);
        expect(res.scoring, prefer).toMatchObject({ max: 1 + PREFER[prefer].dist, distance: true });
      }
    });
  }, 30_000);

  it("closest finds places near the visitor that a hundred better matches elsewhere would crowd out", async () => {
    await withTacos(20, DEFAULT_K + 10, async (tx) => {
      expect(nearShare((await ask(tx, {})).results.map((r) => r.name))).toBe(0);
      const res = await ask(tx, { prefer: "closest" });
      expect(res.results[0].name).toMatch(/^Near/);
      expect(nearShare(res.results.map((r) => r.name))).toBe(20);
      expect(res.total).toBe(MAX_WINDOW); // the others are still there
      const more = await ask(tx, { prefer: "closest", limit: 10, offset: 15 });
      expect(more.results.map((r) => r.name)).toEqual(res.results.slice(15, 25).map((r) => r.name));
    });
  }, 30_000);

  it("only real matches are brought near: alike in meaning, or with every word of the search", async () => {
    await withTacos(4, 2, async (tx) => {
      await tx.query("update chunk set embedding = $1::vector where id between 9000001 and 9000002", [vec(1)]);
      await tx.query("update chunk set embedding = $1::vector where id = 9100001", [vec(0.7)]);
      await tx.query("update chunk set embedding = $1::vector where id between 9100002 and 9100004", [vec(0.5)]);
      await tx.query("update chunk set text = 'a quiet room, but the fish tacos are its secret' where id = 9100004");
      const deps = { db: tx, embed: async () => Float32Array.from([1, ...new Array(383).fill(0)]), claim: async () => true };
      const usual = await search({ q: "fish tacos", ...center, limit: 50 }, deps);
      expect(nearShare(usual.results.map((r) => r.name))).toBe(4);
      const res = await search({ q: "fish tacos", ...center, limit: 50, prefer: "closest" }, deps);
      expect(res.results.map((r) => r.name).sort()).toEqual(["Far Taco 1", "Far Taco 2", "Near Taco 1", "Near Taco 4"]);
      expect(nearShare(res.results.slice(0, 2).map((r) => r.name))).toBe(2);
      expect(res.total).toBe(4);
      // With keywords alone, those with every word; all of them when none has.
      const words = async (q: string) => (await ask(tx, { q, prefer: "closest" })).results.map((r) => r.name);
      expect(await words("fish tacos")).toEqual(["Near Taco 4"]);
      expect(await words("lobster tacos")).toHaveLength(6);
    });
  }, 30_000);

  it("closest finds them by meaning too, when more than a hundred others are more alike", async () => {
    await withTacos(20, DEFAULT_K + 10, async (tx) => {
      await tx.query("update chunk set embedding = $1::vector where id between 9000001 and 9000999", [vec(1)]);
      await tx.query("update chunk set embedding = $1::vector where id between 9100001 and 9100999", [vec(0.8)]);
      const deps = { db: tx, embed: async () => Float32Array.from([1, ...new Array(383).fill(0)]), claim: async () => true };
      const names = async (prefer?: "closest") =>
        (await search({ q: "xylophone", ...center, limit: 50, prefer }, deps)).results.map((r) => r.name);
      expect(nearShare(await names())).toBe(0);
      expect(nearShare(await names("closest"))).toBe(20);
    });
  }, 30_000);

  it("looks farther where few places are near, and counts distance from the nearest match", async () => {
    await withTacos(0, DEFAULT_K + 10, async (tx) => {
      const live = (await tx.query("select id from index_version where status = 'live'")).rows[0].id;
      // From the center: a hundred better matches 4 km north, and two weaker ones 8.5 and 5.5 km south.
      for (const [n, km] of [[1, 8.5], [2, 5.5]]) {
        await tx.query(
          `insert into place (id, index_version, source_id, source_place_id, name, lat, lon, data_as_of, key)
           overriding system value values ($1, $2, 'overture', $3, $3, $4, $5, current_date, 'overture:' || $3)`,
          [9_300_000 + n, live, `South Taco ${n}`, center.lat - km / 111.2, center.lon],
        );
        await tx.query(
          `insert into chunk (id, place_id, index_version, kind, text) overriding system value
           values ($1, $1, $2, 'profile', 'a quiet room that also has tacos')`,
          [9_300_000 + n, live],
        );
      }
      const from = { lat: center.lat - 9.5 / 111.2, lon: center.lon }; // 1 km from the first, 4 from the second
      const usual = await ask(tx, { ...from });
      expect(usual.results.map((r) => r.name).filter((n) => n.startsWith("South"))).toEqual([]);
      const res = await ask(tx, { ...from, prefer: "closest" });
      expect(res.results[0]).toMatchObject({ name: "South Taco 1", scoreParts: { distance: 1 } });
      const second = res.results.find((r) => r.name === "South Taco 2")!; // past 3 km, but few places are nearer
      expect(second.scoreParts.distance).toBeCloseTo(Math.exp(-PREFER.closest.decayPerKm * 3), 1);
    });
  }, 30_000);

  it("says it did nothing when there is nothing to rank", async () => {
    for (const q of ["the", "tacos in san francisco"]) {
      const res = await search({ q, ...center, prefer: "closest" }, { db });
      expect(res.notice, q).toBeDefined();
      expect(res.prefer, q).toBeNull();
    }
  });

  it("runs the model once and claims one search", async () => {
    const embed = vi.fn(async () => Float32Array.from([1, ...new Array(383).fill(0)]));
    const claim = vi.fn(async () => true);
    await search({ q: "tacos", ...center, prefer: "closest" }, { db, embed, claim });
    expect(embed).toHaveBeenCalledTimes(1);
    expect(claim).toHaveBeenCalledTimes(1);
  }, 30_000);

  it("a failed dense search is said once, and logged once", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const embed = async () => new Float32Array(3).fill(1); // the wrong size: pgvector refuses it
      const res = await search({ q: "slice pizza", ...center, prefer: "closest" }, { db, embed });
      expect(res.hints).toEqual(["lexical_only"]);
      expect(res.results.length).toBeGreaterThan(0);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  }, 30_000);

  it("a radius asked for stands", async () => {
    await withTacos(20, 5, async (tx) => {
      expect((await ask(tx, { prefer: "closest", radiusKm: 10 })).total).toBe(25);
      expect((await ask(tx, { prefer: "closest", radiusKm: 0.5 })).total).toBe(20);
    });
  }, 30_000);

  it("covers as much as the usual search: a visitor and places just past the city's edge count", async () => {
    await rolledBack(db, async (tx) => {
      const live = (await tx.query("select id from index_version where status = 'live'")).rows[0].id;
      const [, minLat] = CITIES[0].bbox;
      const edge = { lat: minLat - 3 / 111.2, lon: center.lon }; // 3 km outside the box, within the 5 around it
      await tx.query(
        `insert into place (id, index_version, source_id, source_place_id, name, lat, lon, data_as_of, key)
         overriding system value values (9200001, $1, 'overture', 'edge', 'Edge Taco', $2, $3, current_date, 'overture:edge')`,
        [live, edge.lat, edge.lon],
      );
      await tx.query(
        `insert into chunk (id, place_id, index_version, kind, text) overriding system value
         values (9200001, 9200001, $1, 'profile', 'tacos')`,
        [live],
      );
      for (const at of [center, edge]) {
        const res = await search({ q: "tacos", ...at, prefer: "closest" }, { db: tx, claim: async () => false });
        expect(res.results.map((r) => r.name)).toContain("Edge Taco");
        expect(res.hints).not.toContain("location_outside_city");
        expect(res.prefer).toBe("closest");
      }
    });
  }, 30_000);

  it("changes nothing for a visitor far outside the covered area, but for saying so", async () => {
    const newYork = { lat: 40.7128, lon: -74.006 };
    for (const q of ["burger or cafe", "burger or cafe in Boston"]) {
      const usual = await search({ q, ...newYork }, { db });
      const res = await search({ q, ...newYork, prefer: "closest" }, { db });
      expect(usual.results.length).toBeGreaterThan(0);
      expect(res, q).toEqual({ ...usual, hints: ["location_outside_city"] });
      expect(res.prefer, q).toBeNull();
    }
  }, 30_000);

  it("changes nothing when the query names an area: distance is from there", async () => {
    const usual = await search({ q: "burger or cafe in Charlestown", ...center }, { db });
    const res = await search({ q: "burger or cafe in Charlestown", ...center, prefer: "closest" }, { db });
    expect(res).toEqual({ ...usual, prefer: null });
    expect(usual.results.length).toBeGreaterThan(0);
  }, 30_000);
});
